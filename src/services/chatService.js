import {
  findContactCardById,
  findContactIdOfConversation,
  findMessageById,
  findContactCards,
  countContactCards,
  searchContactCards,
  findContactById,
  findSessionsOfContact,
  findConsultationsOfSessions,
  findIdleTimeoutMinutes,
  findMessagesOfContact,
  hasOlderMessage,
} from "../repositories/chatRepository.js";
import { parseId } from "../lib/requestInput.js";
import { maskNumber } from "../lib/maskNumber.js";
import { fail, succeed } from "../lib/serviceResult.js";

// Live chat for the dashboard (MD/kontrak-api-tahap-5.md section 3). Monitoring only.
// Every row is reshaped here before it leaves: the full number becomes masked_number, and
// nothing that points at a file on disk (media_key) is ever selected or sent.

const FILTERS = ["all", "active", "handed_off"];
const PAGE_SIZE = 30;
const SEARCH_LIMIT = 50;
const SESSION_LIMIT = 50;
const DEFAULT_MESSAGE_LIMIT = 50;
const MAX_MESSAGE_LIMIT = 100;
const SEARCH_MIN_LENGTH = 2;
const SEARCH_MAX_LENGTH = 50;
// "08123", "+62 812-34" and "6281234" all count as a number search once 4 digits are typed
const NUMBER_SEARCH_PATTERN = /^[+\d\s-]+$/;
const NUMBER_SEARCH_MIN_DIGITS = 4;
// The cursor is the text chatRepository gave out: UTC, up to microseconds
const CURSOR_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MEDIA_TYPES = [
  "image",
  "sticker",
  "video",
  "audio",
  "voice_note",
  "document",
];

// A query value Express gives as a string; repeated keys become an array and are refused.
const isAbsentOrText = (value) =>
  value === undefined || typeof value === "string";

const toCard = (row) => ({
  contact_id: row.contact_id,
  name: row.display_name,
  masked_number: maskNumber(row.whatsapp_number, row.whatsapp_id_kind),
  id_kind: row.whatsapp_id_kind,
  last_session: {
    id: row.session_id,
    status: row.session_status,
    handed_off: row.handed_off_at !== null,
    resumed_from_id: row.resumed_from_id,
    last_activity_at: row.last_activity_at,
  },
  last_customer_message: row.last_message_type
    ? {
        message_type: row.last_message_type,
        body: row.last_message_body,
        created_at: row.last_message_at,
      }
    : null,
  is_active: row.session_status === "active",
});

// url only while the file is stored; every other status is drawn as a placeholder bubble
const toMessage = (row) => ({
  id: row.id,
  conversation_id: row.conversation_id,
  direction: row.direction,
  message_type: row.message_type,
  body: row.body,
  created_at: row.created_at,
  reply_kind: row.reply_kind,
  reply_source: row.reply_source,
  send_status: row.send_status,
  media: MEDIA_TYPES.includes(row.message_type)
    ? {
        status: row.media_status,
        size_bytes:
          row.media_size_bytes === null ? null : Number(row.media_size_bytes),
        file_name: row.media_file_name,
        url: row.media_status === "stored" ? `/api/media/${row.id}` : null,
        deleted_by: row.media_deleted_by,
        deleted_at: row.media_deleted_at,
      }
    : null,
});

// The cursor of a card list page: both parts or none. Returns { cursor } or { message }.
const readCursor = (query) => {
  const { before_at: beforeAt, before_id: beforeId } = query;
  if (beforeAt === undefined && beforeId === undefined) {
    return { cursor: null };
  }
  const id = typeof beforeId === "string" ? parseId(beforeId) : null;
  if (
    typeof beforeAt !== "string" ||
    !CURSOR_AT_PATTERN.test(beforeAt) ||
    id === null
  ) {
    return {
      message:
        "Mohon maaf, kursor halaman (before_at dan before_id) tidak valid.",
    };
  }
  return { cursor: { at: beforeAt, id } };
};

