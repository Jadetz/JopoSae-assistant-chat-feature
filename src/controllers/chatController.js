import {
  listContacts,
  searchContacts,
  getContactDetail,
  listMessages,
} from "../services/chatService.js";
import { sendServiceResult } from "../lib/respond.js";

// Thin on purpose: checks, SQL, and masking live in chatService.
const handleListContacts = async (req, res) => {
  const result = await listContacts(req.query);
  return sendServiceResult(res, result);
};

const handleSearchContacts = async (req, res) => {
  const result = await searchContacts(req.query);
  return sendServiceResult(res, result);
};

const handleGetContactDetail = async (req, res) => {
  const result = await getContactDetail(req.params.contactId);
  return sendServiceResult(res, result);
};

const handleListMessages = async (req, res) => {
  const result = await listMessages(req.params.contactId, req.query);
  return sendServiceResult(res, result);
};

export {
  handleListContacts,
  handleSearchContacts,
  handleGetContactDetail,
  handleListMessages,
};
