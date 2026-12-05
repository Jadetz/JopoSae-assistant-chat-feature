import {
  listAdmins,
  inviteAdmin,
  revokeAdmin,
  cancelInvitation,
} from "../services/adminService.js";
import { sendServiceResult } from "../lib/respond.js";

// Thin on purpose: checks and SQL live in adminService. requireAdmin puts the owner on
// req.admin, and requireOwner has already refused everyone else.
const handleGetAdmins = async (req, res) => {
  const result = await listAdmins();
  return sendServiceResult(res, result);
};

const handleInviteAdmin = async (req, res) => {
  const result = await inviteAdmin(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleRevokeAdmin = async (req, res) => {
  const result = await revokeAdmin(req.params.id, req.admin.id);
  return sendServiceResult(res, result);
};

const handleCancelInvitation = async (req, res) => {
  const result = await cancelInvitation(req.params.id, req.admin.id);
  return sendServiceResult(res, result);
};

export {
  handleGetAdmins,
  handleInviteAdmin,
  handleRevokeAdmin,
  handleCancelInvitation,
};
