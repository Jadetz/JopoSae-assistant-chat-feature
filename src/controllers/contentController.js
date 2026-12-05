import {
  listChanges,
  listRevisions,
  markSeen,
} from "../services/contentService.js";
import { sendServiceResult } from "../lib/respond.js";

// Thin on purpose: checks and SQL live in contentService. req.admin comes from requireAdmin,
// and decides which changes are "Baru" for the admin asking.
const handleGetChanges = async (req, res) => {
  const result = await listChanges(req.query, req.admin.id);
  return sendServiceResult(res, result);
};

const handleGetRevisions = async (req, res) => {
  const result = await listRevisions(
    req.params.entity,
    req.params.id,
    req.admin.id,
  );
  return sendServiceResult(res, result);
};

const handleMarkSeen = async (req, res) => {
  const result = await markSeen(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

export { handleGetChanges, handleGetRevisions, handleMarkSeen };