const listContacts = async (query) => {
  if (!isAbsentOrText(query.filter)) {
    return fail(400, "Mohon maaf, filter tidak valid.");
  }
  const filter = query.filter ?? "all";
  if (!FILTERS.includes(filter)) {
    return fail(400, "Mohon maaf, filter harus all, active, atau handed_off.");
  }
  const page = readCursor(query);
  if (page.message) {
    return fail(400, page.message);
  }
  const rows = await findContactCards({
    filter,
    cursor: page.cursor,
    limit: PAGE_SIZE,
  });
  const counts = await countContactCards();
  const last = rows.at(-1);
  return succeed(200, "Daftar kontak berhasil diambil.", {
    contacts: rows.map(toCard),
    counts,
    next_cursor:
      rows.length === PAGE_SIZE
        ? { before_at: last.cursor_at, before_id: last.contact_id }
        : null,
  });
};

// LIKE treats % and _ as wildcards and \ as the escape: all three are made literal
const escapeLike = (text) => text.replace(/[\\%_]/g, "\\$&");

// Numbers are stored with the country code, but people type "0812...". null when the digits do not
// start with 0.
const withCountryCode = (digits) =>
  digits.startsWith("0") ? `62${digits.slice(1)}` : null;

const searchContacts = async (query) => {
  if (typeof query.q !== "string") {
    return fail(400, "Mohon maaf, kata pencarian (q) wajib diisi.");
  }
  const text = query.q.trim();
  if (text.length < SEARCH_MIN_LENGTH || text.length > SEARCH_MAX_LENGTH) {
    return fail(400, "Mohon maaf, kata pencarian harus 2 sampai 50 karakter.");
  }
  const digits = text.replace(/\D/g, "");
  const isNumberSearch =
    NUMBER_SEARCH_PATTERN.test(text) &&
    digits.length >= NUMBER_SEARCH_MIN_DIGITS;
  const rows = await searchContactCards({
    digits: isNumberSearch ? digits : null,
    numberStart: isNumberSearch ? withCountryCode(digits) : null,
    namePattern: isNumberSearch ? null : escapeLike(text),
    limit: SEARCH_LIMIT,
  });
  return succeed(200, "Hasil pencarian berhasil diambil.", {
    contacts: rows.map(toCard),
  });
};

// new = the contact's first session; resumed = continues the previous one; otherwise returning
const originOf = (session) => {
  if (Number(session.position) === 1) {
    return "new";
  }
  return session.resumed_from_id === null ? "returning" : "resumed";
};

const daysSincePrevious = (session) => {
  if (originOf(session) !== "returning" || session.previous_ended_at === null) {
    return null;
  }
  return Math.floor((session.started_at - session.previous_ended_at) / DAY_MS);
};

const getContactDetail = async (contactIdParam) => {
  const contactId = parseId(contactIdParam);
  if (contactId === null) {
    return fail(400, "Mohon maaf, ID kontak tidak valid.");
  }
  const contact = await findContactById(contactId);
  if (contact === null) {
    return fail(404, "Mohon maaf, kontak tidak ditemukan.");
  }
  const sessions = await findSessionsOfContact(contactId, SESSION_LIMIT);
  const consultations = await findConsultationsOfSessions(
    sessions.map((session) => session.id),
  );
  const active =
    sessions.find((session) => session.status === "active") ?? null;
  const idleTimeoutMinutes = active ? await findIdleTimeoutMinutes() : null;

  return succeed(200, "Detail kontak berhasil diambil.", {
    contact: {
      contact_id: contact.id,
      name: contact.display_name,
      masked_number: maskNumber(
        contact.whatsapp_number,
        contact.whatsapp_id_kind,
      ),
      id_kind: contact.whatsapp_id_kind,
    },
    sessions: sessions.map((session) => ({
      id: session.id,
      status: session.status,
      started_at: session.started_at,
      ended_at: session.ended_at,
      closed_at: session.closed_at,
      closed_by: session.closed_by,
      handed_off_at: session.handed_off_at,
      resumed_from_id: session.resumed_from_id,
      origin: originOf(session),
      days_since_previous: daysSincePrevious(session),
      consultations: consultations
        .filter((consultation) => consultation.conversation_id === session.id)
        .map(
          ({
            id,
            status,
            service_name: serviceName,
            created_at: createdAt,
          }) => ({
            id,
            status,
            service_name: serviceName,
            created_at: createdAt,
          }),
        ),
    })),
    active_session: active
      ? {
          id: active.id,
          last_customer_message_at:
            active.last_customer_message_at ?? active.last_activity_at,
          auto_close_at:
            idleTimeoutMinutes === null
              ? null
              : new Date(
                  active.last_activity_at.getTime() +
                    idleTimeoutMinutes * 60 * 1000,
                ),
          close_label: active.handed_off_at === null ? "closed" : "handed_off",
        }
      : null,
  });
};

