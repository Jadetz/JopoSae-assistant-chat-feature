import {
  findAllActive,
  findActiveById,
} from "../repositories/serviceRepository.js";
import { updateConversationState } from "../repositories/conversationRepository.js";
import {
  findActiveFaqsByServiceId,
  findActiveFaqForService,
} from "../repositories/faqsRepository.js";
import { findKeyword } from "../lib/messageClassifier.js";
import {
  requestConsultationLink,
  workingHoursText,
} from "./consultationLinkService.js";
import { buildWordReply } from "./wordReplyService.js";

// Each show* function saves where the customer is now, then returns the text to send.
// buildReply returns { text, kind, source }: kind is the reply_kind stored with the reply (KEPUTUSAN
// 28), the main content of the message, so the live chat can tell what the bot answered. source is
// who picked it: the menu rules here, or the word rules in wordReplyService.js.
// A screen with a numbered list also saves the ids behind the numbers (list_item_ids), so a
// later "3" means the third item the customer was shown, whatever the dashboard changed since.

// A reply that picks a numbered item: one or two digits, nothing else. Number() also reads
// "1e0", "0x2", "2.0" and "+2" as numbers, but none of those is what the customer was shown.
const CHOICE_PATTERN = /^[0-9]{1,2}$/;

// The id behind the number the customer typed, from the list saved with that screen.
// null when the reply is not a choice, when the number is outside the list, or when no list
// was saved (a new conversation, or one that started before migration 004).
const pickListedId = (conversation, text) => {
  if (!CHOICE_PATTERN.test(text)) {
    return null;
  }
  const ids = conversation.list_item_ids ?? [];
  return ids[Number(text) - 1] ?? null;
};

const showMainMenu = async (conversation) => {
  const services = await findAllActive();
  if (services.length === 0) {
    return `_Mohon maaf, saat ini belum ada layanan yang tersedia_`;
  }
  await updateConversationState(
    conversation.id,
    "main_menu",
    null,
    services.map((service) => service.id),
  );
  const lines = services.map((service, index) => {
    const summary = service.summary
      ? `_${service.summary}_`
      : "_Ringkasan layanan belum tersedia_";
    return `${index + 1}. *${service.name}*
    ${summary} \n`;
  });
  return [
    "👋🏻Halo! Selamat datang di *JopoSae Labs Digital Platform*. Anda sedang mengobrol dengan asisten otomatis kami.",
    "",
    "*JopoSae Labs Digital Platform* adalah platform digital yang menyediakan solusi untuk kebutuhan pengelolaan layanan dan transaksi.",
    "",
    "_Kami menyediakan beberapa layanan untuk mitra dan pelanggan. Silakan pilih layanan yang ingin Anda ketahui:_",
    "",
    ...lines,
    `*Ketik angka 1–${services.length} untuk memilih layanan.*`,
    "_Ketik layanan untuk kembali ke menu utama._",
    "_Ketik admin untuk konsultasi._",
  ].join("\n");
};

const showServiceMenu = async (conversation, service) => {
  await updateConversationState(
    conversation.id,
    "service_menu",
    service.id,
    null,
  );
  let summary;
  if (service.summary) {
    summary = `_${service.summary}_`;
  } else {
    summary = "Ringkasan layanan belum tersedia";
  }
  return [
    `*${service.name}*`,
    "",
    summary,
    "",
    "Apa yang ingin Anda lakukan?",
    "",
    "1. Lihat informasi layanan",
    "2. Konsultasi dengan admin",
    "3. Kembali ke menu utama",
    "",
    "*Ketik angka 1-3 untuk memilih layanan.*",
    "_Ketik layanan untuk kembali ke menu utama._",
  ].join("\n");
};

const showServiceInfo = async (conversation, service) => {
  await updateConversationState(
    conversation.id,
    "service_info",
    service.id,
    null,
  );
  return [
    `*Informasi ${service.name}*`,
    "",
    service.description ?? "Mohon maaf, Informasi layanan belum tersedia",
    "",
    "Untuk mengetahui fitur, mekanisme penggunaan, atau kesesuaian layanan dengan kebutuhan Anda, silakan pilih:",
    "",
    "1. Tanya tentang cara kerja layanan",
    "2. Konsultasi dengan admin",
    `3. Kembali ke kategori ${service.name}`,
    "4. Menu utama",
    "",
    "*Ketik angka 1-4 untuk memilih layanan.*",
    "_Ketik layanan untuk kembali ke menu utama._",
  ].join("\n");
};

