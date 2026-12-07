import { mediaConfig } from "../config/mediaConfig.js";
import { withTransaction } from "../db.js";
import logger from "../lib/logger.js";
import { checkBodyShape, parseId, readTimestamp } from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";
import {
  contentTypeFor,
  downloadNameFor,
  freeBytes,
  isValidKey,
  remove,
} from "../lib/mediaStorage.js";
import {
  findLastMediaDeletion,
  findMediaOfMessage,
  findMediaStorageStats,
  lockStoredMediaBefore,
  markManyMediaDeleted,
  markMediaDeleted,
  summarizeStoredMediaBefore,
} from "../repositories/messageRepository.js";
import { emitToAdmins } from "../realtime/socketRegistry.js";
import { getMessageById } from "./chatService.js";

// Customer media for the dashboard (MD/kontrak-api-tahap-5.md section 4, KEPUTUSAN 29 and 31).
// A file is always found by message id, never by a path from the request.

const log = logger.child({ component: "media" });

const INVALID_ID_MESSAGE = "Mohon maaf, ID pesan tidak valid.";
const NOT_FOUND_MESSAGE = "Mohon maaf, file media tidak ditemukan.";

const DAY = 24 * 60 * 60 * 1000;
const CLEANUP_MIN_DAYS = 7;
const CLEANUP_MAX_DAYS = 3650;
const STORAGE_WINDOW_DAYS = 7;

