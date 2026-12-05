// What every content service function answers, read by sendServiceResult in respond.js.
// A failure carries no data: the dashboard reloads the list itself after an error.
const fail = (statusCode, message) => ({ success: false, statusCode, message });

const succeed = (statusCode, message, data) => ({
  success: true,
  statusCode,
  message,
  data,
});

export { fail, succeed };
