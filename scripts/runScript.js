import pool from "../src/db.js";
import ERROR_CODES from "../src/lib/errorCodes.js";
import logger from "../src/lib/logger.js";
import { reportError } from "../src/services/errorReporter.js";
import { createBackup } from "./databaseBackup.js";

// What the two database commands share: the backup step, and a clear end. A failure must end with
// a non-zero exit code, so cron, systemd, or the person typing the command notices.

const log = logger.child({ component: "database-script" });

// Also saved as backup.failed, so a nightly backup that stops working shows up on Kesehatan sistem
const backUpOrReport = async () => {
  try {
    const { file, sizeBytes, removedCount } = await createBackup();
    log.info(
      { file, size_bytes: sizeBytes, removed_count: removedCount },
      "Database backup finished",
    );
  } catch (error) {
    await reportError(
      log,
      { err: error, code: ERROR_CODES.BACKUP_FAILED },
      "Database backup failed",
    );
    throw error;
  }
};

const runScript = async (work) => {
  try {
    await work();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
};

export { log, backUpOrReport, runScript };
