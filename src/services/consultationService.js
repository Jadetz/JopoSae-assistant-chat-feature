import { consultationConfig } from "../config/consultationConfig.js";
import { withAdminTransaction } from "../db.js";
import logger from "../lib/logger.js";
import { maskNumber } from "../lib/maskNumber.js";
import { checkBodyShape, parseId } from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";
import {
  changeConsultationStatus,
  countConsultationsByAge,
  findConsultationById,
  findConsultations,
  findConsultationStatus,
  findOpenConsultation,
  findStatusEvents,
} from "../repositories/consultationRepository.js";
import { lockConversationById } from "../repositories/conversationRepository.js";
import { findActiveByKey } from "../repositories/serviceRepository.js";
import {
  buildConsultationText,
  createWithRefCode,
} from "./consultationLinkService.js";

// Consultations for the dashboard (MD/kontrak-api-tahap-8.md). API only; what the bot uses is in
// consultationLinkService.js.

const log = logger.child({ component: "consultations" });

const INVALID_ID_MESSAGE = "Mohon maaf, ID konsultasi tidak valid.";
const NOT_FOUND_MESSAGE = "Mohon maaf, data konsultasi tidak ditemukan.";
const STATUSES = ["pending", "link_generated", "closed", "cancelled"];

const { checkAfterMinutes, lateAfterMinutes } = consultationConfig;

// "late" (Terlambat), "check" (Perlu dicek), or null. waiting_minutes is null once there is news.
// A customer who asks again does not have to wait for the first limit.
const attentionFor = ({ waiting_minutes: waiting, asked_again_at: asked }) => {
  if (waiting === null) {
    return null;
  }
  if (waiting >= lateAfterMinutes) {
    return "late";
  }
  return waiting >= checkAfterMinutes || asked !== null ? "check" : null;
};

// The shape the dashboard gets. The full number is taken out here and replaced by the masked one.
const toConsultation = ({ whatsapp_number, whatsapp_id_kind, ...row }) => ({
  ...row,
  masked_number: maskNumber(whatsapp_number, whatsapp_id_kind),
  id_kind: whatsapp_id_kind,
  source: row.created_by === null ? "bot" : "admin",
  attention: attentionFor(row),
});

// The first line is the creation, which is not an event: its status is what the first change
// started from, or the current status when nothing changed yet.
const buildHistory = (row, events) => [
  {
    status: events[0]?.old_status ?? row.consultation_status,
    by: row.created_by,
    source: row.created_by === null ? "bot" : "admin",
    at: row.created_at,
    cancel_reason: null,
  },
  ...events.map((event) => ({
    status: event.new_status,
    by: event.changed_by,
    source: event.changed_by === null ? "database" : "admin",
    at: event.changed_at,
    cancel_reason: event.cancel_reason,
  })),
];

const loadDetail = async (id) => {
  const row = await findConsultationById(id);
  if (row === null) {
    return null;
  }
  const events = await findStatusEvents(id);
  return {
    ...toConsultation(row),
    wa_text: buildConsultationText(
      row.service_name,
      row.ref_code,
      row.question,
    ),
    history: buildHistory(row, events),
  };
};

const getConsultations = async (statusParam) => {
  // Empty or whitespace-only status means "no filter". A repeated key is an array and is refused.
  const status =
    typeof statusParam === "string" ? statusParam.trim() : statusParam;
  if (status && !STATUSES.includes(status)) {
    return fail(400, "Mohon maaf, status konsultasi tidak valid.");
  }
  const rows = await findConsultations(status || null);
  // Counted on their own, so the banner stays right while the list is filtered
  const counts = await countConsultationsByAge(
    checkAfterMinutes,
    lateAfterMinutes,
  );
  return succeed(200, "Daftar konsultasi berhasil diambil.", {
    consultations: rows.map(toConsultation),
    counts,
    limits: {
      check_after_minutes: checkAfterMinutes,
      late_after_minutes: lateAfterMinutes,
    },
  });
};

const getConsultationById = async (idParam) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const detail = await loadDetail(id);
  return detail === null
    ? fail(404, NOT_FOUND_MESSAGE)
    : succeed(200, "Data konsultasi berhasil ditemukan.", detail);
};

// The values of a create body: { conversationId, serviceKey } or { message }.
// service_key must be there: null asks for a general consultation on purpose, leaving it out
// is more likely a mistake.
const readCreateBody = (body) => {
  const shapeError = checkBodyShape(body, ["conversation_id", "service_key"]);
  if (shapeError !== null) {
    return { message: shapeError };
  }
  const conversationId =
    typeof body.conversation_id === "number"
      ? parseId(body.conversation_id)
      : null;
  if (conversationId === null) {
    return { message: "Mohon maaf, ID percakapan tidak valid." };
  }
  const serviceKey = body.service_key;
  if (serviceKey === null) {
    return { conversationId, serviceKey };
  }
  if (typeof serviceKey !== "string" || serviceKey.trim() === "") {
    return {
      message:
        "Mohon maaf, service_key harus berupa kode layanan, atau null untuk konsultasi umum.",
    };
  }
  return { conversationId, serviceKey: serviceKey.trim() };
};

