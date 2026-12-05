import {
  findAllActive,
  findActiveById,
} from "../repositories/serviceRepository.js";
import { updateConversationState } from "../repositories/conversationRepository.js";
import {
  findActiveFaqsByServiceId,
  findActiveFaqForService,
} from "../repositories/faqsRepository.js";
import { requestConsultationLink } from "./consultationService.js";

// Each show* function saves where the customer is now, then returns the text to send.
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
    "👋🏻Halo! Selamat datang di *JopoSae Labs Digital Platform*.",
    "",
    "*JopoSae Labs Digital Platform* adalah platform digital yang menyediakan solusi untuk kebutuhan pengelolaan layanan dan transaksi.",
    "",
    "_Kami menyediakan beberapa layanan untuk mitra dan pelanggan. Silakan pilih layanan yang ingin Anda ketahui:_",
    "",
    ...lines,
    `*Ketik angka 1–${services.length} untuk memilih layanan.*`,
    "_Ketik layanan untuk kembali ke menu utama._",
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
  ].join("\n");
};

const showConsultation = async (conversation, service) => {
  const link = await requestConsultationLink(conversation.id, service);
  // main_menu without a list: the menu was not shown here, so a "1" after this gets the menu first
  await updateConversationState(conversation.id, "main_menu", null, null);
  return [
    `Baik, Anda akan diarahkan ke admin JopoSae untuk konsultasi mengenai *${service.name}*.`,
    "",
    "Silakan klik tautan berikut untuk menghubungi admin kami:",
    link,
    "",
    "Pesan konsultasi sudah disiapkan. Setelah WhatsApp terbuka, silakan tekan *Kirim* untuk memulai percakapan dengan admin kami.",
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

// Wrong choice: say so, then show the same screen again.
// A resumed conversation goes back to the main menu instead, the customer may not remember the old screen.
// showSameScreen is a function, so the old screen is not saved again when it is not shown.
const invalidChoice = async (session, showSameScreen) => {
  if (session.origin === "resumed") {
    return showSessionEnded(session.conversation);
  }
  return `_Mohon maaf, pilihan tidak tersedia._\n\n${await showSameScreen()}`;
};

// session = { conversation, origin } from conversationService, decided in bot.js
const buildReply = async (incoming, session) => {
  const text = (incoming.text ?? "").trim().toLowerCase();
  const { conversation, origin } = session;

  if (text === "layanan") {
    return showMainMenu(conversation);
  }

  // Back after a long time: the old screen is too old to answer from
  if (origin === "returning") {
    return showSessionEnded(conversation);
  }

  // Anything that is not a number from the menu the customer was shown gets the menu,
  // including the first message of a new conversation (no menu has been shown yet)
  if (conversation.current_state === "main_menu") {
    const serviceId = pickListedId(conversation, text);
    if (serviceId === null) {
      return origin === "resumed"
        ? showSessionEnded(conversation)
        : showMainMenu(conversation);
    }
    // Checked again: the service may have been switched off since the menu was sent
    const service = await findActiveById(serviceId);
    if (!service) {
      return [
        "_Mohon maaf, layanan itu baru saja tidak tersedia. Berikut daftar terbaru:_",
        "",
        await showMainMenu(conversation),
      ].join("\n");
    }
    return showServiceMenu(conversation, service);
  }

  // The other screens belong to the service chosen earlier
  const service = await findActiveById(conversation.selected_service_id);
  if (!service) {
    return showMainMenu(conversation);
  }

  if (conversation.current_state === "service_menu") {
    if (text === "1") {
      return showServiceInfo(conversation, service);
    }
    if (text === "2") {
      return showConsultation(conversation, service);
    }
    if (text === "3") {
      return showMainMenu(conversation);
    }
    return invalidChoice(session, () => showServiceMenu(conversation, service));
  }

  if (conversation.current_state === "service_info") {
    if (text === "1") {
      const faqs = await findActiveFaqsByServiceId(service.id);
      if (faqs.length === 0) {
        return [
          "Mohon maaf, belum ada daftar pertanyaan untuk layanan ini.",
          "",
          await showServiceInfo(conversation, service),
        ].join("\n");
      }
      return showFaqList(conversation, service, faqs);
    }
    if (text === "2") {
      return showConsultation(conversation, service);
    }
    if (text === "3") {
      return showServiceMenu(conversation, service);
    }
    if (text === "4") {
      return showMainMenu(conversation);
    }
    return invalidChoice(session, () => showServiceInfo(conversation, service));
  }

  if (conversation.current_state === "faq_list") {
    if (text === "0") {
      return showServiceInfo(conversation, service);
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
        return [
          "_Mohon maaf, pertanyaan itu baru saja tidak tersedia._",
          "",
          await showServiceInfo(conversation, service),
        ].join("\n");
      }
      return [
        "_Mohon maaf, pertanyaan itu baru saja tidak tersedia._",
        "",
        await showFaqList(conversation, service, faqs),
      ].join("\n");
    }
    return [
      `*${faq.question}*`,
      faq.answer,
      "",
      await showFaqList(conversation, service, faqs),
    ].join("\n");
  }

  // Unknown or old state (e.g. service_list): start again from the menu
  return showMainMenu(conversation);
};

export { buildReply };
