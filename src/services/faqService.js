import { withAdminTransaction } from "../db.js";
import {
  findAllFaqs,
  findFaqById,
  findFaqsOfService,
  insertFaq,
  updateFaqContent,
  updateFaqActive,
  lockFaqIdsOfService,
  updateFaqOrder,
} from "../repositories/faqsRepository.js";
import { cleanText } from "../lib/messageClassifier.js";
import { findUnansweredQuestions } from "../repositories/messageRepository.js";
import { findPeriodBounds } from "../repositories/statsRepository.js";
import { findServiceById } from "../repositories/serviceRepository.js";
import {
  parseId,
  checkBodyShape,
  isIdList,
  isSameIdSet,
  readText,
  readTimestamp,
} from "../lib/requestInput.js";
import { fail, succeed } from "../lib/serviceResult.js";

// ---- Read

const INVALID_ID_MESSAGE = "Mohon maaf, ID FAQ tidak valid.";
const NOT_FOUND_MESSAGE = "Mohon maaf, FAQ tidak ditemukan.";

const listFaqs = async () => {
  const faqs = await findAllFaqs();
  return succeed(200, "Daftar FAQ berhasil diambil.", faqs);
};

const getFaq = async (idParam) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const faq = await findFaqById(id);
  if (faq === null) {
    return fail(404, NOT_FOUND_MESSAGE);
  }
  return succeed(200, "Data FAQ berhasil diambil.", faq);
};

// ---- Unanswered questions (MD/kontrak-tahap-6.md section 6)

const UNANSWERED_PERIOD_DAYS = { "7d": 7, "30d": 30 };
const UNANSWERED_MAX_GROUPS = 50;
// Grouping runs in memory, because the rule for "the same question" is cleanText
const UNANSWERED_MAX_MESSAGES = 5000;
// The longest question a FAQ may have, so an example always fits the form
const UNANSWERED_TEXT_MAX = 300;

// Customers sometimes type a phone number into their question. Eight digits or more, also when
// written with spaces, dots or dashes, are hidden.
const hideLongNumbers = (text) => text.replace(/\d(?:[\s.-]?\d){7,}/g, "••••");

const toExample = (body) =>
  Array.from(hideLongNumbers(body.replace(/\s+/g, " ").trim()))
    .slice(0, UNANSWERED_TEXT_MAX)
    .join("");

// Messages that are the same after cleanText count as one question, shown the way it was typed last.
const listUnansweredQuestions = async (periodParam = "7d") => {
  // typeof: a repeated ?period= arrives as an array, and hasOwn would turn ["7d"] into "7d"
  if (
    typeof periodParam !== "string" ||
    !Object.hasOwn(UNANSWERED_PERIOD_DAYS, periodParam)
  ) {
    return fail(400, "Mohon maaf, period harus 7d atau 30d.");
  }
  const { period_start: start } = await findPeriodBounds(
    UNANSWERED_PERIOD_DAYS[periodParam],
  );
  const messages = await findUnansweredQuestions(
    start,
    UNANSWERED_MAX_MESSAGES,
  );

  const groups = new Map();
  // Newest first, so the first message of a group is its example
  for (const message of messages) {
    const key = cleanText(message.body);
    const group = groups.get(key);
    if (group) {
      group.count += 1;
    } else {
      groups.set(key, {
        text: toExample(message.body),
        count: 1,
        last_asked_at: message.created_at,
      });
    }
  }
  // sort() is stable: questions asked equally often stay newest first
  const questions = [...groups.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, UNANSWERED_MAX_GROUPS);
  return succeed(
    200,
    "Daftar pertanyaan belum terjawab berhasil diambil.",
    questions,
  );
};

// ---- Create and edit

// The only keys each write accepts (MD/kontrak-api-tahap-4.md section 3).
const CREATE_FIELDS = ["service_id", "question", "answer", "is_active"];
const EDIT_FIELDS = ["service_id", "question", "answer", "expected_updated_at"];
const ACTIVE_FIELDS = ["is_active", "expected_updated_at"];

const QUESTION_MAX_LENGTH = 300;
const ANSWER_MAX_LENGTH = 3000;

const SERVICE_ID_MESSAGE =
  "Mohon maaf, service_id harus berupa ID layanan, atau null untuk FAQ umum.";
const SERVICE_NOT_FOUND_MESSAGE =
  "Mohon maaf, layanan yang dipilih tidak ditemukan.";
const CONFLICT_MESSAGE =
  "Mohon maaf, FAQ ini baru saja diubah admin lain. Muat ulang halaman untuk melihat versi terbaru.";
const INVALID_TIMESTAMP_MESSAGE =
  "Mohon maaf, waktu perubahan terakhir (expected_updated_at) tidak valid.";
const INVALID_ACTIVE_MESSAGE =
  "Mohon maaf, status aktif harus bernilai true atau false.";

// service_id of a body: null (FAQ umum) or a JSON number id. Text such as "5" is refused,
// so a body never reaches the database with a type the dashboard does not send.
const readServiceId = (value) => {
  if (value === null) {
    return { valid: true, value: null };
  }
  const id = typeof value === "number" ? parseId(value) : null;
  return id === null ? { valid: false } : { valid: true, value: id };
};