// ?before= / ?after= as a message id, or null when absent. undefined marks an invalid value.
const readMessageId = (value) => {
  if (value === undefined) {
    return null;
  }
  return typeof value === "string" ? (parseId(value) ?? undefined) : undefined;
};

const readLimit = (value) => {
  if (value === undefined) {
    return DEFAULT_MESSAGE_LIMIT;
  }
  if (typeof value !== "string" || !/^\d{1,3}$/.test(value)) {
    return null;
  }
  const limit = Number(value);
  return limit >= 1 && limit <= MAX_MESSAGE_LIMIT ? limit : null;
};

const listMessages = async (contactIdParam, query) => {
  const contactId = parseId(contactIdParam);
  if (contactId === null) {
    return fail(400, "Mohon maaf, ID kontak tidak valid.");
  }
  const before = readMessageId(query.before);
  const after = readMessageId(query.after);
  if (before === undefined || after === undefined) {
    return fail(400, "Mohon maaf, before dan after harus berupa ID pesan.");
  }
  if (before !== null && after !== null) {
    return fail(400, "Mohon maaf, pilih salah satu: before atau after.");
  }
  const limit = readLimit(query.limit);
  if (limit === null) {
    return fail(400, "Mohon maaf, limit harus bilangan bulat 1 sampai 100.");
  }
  const contact = await findContactById(contactId);
  if (contact === null) {
    return fail(404, "Mohon maaf, kontak tidak ditemukan.");
  }

  const rows = await findMessagesOfContact({ contactId, before, after, limit });
  const hasExtra = rows.length > limit;
  const page = rows.slice(0, limit);
  // The newest-first pages are flipped so the dashboard always gets oldest to newest
  const messages = (after === null ? page.reverse() : page).map(toMessage);
  const oldest = messages[0];
  return succeed(200, "Isi chat berhasil diambil.", {
    messages,
    has_more_before:
      after === null
        ? hasExtra
        : oldest !== undefined && (await hasOlderMessage(contactId, oldest.id)),
    has_more_after: after === null ? false : hasExtra,
  });
};

// One message in the REST shape (the answer of DELETE /api/media/:id), or null
const getMessageById = async (messageId) => {
  const row = await findMessageById(messageId);
  return row === null ? null : toMessage(row);
};

// Live chat events (kontrak section 6) carry the same card and message shapes as REST, so the
// dashboard has one way to read them. null when the row is gone by the time the event is built.
const getMessageEvent = async (messageId) => {
  const row = await findMessageById(messageId);
  if (row === null) {
    return null;
  }
  const card = await findContactCardById(row.contact_id);
  return {
    message: toMessage(row),
    contact: card === null ? null : toCard(card),
  };
};

const getCardOfConversation = async (conversationId) => {
  const contactId = await findContactIdOfConversation(conversationId);
  if (contactId === null) {
    return null;
  }
  const card = await findContactCardById(contactId);
  return card === null ? null : toCard(card);
};

export {
  listContacts,
  searchContacts,
  getContactDetail,
  listMessages,
  getMessageById,
  getMessageEvent,
  getCardOfConversation,
};
