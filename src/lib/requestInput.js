// Checks for what a dashboard request sends: path ids and JSON bodies.
// Shared by the content endpoints (services and FAQs).

// Largest value of a PostgreSQL integer column. A bigger id makes the query throw,
// and every 500 is stored as a critical event, so it is rejected here as a 400 instead.
const MAX_ID = 2147483647;

// A path segment such as "12" as a positive whole number, otherwise null.
const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= MAX_ID ? id : null;
};

// A JSON object body. Arrays, null, and a missing body (no JSON sent) are not.
const isPlainObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The first body key outside allowedFields, or null. Rejecting extras keeps a body
// from sneaking in columns such as updated_by or service_key (mass assignment).
const findUnknownField = (body, allowedFields) =>
  Object.keys(body).find((key) => !allowedFields.includes(key)) ?? null;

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

// The ids of a reorder body: a non-empty array of positive whole numbers.
const isIdList = (ids) =>
  Array.isArray(ids) &&
  ids.length > 0 &&
  ids.every((id) => Number.isInteger(id) && id > 0);

// True when ids holds every current id exactly once, and nothing else.
const isSameIdSet = (ids, currentIds) => {
  const uniqueIds = new Set(ids);
  return (
    uniqueIds.size === ids.length &&
    ids.length === currentIds.length &&
    currentIds.every((id) => uniqueIds.has(id))
  );
};

// Trimmed text no longer than maxLength: { valid: true, value } or { valid: false }.
// optional: null and blank text are valid and become null, an empty column.
const readText = (value, { maxLength, optional = false }) => {
  if (optional && value === null) {
    return { valid: true, value: null };
  }
  if (typeof value !== "string") {
    return { valid: false };
  }
  const text = value.trim();
  if (text === "") {
    return optional ? { valid: true, value: null } : { valid: false };
  }
  if (text.length > maxLength) {
    return { valid: false };
  }
  return { valid: true, value: text };
};

// A timestamp sent back by the dashboard, rewritten as ISO so PostgreSQL always accepts it.
// null when it is not a readable time.
const readTimestamp = (value) => {
  if (typeof value !== "string") {
    return null;
  }
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
};

export {
  parseId,
  checkBodyShape,
  isIdList,
  isSameIdSet,
  readText,
  readTimestamp,
};