const showFaqList = async (conversation, service, faqs) => {
  await updateConversationState(
    conversation.id,
    "faq_list",
    service.id,
    faqs.map((faq) => faq.id),
  );
  const lines = faqs.map((faq, index) => `${index + 1}. ${faq.question}`);
  return [
    `*Pertanyaan seputar ${service.name}*`,
    "",
    ...lines,
    "0. Kembali ke informasi layanan",
    "",
    "*Silakan balas dengan nomor pertanyaan*",
    "_Ketik layanan untuk kembali ke menu utama._",
    "_Ketik admin untuk konsultasi._",
  ].join("\n");
};

// service: the one on screen, or null when the customer is not looking at one
const showConsultation = async (conversation, service) => {
  const { link, refCode, serviceName } = await requestConsultationLink(
    conversation,
    service,
  );
  // main_menu without a list: the menu was not shown here, so a "1" after this gets the menu first
  await updateConversationState(conversation.id, "main_menu", null, null);
  return [
    serviceName === null
      ? "Baik, Anda akan diarahkan ke admin JopoSae untuk konsultasi umum."
      : `Baik, Anda akan diarahkan ke admin JopoSae untuk konsultasi mengenai *${serviceName}*.`,
    "",
    "Silakan klik tautan berikut untuk menghubungi admin kami:",
    link,
    "",
    "Pesan konsultasi sudah disiapkan. Setelah WhatsApp terbuka, silakan tekan *Kirim* untuk memulai percakapan dengan admin kami.",
    "",
    `Kode konsultasi Anda: *${refCode}*. Mohon jangan hapus kode ini dari pesan, supaya admin kami bisa menemukan chat Anda.`,
    "",
    workingHoursText(),
    "",
    "_Ketik layanan untuk kembali ke menu utama._",
  ].join("\n");
};

// The previous session is over: say so, then start again from the main menu
const showSessionEnded = async (conversation) =>
  [
    "_Sesi obrolan sebelumnya sudah berakhir. Silakan pilih layanan_",
    "",
    await showMainMenu(conversation),
  ].join("\n");

const reply = (kind, text) => ({ text, kind, source: "menu_rule" });

// The service whose screen the customer is on, or null. One that was switched off since counts as
// none: a new consultation should not be about a service we no longer offer.
const findServiceOnScreen = async (conversation) => {
  if (conversation.current_state === "main_menu") {
    return null;
  }
  return (await findActiveById(conversation.selected_service_id)) ?? null;
};

// Wrong choice: say so, then show the same screen again.
// A resumed conversation goes back to the main menu instead, the customer may not remember the old screen.
// showSameScreen is a function, so the old screen is not saved again when it is not shown.
const invalidChoice = async (session, showSameScreen) => {
  if (session.origin === "resumed") {
    return reply("fallback", await showSessionEnded(session.conversation));
  }
  return reply(
    "not_in_list",
    `_Mohon maaf, pilihan tidak tersedia._\n\n${await showSameScreen()}`,
  );
};

