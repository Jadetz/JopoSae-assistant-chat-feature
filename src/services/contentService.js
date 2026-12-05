import {
  findRecentChanges,
  findRevisionsOf,
  countNewChanges,
  markFaqsSeen,
  markServicesSeen,
} from "../repositories/contentRevisionRepository.js";
import { findFaqById } from "../repositories/faqsRepository.js";
import { findServiceById } from "../repositories/serviceRepository.js";
import { parseId, checkBodyShape } from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";

// Content history and the "Baru" pills (MD/kontrak-api-tahap-4.md section 4).
// Read only: there is no endpoint to edit or delete history, and the database refuses it too.

const ENTITIES = ["faq", "service"];
const ENTITY_MESSAGE = "Mohon maaf, entity harus faq atau service.";

// The feed window. The sidebar badge counts within the same window, so every change the
// badge counts can be found in the feed.
const DEFAULT_DAYS = 7;
const MAX_DAYS = 90;
const FEED_LIMIT = 50;
// One FAQ rarely has more than a handful of events; the cap only stops an endless answer.
const TIMELINE_LIMIT = 200;

// One save can touch several fields with different kinds (moving a FAQ is an edit of
// service_id plus a reorder). The event shows the kind that matters most to an admin.
const EVENT_KIND_ORDER = [
  "create",
  "deactivate",
  "activate",
  "edit",
  "reorder",
];
const eventKind = (changeTypes) =>
  EVENT_KIND_ORDER.find((kind) => changeTypes.includes(kind)) ?? changeTypes[0];

// ?days= as a whole number from 1 to MAX_DAYS; missing means DEFAULT_DAYS. null when invalid.
const readDays = (value) => {
  if (value === undefined) {
    return DEFAULT_DAYS;
  }
  if (typeof value !== "string" || !/^\d{1,3}$/.test(value)) {
    return null;
  }
  const days = Number(value);
  return days >= 1 && days <= MAX_DAYS ? days : null;
};

const listChanges = async (query, adminId) => {
  if (!ENTITIES.includes(query.entity)) {
    return fail(400, ENTITY_MESSAGE);
  }
  const days = readDays(query.days);
  if (days === null) {
    return fail(400, "Mohon maaf, days harus bilangan bulat 1 sampai 90.");
  }
  const rows = await findRecentChanges({
    entityType: query.entity,
    days,
    limit: FEED_LIMIT,
    adminId,
  });
  const changes = rows.map((row) => ({
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    title: row.title,
    service_name: row.service_name,
    change_type: eventKind(row.change_types),
    fields: row.fields,
    changed_by: row.changed_by,
    changed_at: row.changed_at,
    is_new: row.is_new,
  }));
  return succeed(200, "Daftar perubahan berhasil diambil.", changes);
};

const listRevisions = async (entityParam, idParam, adminId) => {
  if (!ENTITIES.includes(entityParam)) {
    return fail(400, ENTITY_MESSAGE);
  }
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, "Mohon maaf, ID tidak valid.");
  }
  // History has no foreign key, so ask the table itself whether the row exists.
  const exists =
    entityParam === "faq"
      ? (await findFaqById(id)) !== null
      : (await findServiceById(id)) !== null;
  if (!exists) {
    return fail(
      404,
      entityParam === "faq"
        ? "Mohon maaf, FAQ tidak ditemukan."
        : "Mohon maaf, layanan tidak ditemukan.",
    );
  }
  const rows = await findRevisionsOf({
    entityType: entityParam,
    entityId: id,
    limit: TIMELINE_LIMIT,
    adminId,
  });
  const events = rows.map((row) => ({
    change_type: eventKind(row.change_types),
    changes: row.changes,
    changed_by: row.changed_by,
    changed_at: row.changed_at,
    is_new: row.is_new,
  }));
  return succeed(200, "Riwayat perubahan berhasil diambil.", events);
};

const markSeen = async (body, adminId) => {
  const shapeError = checkBodyShape(body, ["entity"]);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  if (!ENTITIES.includes(body.entity)) {
    return fail(400, ENTITY_MESSAGE);
  }
  const seenAt =
    body.entity === "faq"
      ? await markFaqsSeen(adminId)
      : await markServicesSeen(adminId);
  return succeed(200, "Perubahan ditandai sudah dilihat.", { seen_at: seenAt });
};

// For the sidebar (navService): new events per page, same window as the feed.
const countNewContentChanges = (adminId) =>
  countNewChanges({ days: DEFAULT_DAYS, adminId });

export { listChanges, listRevisions, markSeen, countNewContentChanges };
