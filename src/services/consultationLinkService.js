import { replyConfig } from "../config/replyConfig.js";
import { withTransaction } from "../db.js";
import { generateRefCode } from "../lib/refCode.js";
import {
  lockConversationById,
  markHandedOff,
} from "../repositories/conversationRepository.js";
import {
  createConsultation,
  findLatestOpenOfContact,
  findOpenConsultation,
  saveConsultationQuestion,
} from "../repositories/consultationRepository.js";
import { findLastUnansweredQuestion } from "../repositories/messageRepository.js";

// Creating consultations and their wa.me text, shared by the bot and the API. Apart from
// consultationService.js, which needs API settings the bot must be able to run without.

// With about 594,000 codes, five clashes in a row mean something else is broken.
const MAX_CODE_TRIES = 5;

// The customer's question is cut here, and the database refuses a longer one.
const QUESTION_MAX = 200;

// One line, so it reads as part of the sentence. Array.from counts whole characters: slicing the
// string itself could cut an emoji in half. null when nothing is left.
const shortenQuestion = (body) => {
  const characters = Array.from((body ?? "").replace(/\s+/g, " ").trim());
  if (characters.length === 0) {
    return null;
  }
  return characters.length <= QUESTION_MAX
    ? characters.join("")
    : `${characters.slice(0, QUESTION_MAX - 1).join("")}…`;
};

// What the customer's WhatsApp is filled with. serviceName is null for a general consultation,
// question is null when there was none.
const buildConsultationText = (serviceName, refCode, question) => {
  const subject =
    serviceName === null
      ? "konsultasi umum"
      : `konsultasi layanan ${serviceName}`;
  const sentences = [`Halo, saya ingin ${subject}.`];
  if (question !== null) {
    const end = /[.?!…]$/.test(question) ? "" : ".";
    sentences.push(`Pertanyaan: ${question}${end}`);
  }
  sentences.push(`Kode: ${refCode}`);
  return sentences.join(" ");
};

const adminNumber = () => {
  const number = process.env.ADMIN_WHATSAPP_NUMBER;
  if (!number) {
    throw new Error("ADMIN_WHATSAPP_NUMBER is not set");
  }
  return number;
};

const workingHoursText = () =>
  replyConfig.workingHours
    ? `Jam kerja admin kami: ${replyConfig.workingHours}.`
    : "Admin kami membalas pada jam kerja.";

const buildAdminLink = (text) =>
  `https://wa.me/${adminNumber()}?text=${encodeURIComponent(text)}`;

const toLink = (serviceName, refCode, question) => ({
  link: buildAdminLink(buildConsultationText(serviceName, refCode, question)),
  refCode,
  serviceName,
});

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

// The consultation this request continues, or null for a new one: { id, ref_code, service_name }.
// Without a service the customer may simply be asking for the last link again: after a link the
// screen goes back to the main menu, so "admin" typed twice would otherwise open a second one.
const findConsultationToContinue = async (conversation, service, client) => {
  if (service === null) {
    const latest = await findLatestOpenOfContact(
      conversation.contact_id,
      replyConfig.contextMinutes,
      client,
    );
    if (latest !== null) {
      return latest;
    }
  }
  const open = await findOpenConsultation(
    conversation.id,
    service?.id ?? null,
    client,
  );
  return open && { ...open, service_name: service?.name ?? null };
};

// The customer asks the bot for an admin. service: the one on screen, or null for a general
// consultation. Returns { link, refCode, serviceName }.
// Asking again while the consultation is open gives the same code and leaves its status alone
// (KEPUTUSAN 37): writing link_generated would undo an admin's Sedang ditangani.
const requestConsultationLink = async (conversation, service) =>
  // The consultation and handed_off_at are saved together, or not at all
  withTransaction(async (client) => {
    // An admin may be adding the same consultation from the dashboard right now
    await lockConversationById(conversation.id, client);
    await markHandedOff(conversation.id, client);
    const newQuestion = shortenQuestion(
      await findLastUnansweredQuestion(conversation.id, client),
    );

    const continued = await findConsultationToContinue(
      conversation,
      service,
      client,
    );
    if (continued !== null) {
      const question = await saveConsultationQuestion(
        continued.id,
        newQuestion,
        client,
      );
      return toLink(continued.service_name, continued.ref_code, question);
    }

    const created = await createWithRefCode(
      {
        conversationId: conversation.id,
        serviceId: service?.id ?? null,
        status: "link_generated",
        createdBy: null,
        question: newQuestion,
      },
      client,
    );
    return toLink(service?.name ?? null, created.ref_code, newQuestion);
  });

export {
  adminNumber,
  workingHoursText,
  buildConsultationText,
  createWithRefCode,
  requestConsultationLink,
};
