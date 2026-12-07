import { withTransaction } from "../db.js";
import { generateRefCode } from "../lib/refCode.js";
import {
  lockConversationById,
  markHandedOff,
} from "../repositories/conversationRepository.js";
import {
  createConsultation,
  findOpenConsultation,
} from "../repositories/consultationRepository.js";

// Creating consultations and their wa.me text, shared by the bot and the API. Apart from
// consultationService.js, which needs API settings the bot must be able to run without.

// With about 594,000 codes, five clashes in a row mean something else is broken.
const MAX_CODE_TRIES = 5;

// What the customer's WhatsApp is filled with. serviceName is null for a general consultation.
const buildConsultationText = (serviceName, refCode) => {
  const subject =
    serviceName === null
      ? "konsultasi umum"
      : `konsultasi layanan ${serviceName}`;
  return `Halo, saya ingin ${subject}. Kode: ${refCode}`;
};

const buildAdminLink = (text) => {
  const adminNumber = process.env.ADMIN_WHATSAPP_NUMBER;
  if (!adminNumber) {
    throw new Error("ADMIN_WHATSAPP_NUMBER is not set");
  }
  return `https://wa.me/${adminNumber}?text=${encodeURIComponent(text)}`;
};

// Inserts a consultation under a new code and returns { id, ref_code }. A code that is already
// taken gives no row instead of an error, so the surrounding transaction survives the retry.
const createWithRefCode = async (fields, db) => {
  for (let attempt = 0; attempt < MAX_CODE_TRIES; attempt += 1) {
    const created = await createConsultation(
      { ...fields, refCode: generateRefCode() },
      db,
    );
    if (created !== null) {
      return created;
    }
  }
  throw new Error("No free consultation code after several tries");
};

// The customer asks the bot for an admin. Returns { link, refCode }.
// Asking again while the consultation is open gives the same code and leaves its status alone
// (KEPUTUSAN 37): writing link_generated would undo an admin's Sedang ditangani.
const requestConsultationLink = async (conversationId, service) =>
  // The consultation and handed_off_at are saved together, or not at all
  withTransaction(async (client) => {
    // An admin may be adding the same consultation from the dashboard right now
    await lockConversationById(conversationId, client);
    const consultation =
      (await findOpenConsultation(conversationId, service.id, client)) ??
      (await createWithRefCode(
        {
          conversationId,
          serviceId: service.id,
          status: "link_generated",
          createdBy: null,
        },
        client,
      ));
    await markHandedOff(conversationId, client);
    const text = buildConsultationText(service.name, consultation.ref_code);
    return { link: buildAdminLink(text), refCode: consultation.ref_code };
  });

export { buildConsultationText, createWithRefCode, requestConsultationLink };
