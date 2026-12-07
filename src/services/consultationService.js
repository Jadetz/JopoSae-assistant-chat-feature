import { withTransaction } from "../db.js";
import { findActiveByKey } from "../repositories/serviceRepository.js";
import {
  findConversationById,
  markHandedOff,
} from "../repositories/conversationRepository.js";
import {
  createConsultation,
  findConsultations,
  findConsultationById,
  updateConsultationStatus,
  findOpenConsultation,
  changeConsultationStatus,
  findConsultationStatus,
} from "../repositories/consultationRepository.js";
import { parseId, checkBodyShape } from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";

// create consultation to admin
const buildAdminLink = (text) => {
  const adminNumber = process.env.ADMIN_WHATSAPP_NUMBER;
  if (!adminNumber) {
    throw new Error("ADMIN_WHATSAPP_NUMBER is not set");
  }
  return `https://wa.me/${adminNumber}?text=${encodeURIComponent(text)}`;
};

const requestConsultationLink = async (conversationId, service) => {
  const link = buildAdminLink(
    `Halo, saya ingin konsultasi layanan ${service.name}.`,
  );
  // the link status and handed_off_at are saved together, or not all
  await withTransaction(async (client) => {
    const open = await findOpenConsultation(conversationId, service.id, client);
    // Only a new consultation gets link_generated. An open one keeps its status when the customer
    // asks for the link again: writing it would undo an admin's Sedang ditangani, or even a
    // Selesai saved between the read above and the write.
    if (!open) {
      const created = await createConsultation(
        conversationId,
        service.id,
        client,
      );
      await updateConsultationStatus(created.id, "link_generated", client);
    }
    await markHandedOff(conversationId, client);
  });
  return link;
};
const requestConsultation = async (conversationId, serviceKey) => {
  const conversation = await findConversationById(conversationId);
  if (!conversation) {
    return {
      success: false,
      message: "Mohon maaf, percakapan tidak ditemukan.",
    };
  }

  const service = await findActiveByKey(serviceKey);
  if (!service) {
    return {
      success: false,
      message: "Mohon maaf, layanan tidak tersedia.",
    };
  }
  const consultation = await createConsultation(conversationId, service.id);
  return {
    success: true,
    message: "Permintaan konsultasi berhasil dibuat.",
    data: consultation,
  };
};

const getConsultations = async (status) => {
  const validStatuses = ["pending", "link_generated", "closed", "cancelled"];
  // Empty or whitespace-only status means "no filter"
  const normalizedStatus = typeof status === "string" ? status.trim() : status;
  if (normalizedStatus && !validStatuses.includes(normalizedStatus)) {
    return {
      success: false,
      message: "Mohon maaf, status konsultasi tidak valid.",
    };
  }
  const findConsultationResult = await findConsultations(
    normalizedStatus || null,
  );
  return {
    success: true,
    message: "Daftar konsultasi berhasil diambil.",
    data: findConsultationResult,
  };
};

const getConsultationById = async (idParam) => {
  // parseId also refuses ids above the integer column range, which made the query throw (500).
  const numericId = parseId(idParam);
  if (numericId === null) {
    return {
      success: false,
      statusCode: 400,
      message: "Mohon maaf, ID konsultasi tidak valid.",
    };
  }

  const findConsultationByIdResult = await findConsultationById(numericId);
  if (findConsultationByIdResult === null) {
    return {
      success: false,
      statusCode: 404,
      message: "Mohon maaf, data konsultasi tidak ditemukan.",
    };
  }
  return {
    success: true,
    message: "Data konsultasi berhasil ditemukan.",
    data: findConsultationByIdResult,
  };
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
    return fail(400, "Mohon maaf, ID konsultasi tidak valid.");
  }
  const change = readStatusChange(body);
  if (change.message) {
    return fail(400, change.message);
  }

  const changed = await changeConsultationStatus({
    id,
    ...change.values,
    adminId,
    allowedFrom: ALLOWED_FROM[change.values.status],
  });
  if (!changed) {
    // Read only to choose the answer; the UPDATE above already refused the change.
    const currentStatus = await findConsultationStatus(id);
    if (currentStatus === null) {
      return fail(404, "Mohon maaf, data konsultasi tidak ditemukan.");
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
  const consultation = await findConsultationById(id);
  return succeed(200, "Status konsultasi berhasil diperbarui.", consultation);
};
export {
  requestConsultation,
  getConsultations,
  getConsultationById,
  requestUpdateConsultationStatus,
  buildAdminLink,
  requestConsultationLink,
};
