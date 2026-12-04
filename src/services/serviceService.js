import { withAdminTransaction } from "../db.js";
import {
  findAllServices,
  findServiceById,
  insertService,
  updateServiceText,
  updateServiceActive,
  lockAllServiceIds,
  updateServiceOrder,
} from "../repositories/serviceRepository.js";
import {
  parseId,
  isPlainObject,
  findUnknownField,
  readText,
  readTimestamp,
} from "../lib/requestInput.js";

// Every function below answers { success, statusCode, message, data }
// for sendServiceResult in respond.js.
const fail = (statusCode, message) => ({ success: false, statusCode, message });

const succeed = (statusCode, message, data) => ({
  success: true,
  statusCode,
  message,
  data,
});

// ---- Read

const INVALID_ID_MESSAGE = "Mohon maaf, ID layanan tidak valid.";
const NOT_FOUND_MESSAGE = "Mohon maaf, layanan tidak ditemukan.";

const listServices = async () => {
  const services = await findAllServices();
  return succeed(200, "Daftar layanan berhasil diambil.", services);
};

const getService = async (idParam) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const service = await findServiceById(id);
  if (service === null) {
    return fail(404, NOT_FOUND_MESSAGE);
  }
  return succeed(200, "Data layanan berhasil diambil.", service);
};

// ---- Create and edit

// The only keys each write accepts (MD/kontrak-api-tahap-4.md section 2).
// service_key is accepted on create only: it is locked once the service exists.
const CREATE_FIELDS = [
  "service_key",
  "name",
  "summary",
  "description",
  "is_active",
];
const EDIT_FIELDS = ["name", "summary", "description", "expected_updated_at"];
const ACTIVE_FIELDS = ["is_active", "expected_updated_at"];

const SERVICE_KEY_PATTERN = /^[a-z0-9_]{2,40}$/;
const NAME_MAX_LENGTH = 100;
const SUMMARY_MAX_LENGTH = 255;
const DESCRIPTION_MAX_LENGTH = 2000;

const CONFLICT_MESSAGE =
  "Mohon maaf, layanan ini baru saja diubah admin lain. Muat ulang halaman untuk melihat versi terbaru.";
const INVALID_TIMESTAMP_MESSAGE =
  "Mohon maaf, waktu perubahan terakhir (expected_updated_at) tidak valid.";
const INVALID_ACTIVE_MESSAGE =
  "Mohon maaf, status aktif harus bernilai true atau false.";

// Every write body must be a JSON object holding only its allowed keys.
// Returns the message to send back, or null when the shape is fine.
const checkBodyShape = (body, allowedFields) => {
  if (!isPlainObject(body)) {
    return "Mohon maaf, data yang dikirim harus berupa objek JSON.";
  }
  if (findUnknownField(body, allowedFields) !== null) {
    return "Mohon maaf, data yang dikirim berisi kolom yang tidak dikenal.";
  }
  return null;
};

// name, summary, and description of a create or edit body: { values } or { message }.
const readServiceText = (body) => {
  const name = readText(body.name, { maxLength: NAME_MAX_LENGTH });
  if (!name.valid) {
    return {
      message: "Mohon maaf, nama layanan wajib diisi, maksimal 100 karakter.",
    };
  }
  const summary = readText(body.summary ?? null, {
    maxLength: SUMMARY_MAX_LENGTH,
    optional: true,
  });
  if (!summary.valid) {
    return { message: "Mohon maaf, ringkasan maksimal 255 karakter." };
  }
  const description = readText(body.description ?? null, {
    maxLength: DESCRIPTION_MAX_LENGTH,
    optional: true,
  });
  if (!description.valid) {
    return { message: "Mohon maaf, deskripsi maksimal 2000 karakter." };
  }
  return {
    values: {
      name: name.value,
      summary: summary.value,
      description: description.value,
    },
  };
};

// After a guarded UPDATE (see serviceRepository): the fresh row, or why nothing was written,
// 404 when the service is gone and 409 when someone else saved first.
const finishGuardedWrite = async (id, updated, client, message) => {
  const service = await findServiceById(id, client);
  if (!updated) {
    return service === null
      ? fail(404, NOT_FOUND_MESSAGE)
      : fail(409, CONFLICT_MESSAGE);
  }
  return succeed(200, message, service);
};

