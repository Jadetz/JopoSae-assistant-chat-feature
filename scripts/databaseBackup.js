import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { runPostgresTool } from "./postgresTools.js";

// Daily backup and the backup before a migration (MD/kontrak-tahap-9.md section 6).

const DEFAULT_KEEP_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const REPO_DIR = resolve(import.meta.dirname, "..");
// Only files this script named itself are ever deleted: joposae-20261208T020000Z.dump
const BACKUP_PATTERN =
  /^joposae-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump$/;
const PARTIAL_PATTERN = /^joposae-\d{8}T\d{6}Z\.dump\.partial$/;

const readBackupDir = () => {
  const dir = process.env.BACKUP_DIR?.trim() ?? "";
  if (!isAbsolute(dir)) {
    throw new Error("BACKUP_DIR must be an absolute folder");
  }
  // A backup holds every customer's chat; inside the repo it is one "git add" away from GitHub
  const fromRepo = relative(REPO_DIR, dir);
  if (!fromRepo.startsWith("..") && !isAbsolute(fromRepo)) {
    throw new Error("BACKUP_DIR must be outside the repository");
  }
  return dir;
};

const readKeepDays = () => {
  const raw = process.env.BACKUP_KEEP_DAYS?.trim();
  if (!raw) {
    return DEFAULT_KEEP_DAYS;
  }
  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error(
      `BACKUP_KEEP_DAYS must be a positive integer, got "${raw}"`,
    );
  }
  return days;
};

// 2026-12-08T02:00:00.000Z -> 20261208T020000Z
const toStamp = (date) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");

// When a backup was made, read from its name: the file time changes when someone copies it
const madeAt = (name) => {
  const [, year, month, day, hour, minute, second] = name.match(BACKUP_PATTERN);
  return Date.UTC(year, month - 1, day, hour, minute, second);
};

// Deletes backups older than keepDays, and leftovers of runs that were cut off. The newest backup
// always stays, even when backups stopped working long ago.
const removeOldBackups = async (dir, keepDays, now) => {
  const names = await readdir(dir);
  const backups = names
    .filter((name) => BACKUP_PATTERN.test(name))
    .sort((a, b) => madeAt(b) - madeAt(a));
  const old = backups
    .slice(1)
    .filter((name) => now - madeAt(name) > keepDays * DAY_MS);
  const leftovers = [];
  for (const name of names.filter((entry) => PARTIAL_PATTERN.test(entry))) {
    // A young one may belong to a backup that is running right now
    if (now - (await stat(join(dir, name))).mtimeMs > DAY_MS) {
      leftovers.push(name);
    }
  }
  for (const name of [...old, ...leftovers]) {
    await rm(join(dir, name));
  }
  return old.length;
};

// Returns { file, sizeBytes, removedCount }. Throws when anything is wrong with the new backup; the
// old ones are only cleaned up after it was proven readable.
const createBackup = async () => {
  const dir = readBackupDir();
  const keepDays = readKeepDays();
  // Only the user who runs this may read the folder and its files (no effect on Windows)
  process.umask(0o077);
  await mkdir(dir, { recursive: true });

  const now = new Date();
  const file = join(dir, `joposae-${toStamp(now)}.dump`);
  // Written under another name first, so a backup that was cut off never looks like a finished one
  const partial = `${file}.partial`;
  try {
    await runPostgresTool("pg_dump", ["--format=custom", `--file=${partial}`]);
    // Reads the whole file and throws the result away. pg_restore --list would only read the table
    // of contents at the start, and call a half-written file fine.
    await runPostgresTool("pg_restore", ["--file=-", partial]);
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  const { size: sizeBytes } = await stat(file);
  const removedCount = await removeOldBackups(dir, keepDays, now.getTime());
  return { file, sizeBytes, removedCount };
};

export { createBackup };
