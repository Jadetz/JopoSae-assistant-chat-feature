import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mediaConfig } from "../config/mediaConfig.js";

// The only place that knows where media files live (PRD Media). Everything else holds a key.
// A key is made here, YYYY/MM/<uuid>.<ext>, and is checked against KEY_PATTERN every time it is
// used, so a key changed in the database can never point outside MEDIA_DIR (path traversal).
// The customer's own file name never reaches a path.

// The extension comes from this server-side list, never from the customer. Anything else is bin.
const EXTENSION_BY_MIME = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "application/pdf": "pdf",
});
const KEY_PATTERN =
  /^\d{4}\/(0[1-9]|1[0-2])\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|mp4|ogg|mp3|m4a|pdf|bin)$/;

class FileTooLargeError extends Error {
  constructor() {
    super("Media file is larger than MEDIA_MAX_SIZE_MB");
    this.name = "FileTooLargeError";
  }
}

// "audio/ogg; codecs=opus" -> ogg. mime is what WhatsApp reported, so only the list decides.
const extensionFor = (mime) => {
  const base =
    typeof mime === "string" ? mime.split(";")[0].trim().toLowerCase() : "";
  return Object.hasOwn(EXTENSION_BY_MIME, base)
    ? EXTENSION_BY_MIME[base]
    : "bin";
};

const isValidKey = (key) => typeof key === "string" && KEY_PATTERN.test(key);

const pathOf = (key) => {
  if (!isValidKey(key)) {
    throw new Error("Invalid media key");
  }
  return join(mediaConfig.dir, ...key.split("/"));
};

// Passes chunks through and fails as soon as more than maxBytes went by. The reported size can
// lie, so the real limit is enforced here, while the file streams in.
const byteLimit = (maxBytes, counter) =>
  new Transform({
    transform(chunk, encoding, callback) {
      counter.bytes += chunk.length;
      if (counter.bytes > maxBytes) {
        callback(new FileTooLargeError());
        return;
      }
      callback(null, chunk);
    },
  });

// Writes the stream to a new file and returns { key, sizeBytes }. The file is written as .tmp in
// the same folder and renamed only when complete, so no half file ever has a key. On any failure
// (too large, aborted by signal, disk error) the .tmp file is removed and the error is thrown.
const save = async (stream, ext, maxBytes, signal) => {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const key = `${now.getUTCFullYear()}/${month}/${randomUUID()}.${ext}`;
  const finalPath = pathOf(key);
  const tempPath = `${finalPath}.tmp`;
  const counter = { bytes: 0 };
  await mkdir(dirname(finalPath), { recursive: true });
  try {
    await pipeline(
      stream,
      byteLimit(maxBytes, counter),
      createWriteStream(tempPath, { flags: "wx" }),
      { signal },
    );
    await rename(tempPath, finalPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
  return { key, sizeBytes: counter.bytes };
};

// A file that is already gone is fine: the goal is that it does not exist.
// Returns true when this call removed it, so bulk delete only counts space it really freed.
const remove = async (key) => {
  try {
    await rm(pathOf(key));
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    return false;
  }
};

// How the API serves a stored file (KEPUTUSAN 29), decided by the key's extension, which this
// server chose, never by what the customer's phone reported. Only these types may show inside
// the dashboard; everything else (pdf, and bin: anything that claimed to be HTML, SVG, or an
// unknown type) is sent as a download with a type the browser will not render.
const INLINE_TYPE_BY_EXTENSION = Object.freeze({
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
});
const DOWNLOAD_TYPE = "application/octet-stream";

// { contentType, inline } for a valid key
const contentTypeFor = (key) => {
  const ext = key.slice(key.lastIndexOf(".") + 1);
  return Object.hasOwn(INLINE_TYPE_BY_EXTENSION, ext)
    ? { contentType: INLINE_TYPE_BY_EXTENSION[ext], inline: true }
    : { contentType: DOWNLOAD_TYPE, inline: false };
};

const DOWNLOAD_NAME_MAX = 100;
// Characters a download name may not carry into the header: quotes and slashes
const UNSAFE_NAME_CHARS = ['"', "'", "`", "/", "\\"];

// Control characters (below space, and DEL) include CR and LF, which could split the header
const isSafeNameChar = (char) => {
  const code = char.codePointAt(0);
  return code >= 0x20 && code !== 0x7f && !UNSAFE_NAME_CHARS.includes(char);
};

// The name a download is saved under. The customer wrote it, so control characters, quotes,
// and slashes are dropped and it is cut to 100 characters before it goes into a header. An
// empty result falls back to media-<id>.<ext>. Returns { ascii, utf8 } for filename= and
// filename*= (RFC 5987); the ascii form replaces anything outside printable ASCII with _.
const downloadNameFor = (fileName, messageId, key) => {
  const ext = key.slice(key.lastIndexOf(".") + 1);
  // Cut by characters, not UTF-16 units: half an emoji would make encodeURIComponent throw
  const cleaned = [...String(fileName ?? "")]
    .filter(isSafeNameChar)
    .slice(0, DOWNLOAD_NAME_MAX)
    .join("")
    .trim();
  const name = cleaned === "" ? `media-${messageId}.${ext}` : cleaned;
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  return { ascii, utf8: encodeURIComponent(name) };
};

// Space left on the disk that holds MEDIA_DIR, in bytes, as an unprivileged user sees it.
const freeBytes = async () => {
  const stats = await statfs(mediaConfig.dir);
  return {
    free: stats.bavail * stats.bsize,
    total: stats.blocks * stats.bsize,
  };
};

export {
  extensionFor,
  contentTypeFor,
  downloadNameFor,
  isValidKey,
  pathOf,
  save,
  remove,
  freeBytes,
  FileTooLargeError,
};
