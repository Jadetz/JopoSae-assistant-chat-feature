import logger from "../lib/logger.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { sendError } from "../lib/respond.js";

const log = logger.child({
  component: "auth",
});

// Mounted after requireAdmin, which puts the signed-in admin on req.admin.
// Checked here on the server: hiding the menu in the dashboard does not stop a direct request.
// The role is read from admins on every request, so a role change takes effect at once.
const requireOwner = (req, res, next) => {
  if (req.admin.role !== "owner") {
    log.warn(
      { code: ERROR_CODES.API_FORBIDDEN, admin_id: req.admin.id },
      "Owner-only route refused",
    );
    return sendError(res, {
      status: 403,
      code: ERROR_CODES.API_FORBIDDEN,
      message: "Mohon maaf, halaman ini hanya untuk owner.",
    });
  }
  return next();
};

export default requireOwner;
