import {
  listServices,
  getService,
  createService,
  updateService,
  setServiceActive,
  reorderServices,
} from "../services/serviceService.js";
import { sendServiceResult } from "../lib/respond.js";

// Thin on purpose: checks and SQL live in serviceService. req.admin comes from requireAdmin.
const handleGetServices = async (req, res) => {
  const result = await listServices();
  return sendServiceResult(res, result);
};

const handleGetService = async (req, res) => {
  const result = await getService(req.params.id);
  return sendServiceResult(res, result);
};

const handleCreateService = async (req, res) => {
  const result = await createService(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleUpdateService = async (req, res) => {
  const result = await updateService(req.params.id, req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleSetServiceActive = async (req, res) => {
  const result = await setServiceActive(req.params.id, req.body, req.admin.id);
  return sendServiceResult(res, result);
};

const handleReorderServices = async (req, res) => {
  const result = await reorderServices(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

export {
  handleGetServices,
  handleGetService,
  handleCreateService,
  handleUpdateService,
  handleSetServiceActive,
  handleReorderServices,
};
