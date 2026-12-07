import {
  listFaqs,
  getFaq,
  createFaq,
  updateFaq,
  setFaqActive,
  reorderFaqs,
  listUnansweredQuestions,
} from "../services/faqService.js";
import { sendServiceResult } from "../lib/respond.js";

// Thin on purpose: checks and SQL live in faqService. req.admin comes from requireAdmin.
const handleGetFaqs = async (req, res) => {
  const result = await listFaqs();
  return sendServiceResult(res, result);
};

const handleGetUnansweredQuestions = async (req, res) =>
  sendServiceResult(res, await listUnansweredQuestions(req.query.period));

const handleGetFaq = async (req, res) => {
  const result = await getFaq(req.params.id);
  return sendServiceResult(res, result);
};

const handleCreateFaq = async (req, res) => {
  const result = await createFaq(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleUpdateFaq = async (req, res) => {
  const result = await updateFaq(req.params.id, req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleSetFaqActive = async (req, res) => {
  const result = await setFaqActive(req.params.id, req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleReorderFaqs = async (req, res) => {
  const result = await reorderFaqs(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

export {
  handleGetFaqs,
  handleGetUnansweredQuestions,
  handleGetFaq,
  handleCreateFaq,
  handleUpdateFaq,
  handleSetFaqActive,
  handleReorderFaqs,
};
