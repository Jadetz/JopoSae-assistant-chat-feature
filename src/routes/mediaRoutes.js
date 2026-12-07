import { Router } from "express";
import {
  handleGetMedia,
  handleDeleteMedia,
  handlePreviewCleanup,
  handleRunCleanup,
} from "../controllers/mediaController.js";

const router = Router();

router.get("/:messageId", handleGetMedia);
router.delete("/:messageId", handleDeleteMedia);
router.post("/cleanup/preview", handlePreviewCleanup); // how many old files, how big
router.post("/cleanup", handleRunCleanup); // delete what the preview showed

export default router;
