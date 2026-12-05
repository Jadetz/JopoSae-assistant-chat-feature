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
const remove = async (key) => {
  try {
    await rm(pathOf(key));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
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
  isValidKey,
  pathOf,
  save,
  remove,
  freeBytes,
  FileTooLargeError,
};