// What the controller needs to send one file: { key, contentType, inline, downloadName } inside
// a succeed(), or a fail(). A key that does not match the server's pattern (changed in the
// database by hand) is treated as missing, so it can never point outside MEDIA_DIR.
const getMediaFile = async (messageIdParam) => {
  const messageId = parseId(messageIdParam);
  if (messageId === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const row = await findMediaOfMessage(messageId);
  if (
    row === null ||
    row.media_status !== "stored" ||
    !isValidKey(row.media_key)
  ) {
    return fail(404, NOT_FOUND_MESSAGE);
  }
  return succeed(200, "File media ditemukan.", {
    key: row.media_key,
    ...contentTypeFor(row.media_key),
    downloadName: downloadNameFor(row.media_file_name, row.id, row.media_key),
  });
};

// Delete one file. The row changes first and commits, so the file can no longer be served; only
// then is the file removed. A file already gone is fine; a file that cannot be removed is logged
// and left as an orphan nobody can reach (KEPUTUSAN 31).
const deleteMedia = async (messageIdParam, adminId) => {
  const messageId = parseId(messageIdParam);
  if (messageId === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const row = await findMediaOfMessage(messageId);
  if (row === null || row.media_status === null) {
    return fail(404, NOT_FOUND_MESSAGE);
  }
  const oldKey = await markMediaDeleted(messageId, adminId);
  if (oldKey === null) {
    return fail(
      409,
      "Mohon maaf, file ini sudah tidak tersimpan (mungkin baru saja dihapus admin lain).",
    );
  }
  try {
    await remove(oldKey);
  } catch (error) {
    log.error(
      { err: error, message_id: messageId },
      "Media file could not be removed",
    );
  }
  log.info(
    { message_id: messageId, by_admin_id: adminId },
    "Media file deleted",
  );
  return succeed(
    200,
    "File media berhasil dihapus.",
    await getMessageById(messageId),
  );
};

// Step 1 of bulk delete: what would go. The cutoff is fixed here and comes back in step 2, so
// files that grow old while the admin is reading are not swept along.
const previewCleanup = async (body) => {
  const shapeError = checkBodyShape(body, ["older_than_days"]);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const days = body.older_than_days;
  if (
    !Number.isInteger(days) ||
    days < CLEANUP_MIN_DAYS ||
    days > CLEANUP_MAX_DAYS
  ) {
    return fail(
      400,
      `Mohon maaf, umur file harus bilangan bulat dari ${CLEANUP_MIN_DAYS} sampai ${CLEANUP_MAX_DAYS} hari.`,
    );
  }
  const cutoff = new Date(Date.now() - days * DAY).toISOString();
  const summary = await summarizeStoredMediaBefore(cutoff);
  return succeed(200, "Ringkasan file lama berhasil dihitung.", {
    cutoff,
    ...summary,
  });
};

// The cutoff of a confirm body as ISO text, or null. The 7-day minimum is checked again: the
// confirm is its own request, and a hand-made one could otherwise delete yesterday's files.
// The far end leaves one day for a preview that stayed open, and keeps out years PostgreSQL
// cannot read.
const readCutoff = (value) => {
  const cutoff = readTimestamp(value);
  if (cutoff === null) {
    return null;
  }
  const age = Date.now() - new Date(cutoff).getTime();
  return age >= CLEANUP_MIN_DAYS * DAY && age <= (CLEANUP_MAX_DAYS + 1) * DAY
    ? cutoff
    : null;
};

// Removes the files of rows already marked deleted. One that fails does not stop the rest: it
// stays as an orphan nobody can reach. Failures share one log line, because a lost disk would
// fail every file. Returns the bytes really freed.
const removeFiles = async (rows) => {
  let freed = 0;
  const failures = [];
  for (const row of rows) {
    try {
      if (await remove(row.media_key)) {
        freed += Number(row.media_size_bytes);
      }
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    log.error(
      { err: failures[0], failed_count: failures.length },
      "Media files could not be removed in a bulk delete",
    );
  }
  return freed;
};

// Step 2: delete exactly what the preview showed, or nothing. Same order as deleteMedia: the
// rows change and commit first, then the files go.
const runCleanup = async (body, admin) => {
  const shapeError = checkBodyShape(body, ["cutoff", "expected_count"]);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const cutoff = readCutoff(body.cutoff);
  if (cutoff === null) {
    return fail(
      400,
      `Mohon maaf, batas waktu tidak valid. File harus berumur minimal ${CLEANUP_MIN_DAYS} hari.`,
    );
  }
  const expectedCount = body.expected_count;
  if (!Number.isInteger(expectedCount) || expectedCount < 1) {
    return fail(400, "Mohon maaf, jumlah file harus bilangan bulat positif.");
  }

  const deleted = await withTransaction(async (client) => {
    const rows = await lockStoredMediaBefore(cutoff, client);
    if (rows.length !== expectedCount) {
      return null;
    }
    const deletedAt = await markManyMediaDeleted(
      rows.map((row) => row.id),
      admin.id,
      client,
    );
    return { rows, deletedAt };
  });
  if (deleted === null) {
    return fail(
      409,
      "Mohon maaf, jumlah file berubah sejak dicek, jadi belum ada yang dihapus. Silakan cek ulang.",
    );
  }

  // One event instead of one per file. An open chat can tell from the cutoff which of its files are
  // gone: the same rule as lockStoredMediaBefore. Sent before the files go, which can take a while.
  emitToAdmins("media:cleaned", {
    cutoff,
    deleted_at: deleted.deletedAt,
    deleted_by: { id: admin.id, name: admin.name },
  });

  const freedBytes = await removeFiles(deleted.rows);
  log.info(
    {
      by_admin_id: admin.id,
      cutoff,
      deleted_count: deleted.rows.length,
      freed_bytes: freedBytes,
    },
    "Old media files deleted",
  );
  return succeed(200, "File lama berhasil dihapus.", {
    deleted_count: deleted.rows.length,
    freed_bytes: freedBytes,
  });
};

// Penyimpanan media and Ruang disk on Kesehatan (kontrak section 4). free_percent is rounded
// down, so "below warn_free_percent" means the same for the rounded and the real number.
const getMediaStorage = async () => {
  const disk = await freeBytes();
  const stats = await findMediaStorageStats(STORAGE_WINDOW_DAYS);
  const lastCleanup = await findLastMediaDeletion();
  return succeed(200, "Data penyimpanan media berhasil diambil.", {
    stored_bytes: stats.stored_bytes,
    stored_count: stats.stored_count,
    disk_free_bytes: disk.free,
    disk_total_bytes: disk.total,
    free_percent: Math.floor((disk.free / disk.total) * 100),
    warn_free_percent: mediaConfig.warnFreePercent,
    last_7_days: stats.notStored,
    last_cleanup: lastCleanup,
  });
};

export {
  getMediaFile,
  deleteMedia,
  previewCleanup,
  runCleanup,
  getMediaStorage,
};