// service_id, question, and answer of a create or edit body: { values } or { message }.
// A missing key is undefined and fails its check, so all three are required.
const readFaqContent = (body) => {
  const serviceId = readServiceId(body.service_id);
  if (!serviceId.valid) {
    return { message: SERVICE_ID_MESSAGE };
  }
  const question = readText(body.question, { maxLength: QUESTION_MAX_LENGTH });
  if (!question.valid) {
    return {
      message: "Mohon maaf, pertanyaan wajib diisi, maksimal 300 karakter.",
    };
  }
  const answer = readText(body.answer, { maxLength: ANSWER_MAX_LENGTH });
  if (!answer.valid) {
    return {
      message: "Mohon maaf, jawaban wajib diisi, maksimal 3000 karakter.",
    };
  }
  return {
    values: {
      serviceId: serviceId.value,
      question: question.value,
      answer: answer.value,
    },
  };
};

// FAQ umum (null) needs no lookup. A number must name a service that exists, active or not;
// without this check a wrong id would hit the foreign key and answer 500.
const isKnownService = async (serviceId, client) => {
  if (serviceId === null) {
    return true;
  }
  const service = await findServiceById(serviceId, client);
  return service !== null;
};

// After a guarded UPDATE (see faqsRepository): the fresh row, or why nothing was written,
// 404 when the FAQ is gone and 409 when someone else saved first.
const finishGuardedWrite = async (id, updated, client, message) => {
  const faq = await findFaqById(id, client);
  if (!updated) {
    return faq === null
      ? fail(404, NOT_FOUND_MESSAGE)
      : fail(409, CONFLICT_MESSAGE);
  }
  return succeed(200, message, faq);
};

const createFaq = async (body, adminId) => {
  const shapeError = checkBodyShape(body, CREATE_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const content = readFaqContent(body);
  if (content.message) {
    return fail(400, content.message);
  }
  const isActive = body.is_active ?? true;
  if (typeof isActive !== "boolean") {
    return fail(400, INVALID_ACTIVE_MESSAGE);
  }

  return withAdminTransaction(adminId, async (client) => {
    const serviceKnown = await isKnownService(content.values.serviceId, client);
    if (!serviceKnown) {
      return fail(404, SERVICE_NOT_FOUND_MESSAGE);
    }
    const id = await insertFaq({ ...content.values, isActive }, client);
    const faq = await findFaqById(id, client);
    return succeed(201, "FAQ berhasil ditambahkan.", faq);
  });
};

const updateFaq = async (idParam, body, adminId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const shapeError = checkBodyShape(body, EDIT_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const content = readFaqContent(body);
  if (content.message) {
    return fail(400, content.message);
  }
  const expectedUpdatedAt = readTimestamp(body.expected_updated_at);
  if (expectedUpdatedAt === null) {
    return fail(400, INVALID_TIMESTAMP_MESSAGE);
  }

  return withAdminTransaction(adminId, async (client) => {
    const serviceKnown = await isKnownService(content.values.serviceId, client);
    if (!serviceKnown) {
      return fail(404, SERVICE_NOT_FOUND_MESSAGE);
    }
    const updated = await updateFaqContent(
      id,
      content.values,
      expectedUpdatedAt,
      client,
    );
    return finishGuardedWrite(id, updated, client, "FAQ berhasil diperbarui.");
  });
};

const setFaqActive = async (idParam, body, adminId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const shapeError = checkBodyShape(body, ACTIVE_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  if (typeof body.is_active !== "boolean") {
    return fail(400, INVALID_ACTIVE_MESSAGE);
  }
  const expectedUpdatedAt = readTimestamp(body.expected_updated_at);
  if (expectedUpdatedAt === null) {
    return fail(400, INVALID_TIMESTAMP_MESSAGE);
  }

  const message = body.is_active
    ? "FAQ berhasil diaktifkan."
    : "FAQ berhasil dinonaktifkan.";
  return withAdminTransaction(adminId, async (client) => {
    const updated = await updateFaqActive(
      id,
      body.is_active,
      expectedUpdatedAt,
      client,
    );
    return finishGuardedWrite(id, updated, client, message);
  });
};

// ---- Order within one service

const ORDER_FIELDS = ["service_id", "ids"];

const reorderFaqs = async (body, adminId) => {
  const shapeError = checkBodyShape(body, ORDER_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const serviceId = readServiceId(body.service_id);
  if (!serviceId.valid) {
    return fail(400, SERVICE_ID_MESSAGE);
  }
  const { ids } = body;
  if (!isIdList(ids)) {
    return fail(400, "Mohon maaf, ids harus berupa daftar ID FAQ.");
  }

  return withAdminTransaction(adminId, async (client) => {
    const serviceKnown = await isKnownService(serviceId.value, client);
    if (!serviceKnown) {
      return fail(404, SERVICE_NOT_FOUND_MESSAGE);
    }
    const currentIds = await lockFaqIdsOfService(serviceId.value, client);
    if (!isSameIdSet(ids, currentIds)) {
      return fail(
        409,
        "Mohon maaf, daftar FAQ layanan ini sudah berubah. Muat ulang halaman, lalu susun ulang urutannya.",
      );
    }
    await updateFaqOrder(ids, client);
    const faqs = await findFaqsOfService(serviceId.value, client);
    return succeed(200, "Urutan FAQ berhasil disimpan.", faqs);
  });
};

export {
  listUnansweredQuestions,
  listFaqs,
  getFaq,
  createFaq,
  updateFaq,
  setFaqActive,
  reorderFaqs,
};
