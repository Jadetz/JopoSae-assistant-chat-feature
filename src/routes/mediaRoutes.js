import { Router } from "express";
import {
  handleGetMedia,
  handleDeleteMedia,
} from "../controllers/mediaController.js";

const router = Router();

router.get("/:messageId", handleGetMedia);
router.delete("/:messageId", handleDeleteMedia);

export default router;
