import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

// Media settings from .env (brief tahap 5 section 3, KEPUTUSAN 30), checked once at start.
// A bad value stops the process with a clear message, like sessionConfig.js.

const MEGABYTE = 1024 * 1024;

const readPositiveInteger = (name) => {
  const raw = process.env[name];
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
};

// An absolute folder outside this repo. Outside, so customer files can never be committed,
// served by a static route, or deleted with the working tree.
const readMediaDir = () => {
  const dir = process.env.MEDIA_DIR?.trim() ?? "";
  if (dir === "" || !isAbsolute(dir)) {
    throw new Error(
      `MEDIA_DIR must be an absolute path outside the repo, got "${dir}"`,
    );
  }
  const fromRepo = relative(process.cwd(), resolve(dir));
  if (
    fromRepo === "" ||
    (!fromRepo.startsWith("..") && !isAbsolute(fromRepo))
  ) {
    throw new Error("MEDIA_DIR must be outside the repo folder");
  }
  return resolve(dir);
};

const warnFreePercent = readPositiveInteger("MEDIA_WARN_FREE_PERCENT");
if (warnFreePercent >= 100) {
  throw new Error(
    `MEDIA_WARN_FREE_PERCENT must be below 100, got "${warnFreePercent}"`,
  );
}

const mediaConfig = Object.freeze({
  dir: readMediaDir(),
  maxSizeBytes: readPositiveInteger("MEDIA_MAX_SIZE_MB") * MEGABYTE,
  maxPerContactDayBytes:
    readPositiveInteger("MEDIA_MAX_PER_CONTACT_DAY_MB") * MEGABYTE,
  minFreeBytes: readPositiveInteger("MEDIA_MIN_FREE_MB") * MEGABYTE,
  warnFreePercent,
});

// The bot writes files, so it also needs the folder to exist and be writable.
// Separate from the checks above: the API (task 49) only reads.
const assertMediaDirWritable = () => {
  try {
    if (!statSync(mediaConfig.dir).isDirectory()) {
      throw new Error("not a folder");
    }
    accessSync(mediaConfig.dir, constants.W_OK);
  } catch {
    throw new Error(
      `MEDIA_DIR "${mediaConfig.dir}" must be an existing folder the bot can write to`,
    );
  }
};

export { mediaConfig, assertMediaDirWritable };