const createService = async (body, adminId) => {
  const shapeError = checkBodyShape(body, CREATE_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const serviceKey = body.service_key;
  if (typeof serviceKey !== "string" || !SERVICE_KEY_PATTERN.test(serviceKey)) {
    return fail(
      400,
      "Mohon maaf, kode layanan harus 2-40 karakter berupa huruf kecil, angka, atau garis bawah.",
    );
  }
  const text = readServiceText(body);
  if (text.message) {
    return fail(400, text.message);
  }
  const isActive = body.is_active ?? true;
  if (typeof isActive !== "boolean") {
    return fail(400, INVALID_ACTIVE_MESSAGE);
  }

  const service = await withAdminTransaction(adminId, async (client) => {
    const id = await insertService(
      { serviceKey, ...text.values, isActive },
      client,
    );
    return id === null ? null : findServiceById(id, client);
  });
  if (service === null) {
    return fail(409, "Mohon maaf, kode layanan sudah dipakai layanan lain.");
  }
  return succeed(201, "Layanan berhasil ditambahkan.", service);
};

const updateService = async (idParam, body, adminId) => {
  const id = parseId(idParam);
  if (id === null) {
    return fail(400, INVALID_ID_MESSAGE);
  }
  const shapeError = checkBodyShape(body, EDIT_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  // The form always sends all four, so a missing key is a broken request, not "leave it as is".
  if (!EDIT_FIELDS.every((field) => Object.hasOwn(body, field))) {
    return fail(
      400,
      "Mohon maaf, name, summary, description, dan expected_updated_at wajib dikirim.",
    );
  }
  const text = readServiceText(body);
  if (text.message) {
    return fail(400, text.message);
  }
  const expectedUpdatedAt = readTimestamp(body.expected_updated_at);
  if (expectedUpdatedAt === null) {
    return fail(400, INVALID_TIMESTAMP_MESSAGE);
  }

  return withAdminTransaction(adminId, async (client) => {
    const updated = await updateServiceText(
      id,
      text.values,
      expectedUpdatedAt,
      client,
    );
    return finishGuardedWrite(
      id,
      updated,
      client,
      "Layanan berhasil diperbarui.",
    );
  });
};

const setServiceActive = async (idParam, body, adminId) => {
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
    ? "Layanan berhasil diaktifkan."
    : "Layanan berhasil dinonaktifkan.";
  return withAdminTransaction(adminId, async (client) => {
    const updated = await updateServiceActive(
      id,
      body.is_active,
      expectedUpdatedAt,
      client,
    );
    return finishGuardedWrite(id, updated, client, message);
  });
};

// ---- Menu order

const ORDER_FIELDS = ["ids"];

// True when ids holds every current id exactly once, and nothing else.
const isSameIdSet = (ids, currentIds) => {
  const uniqueIds = new Set(ids);
  return (
    uniqueIds.size === ids.length &&
    ids.length === currentIds.length &&
    currentIds.every((id) => uniqueIds.has(id))
  );
};

const reorderServices = async (body, adminId) => {
  const shapeError = checkBodyShape(body, ORDER_FIELDS);
  if (shapeError !== null) {
    return fail(400, shapeError);
  }
  const { ids } = body;
  const isIdList =
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.every((id) => Number.isInteger(id) && id > 0);
  if (!isIdList) {
    return fail(400, "Mohon maaf, ids harus berupa daftar ID layanan.");
  }

  return withAdminTransaction(adminId, async (client) => {
    const currentIds = await lockAllServiceIds(client);
    if (!isSameIdSet(ids, currentIds)) {
      return fail(
        409,
        "Mohon maaf, daftar layanan sudah berubah. Muat ulang halaman, lalu susun ulang urutannya.",
      );
    }
    await updateServiceOrder(ids, client);
    const services = await findAllServices(client);
    return succeed(200, "Urutan layanan berhasil disimpan.", services);
  });
};

export {
  listServices,
  getService,
  createService,
  updateService,
  setServiceActive,
  reorderServices,
};
