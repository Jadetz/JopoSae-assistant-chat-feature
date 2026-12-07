import logger from "../lib/logger.js";
import { parseId } from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";
import {
  contentTypeFor,
  downloadNameFor,
  isValidKey,
  remove,
} from "../lib/mediaStorage.js";
import {
  findMediaOfMessage,
  markMediaDeleted,
} from "../repositories/messageRepository.js";
import { getMessageById } from "./chatService.js";

// Customer media for the dashboard (MD/kontrak-api-tahap-5.md section 4, KEPUTUSAN 29 and 31).
// A file is always found by message id, never by a path from the request.

const log = logger.child({ component: "media" });

const INVALID_ID_MESSAGE = "Mohon maaf, ID pesan tidak valid.";
const NOT_FOUND_MESSAGE = "Mohon maaf, file media tidak ditemukan.";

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

export { getMediaFile, deleteMedia };