// An admin adds a consultation by hand. It starts as Sedang ditangani, because the admin already
// has it, and it does not change the label of the conversation (PRD Konsultasi).
const createManualConsultation = async (body, adminId) => {
  const { message, conversationId, serviceKey } = readCreateBody(body);
  if (message) {
    return fail(400, message);
  }
  const service =
    serviceKey === null ? null : await findActiveByKey(serviceKey);
  if (serviceKey !== null && service === null) {
    return fail(404, "Mohon maaf, layanan tidak tersedia.");
  }
  const serviceId = service?.id ?? null;

  const result = await withAdminTransaction(adminId, async (client) => {
    // Locked, so two admins (or an admin and the bot) cannot both find "nothing open yet"
    const conversation = await lockConversationById(conversationId, client);
    if (conversation === null) {
      return fail(404, "Mohon maaf, percakapan tidak ditemukan.");
    }
    const open = await findOpenConsultation(conversationId, serviceId, client);
    if (open !== null) {
      return fail(
        409,
        `Mohon maaf, percakapan ini masih punya konsultasi terbuka untuk layanan yang sama, dengan kode ${open.ref_code}.`,
      );
    }
    const created = await createWithRefCode(
      {
        conversationId,
        serviceId,
        status: "pending",
        createdBy: adminId,
        question: null,
      },
      client,
    );
    return succeed(201, "Konsultasi berhasil dibuat.", created);
  });
  if (!result.success) {
    return result;
  }
  return succeed(201, result.message, await loadDetail(result.data.id));
};

const LINK_KINDS = ["open", "greet"];

const buildGreeting = (serviceName, refCode) => {
  const subject =
    serviceName === null
      ? "konsultasi dengan admin kami"
      : `konsultasi layanan ${serviceName}`;
  return `Halo kak, kami dari JopoSae. Kakak sempat meminta ${subject}. Ada yang bisa kami bantu? Kode: ${refCode}`;
};

// The only place a full customer number leaves the API: one consultation at a time, when an
// admin presses Buka chat or Sapa pelanggan. Who asked is logged, the number is not.
const createChatLink = async (idParam, body, adminId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const shapeError = checkBodyShape(body, ["kind"]);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  if (!LINK_KINDS.includes(body.kind)) {
    return fail(400, "Mohon maaf, kind harus open atau greet.");
  }
  const row = await findConsultationById(id);
  if (row === null) {
    return fail(404, NOT_FOUND_MESSAGE);
  }
  if (row.whatsapp_id_kind === "lid") {
    return fail(
      409,
      "Mohon maaf, WhatsApp tidak memberikan nomor HP pelanggan ini. Cari kodenya di WhatsApp admin.",
    );
  }
  const url = new URL(
    `https://wa.me/${encodeURIComponent(row.whatsapp_number)}`,
  );
  if (body.kind === "greet") {
    // Not searchParams: it writes spaces as "+", which some WhatsApp versions show as plus signs
    url.search = `?text=${encodeURIComponent(buildGreeting(row.service_name, row.ref_code))}`;
  }
  log.info(
    { consultation_id: id, by_admin_id: adminId, kind: body.kind },
    "Customer chat link requested",
  );
  return succeed(200, "Tautan chat berhasil dibuat.", { url: url.href });
};

// Where each dashboard status may come from (MD/kontrak-api-tahap-4.md section 5).
// link_generated is not a target: only the bot writes it. closed and cancelled are final.
const ALLOWED_FROM = Object.freeze({
  pending: ["link_generated"],
  closed: ["link_generated", "pending"],
  cancelled: ["link_generated", "pending"],
});
const FINAL_STATUSES = ["closed", "cancelled"];
const CANCEL_REASONS = ["no_message", "customer_cancelled", "duplicate"];
const STATUS_FIELDS = ["status", "cancel_reason"];

// status and cancel_reason of a PATCH body: { values } or { message }.
// A reason goes with Batal only, so a stale reason never sits on an open consultation.
const readStatusChange = (body) => {
  const shapeError = checkBodyShape(body, STATUS_FIELDS);
  if (shapeError !== null) {
    return { message: shapeError };
  }
  const { status } = body;
  // typeof first: hasOwn turns ["pending"] into the key "pending" and would let an array through.
  if (typeof status !== "string" || !Object.hasOwn(ALLOWED_FROM, status)) {
    return {
      message: "Mohon maaf, status harus pending, closed, atau cancelled.",
    };
  }
  if (status === "cancelled") {
    if (!CANCEL_REASONS.includes(body.cancel_reason)) {
      return {
        message:
          "Mohon maaf, alasan batal wajib dipilih: no_message, customer_cancelled, atau duplicate.",
      };
    }
    return { values: { status, cancelReason: body.cancel_reason } };
  }
  if (body.cancel_reason !== undefined) {
    return {
      message: "Mohon maaf, alasan batal hanya dikirim untuk status cancelled.",
    };
  }
  return { values: { status, cancelReason: null } };
};

const requestUpdateConsultationStatus = async (idParam, body, adminId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const change = readStatusChange(body);
  if (change.message) {
    return fail(400, change.message);
  }

  const changed = await withAdminTransaction(adminId, (client) =>
    changeConsultationStatus(
      {
        id,
        ...change.values,
        adminId,
        allowedFrom: ALLOWED_FROM[change.values.status],
      },
      client,
    ),
  );
  if (!changed) {
    // Read only to choose the answer; the UPDATE above already refused the change.
    const currentStatus = await findConsultationStatus(id);
    if (currentStatus === null) {
      return fail(404, NOT_FOUND_MESSAGE);
    }
    if (FINAL_STATUSES.includes(currentStatus)) {
      return fail(
        409,
        "Mohon maaf, konsultasi ini sudah Selesai atau Batal, jadi statusnya tidak bisa diubah lagi.",
      );
    }
    return fail(
      409,
      "Mohon maaf, status konsultasi ini baru saja berubah. Muat ulang halaman untuk melihat status terbaru.",
    );
  }
  return succeed(
    200,
    "Status konsultasi berhasil diperbarui.",
    await loadDetail(id),
  );
};

export {
  getConsultations,
  getConsultationById,
  createManualConsultation,
  createChatLink,
  requestUpdateConsultationStatus,
};
