import { replyConfig } from "../config/replyConfig.js";
import { classifyMessage } from "../lib/messageClassifier.js";
import { findLatestOpenOfContact } from "../repositories/consultationRepository.js";
import { findLastReply } from "../repositories/messageRepository.js";
import { adminNumber, workingHoursText } from "./consultationLinkService.js";

// Replies to words, not to menu numbers or keywords (MD/kontrak-tahap-6.md sections 3 and 5).
// Fixed sentences only, chosen by the word rules. None of them changes current_state, so a number
// from the last list still works after a "makasih".

// Menu-rule replies that end without a numbered menu. All the others show one.
const KINDS_WITHOUT_MENU = ["consult_link", "nontext", "system_error"];

// What "oke" is answered with, by the screen the customer is looking at
const AGREE_BY_SCREEN = {
  main_menu: "Siap, kak. Silakan balas dengan nomor layanan yang mau dilihat.",
  service_menu: "Siap, kak. Silakan balas dengan nomor pilihan di atas.",
  service_info: "Siap, kak. Silakan balas dengan nomor pilihan di atas.",
  faq_list: "Siap, kak. Silakan balas dengan nomor pertanyaan yang mau dibaca.",
};
const AGREE_WITHOUT_MENU =
  "Siap, kak. Ketik *layanan* kalau mau lihat menu lagi.";

const wordReply = (kind, text) => ({ text, kind, source: "word_rule" });

// "nomor di atas" only makes sense when the bot's last message really was a menu that arrived
const isMenuOnScreen = async (conversationId) => {
  const last = await findLastReply(conversationId);
  return (
    last !== null &&
    last.send_status === "sent" &&
    last.reply_source === "menu_rule" &&
    !KINDS_WITHOUT_MENU.includes(last.reply_kind)
  );
};

// link_generated: the bot cannot know whether the customer pressed Kirim in WhatsApp, so it asks
// for that instead of promising that an admin has the message.
const buildStatusText = (consultation) =>
  [
    consultation.status === "link_generated"
      ? `Konsultasi Anda tercatat dengan kode *${consultation.ref_code}*. Pastikan pesan dari link tadi sudah Anda kirim ke admin kami.`
      : `Konsultasi Anda dengan kode *${consultation.ref_code}* sedang ditangani admin kami.`,
    "",
    `${workingHoursText()} Kalau link tidak bisa dibuka, hubungi admin di +${adminNumber()}.`,
    "",
    "Ketik *admin* untuk meminta link lagi, atau *layanan* untuk melihat menu.",
  ].join("\n");

const replyDuringConsultation = (category, consultation) => {
  if (category === "thanks") {
    return wordReply(
      "thanks",
      `Sama-sama, kak. Kode konsultasi Anda *${consultation.ref_code}*. Ketik *layanan* kalau mau lihat menu lagi.`,
    );
  }
  if (category === "agree") {
    return wordReply("agree", AGREE_WITHOUT_MENU);
  }
  return wordReply("consult_status", buildStatusText(consultation));
};

// session = { conversation, origin }. Returns { text, kind, source }, or null when the main menu is
// the better answer: a greeting, or the first words of a customer who has no menu yet.
const buildWordReply = async (text, { conversation, origin }) => {
  const category = classifyMessage(text);
  if (category === "greeting") {
    return null;
  }
  const consultation = await findLatestOpenOfContact(
    conversation.contact_id,
    replyConfig.contextMinutes,
  );
  if (consultation !== null) {
    return replyDuringConsultation(category, consultation);
  }
  if (category === "thanks") {
    return wordReply(
      "thanks",
      "Sama-sama, kak. Ketik *layanan* kalau mau lihat menu lagi.",
    );
  }
  if (origin === "new" || origin === "returning") {
    return null;
  }
  const menuOnScreen = await isMenuOnScreen(conversation.id);
  if (category === "agree") {
    const textForScreen = menuOnScreen
      ? AGREE_BY_SCREEN[conversation.current_state]
      : undefined;
    return wordReply("agree", textForScreen ?? AGREE_WITHOUT_MENU);
  }
  const nextStep = menuOnScreen
    ? "pilih nomor di atas."
    : "ketik *layanan* untuk melihat menu.";
  return wordReply(
    "not_in_list",
    `Maaf, pertanyaan ini belum ada di daftar kami. Ketik *admin* untuk konsultasi, atau ${nextStep}`,
  );
};

export { buildWordReply };