// session = { conversation, origin } from conversationService, decided in messageHandler.js
const buildReply = async (incoming, session) => {
  const text = (incoming.text ?? "").trim().toLowerCase();
  const { conversation, origin } = session;

  const keyword = findKeyword(text);
  if (keyword === "layanan") {
    return reply("main_menu", await showMainMenu(conversation));
  }
  if (keyword === "admin") {
    return reply(
      "consult_link",
      await showConsultation(
        conversation,
        await findServiceOnScreen(conversation),
      ),
    );
  }

  // Words go to the word rules. What is left below has no letters: a number from the menu, or a
  // lone emoji, which gets the same answer as a wrong number.
  if (/\p{L}/u.test(text)) {
    const wordReply = await buildWordReply(text, session);
    if (wordReply !== null) {
      return wordReply;
    }
    return origin === "resumed" || origin === "returning"
      ? reply("fallback", await showSessionEnded(conversation))
      : reply("main_menu", await showMainMenu(conversation));
  }

  // Back after a long time: the old screen is too old to answer from
  if (origin === "returning") {
    return reply("fallback", await showSessionEnded(conversation));
  }

  // A number that is not in the menu the customer was shown gets the menu, and so does one
  // typed before any menu was shown
  if (conversation.current_state === "main_menu") {
    const serviceId = pickListedId(conversation, text);
    if (serviceId === null) {
      return origin === "resumed"
        ? reply("fallback", await showSessionEnded(conversation))
        : reply("main_menu", await showMainMenu(conversation));
    }
    // Checked again: the service may have been switched off since the menu was sent
    const service = await findActiveById(serviceId);
    if (!service) {
      return reply(
        "main_menu",
        [
          "_Mohon maaf, layanan itu baru saja tidak tersedia. Berikut daftar terbaru:_",
          "",
          await showMainMenu(conversation),
        ].join("\n"),
      );
    }
    return reply("service_menu", await showServiceMenu(conversation, service));
  }

  // The other screens belong to the service chosen earlier
  const service = await findActiveById(conversation.selected_service_id);
  if (!service) {
    return reply("main_menu", await showMainMenu(conversation));
  }

  if (conversation.current_state === "service_menu") {
    if (text === "1") {
      return reply(
        "service_info",
        await showServiceInfo(conversation, service),
      );
    }
    if (text === "2") {
      return reply(
        "consult_link",
        await showConsultation(conversation, service),
      );
    }
    if (text === "3") {
      return reply("main_menu", await showMainMenu(conversation));
    }
    return invalidChoice(session, () => showServiceMenu(conversation, service));
  }

  if (conversation.current_state === "service_info") {
    if (text === "1") {
      const faqs = await findActiveFaqsByServiceId(service.id);
      if (faqs.length === 0) {
        return reply(
          "service_info",
          [
            "Mohon maaf, belum ada daftar pertanyaan untuk layanan ini.",
            "",
            await showServiceInfo(conversation, service),
          ].join("\n"),
        );
      }
      return reply("faq_list", await showFaqList(conversation, service, faqs));
    }
    if (text === "2") {
      return reply(
        "consult_link",
        await showConsultation(conversation, service),
      );
    }
    if (text === "3") {
      return reply(
        "service_menu",
        await showServiceMenu(conversation, service),
      );
    }
    if (text === "4") {
      return reply("main_menu", await showMainMenu(conversation));
    }
    return invalidChoice(session, () => showServiceInfo(conversation, service));
  }

  if (conversation.current_state === "faq_list") {
    if (text === "0") {
      return reply(
        "service_info",
        await showServiceInfo(conversation, service),
      );
    }
    const faqId = pickListedId(conversation, text);
    const faqs = await findActiveFaqsByServiceId(service.id);
    if (faqId === null) {
      return invalidChoice(session, () =>
        showFaqList(conversation, service, faqs),
      );
    }
    // Checked again: the FAQ may have been switched off or moved to another service
    const faq = await findActiveFaqForService(faqId, service.id);
    if (!faq) {
      if (faqs.length === 0) {
        return reply(
          "service_info",
          [
            "_Mohon maaf, pertanyaan itu baru saja tidak tersedia._",
            "",
            await showServiceInfo(conversation, service),
          ].join("\n"),
        );
      }
      return reply(
        "faq_list",
        [
          "_Mohon maaf, pertanyaan itu baru saja tidak tersedia._",
          "",
          await showFaqList(conversation, service, faqs),
        ].join("\n"),
      );
    }
    return reply(
      "faq_answer",
      [
        `*${faq.question}*`,
        faq.answer,
        "",
        await showFaqList(conversation, service, faqs),
      ].join("\n"),
    );
  }

  // Unknown or old state (e.g. service_list): start again from the menu
  return reply("main_menu", await showMainMenu(conversation));
};

export { buildReply };
