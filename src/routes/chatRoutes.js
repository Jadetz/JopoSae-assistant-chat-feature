import { Router } from "express";
import {
  handleListContacts,
  handleSearchContacts,
  handleGetContactDetail,
  handleListMessages,
} from "../controllers/chatController.js";

const router = Router();

router.get("/", handleListContacts);
// Before /:contactId, so "search" is never read as a contact id
router.get("/search", handleSearchContacts);
router.get("/:contactId", handleGetContactDetail);
router.get("/:contactId/messages", handleListMessages);

export default router;
