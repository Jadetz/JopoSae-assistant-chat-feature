import ERROR_CODES from "./errorCodes.js";
// One response shape for every endpoint: success carries data,
// failure carries error.code, and only a 500 adds error.ref_code.

const sendSuccess = (res, { status = 200, message, data = null }) => {
  return res.status(status).json({
    success: true,
    message,
    data,
  });
};

const sendError = (res, { status, code, message, refCode }) => {
  const error = refCode ? { code, ref_code: refCode } : { code };
  return res.status(status).json({
    success: false,
    message,
    error,
  });
};

// Content services answer {success, statusCode, message, data};
// only this HTTP layer turns a failed statusCode into an error code.
const FAILURE_CODES = Object.freeze({
  400: ERROR_CODES.API_BAD_REQUEST,
  404: ERROR_CODES.API_NOT_FOUND,
  409: ERROR_CODES.API_CONFLICT,
});

const sendServiceResult = (res, result) => {
  if (result.success) {
    return sendSuccess(res, {
      status: result.statusCode,
      message: result.message,
      data: result.data,
    });
  }
  return sendError(res, {
    status: result.statusCode,
    code: FAILURE_CODES[result.statusCode],
    message: result.message,
  });
};

export { sendSuccess, sendError, sendServiceResult };
