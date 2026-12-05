import { Router } from "express";
import {
  handleGetChanges,
  handleGetRevisions,
  handleMarkSeen,
} from "../controllers/contentController.js";

const router = Router();

router.get("/changes", handleGetChanges);
router.get("/:entity/:id/revisions", handleGetRevisions);
router.post("/seen", handleMarkSeen);

export default router;
