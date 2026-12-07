import { sendServiceResult } from "../lib/respond.js";
import {
  createChatLink,
  createManualConsultation,
  getConsultationById,
  getConsultations,
  requestUpdateConsultationStatus,
} from "../services/consultationService.js";

// req.admin comes from requireAdmin. Who creates or changes a consultation is always taken from
// there, never from the request body.

const handleGetConsultations = async (req, res) =>
  sendServiceResult(res, await getConsultations(req.query.status));

const handleGetConsultationById = async (req, res) =>
  sendServiceResult(res, await getConsultationById(req.params.id));

const handleCreateConsultation = async (req, res) =>
  sendServiceResult(
    res,
    await createManualConsultation(req.body, req.admin.id),
  );

// The answer holds a full phone number, so no browser or proxy may keep a copy of it
const handleCreateChatLink = async (req, res) => {
  res.set("Cache-Control", "no-store");
  return sendServiceResult(
    res,
    await createChatLink(req.params.id, req.body, req.admin.id),
  );
};

const handleUpdateConsultationStatus = async (req, res) =>
  sendServiceResult(
    res,
    await requestUpdateConsultationStatus(
      req.params.id,
      req.body,
      req.admin.id,
    ),
  );

export {
  handleGetConsultations,
  handleGetConsultationById,
  handleCreateConsultation,
  handleCreateChatLink,
  handleUpdateConsultationStatus,
};
