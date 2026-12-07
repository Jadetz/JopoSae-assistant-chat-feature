import { Router } from "express";
import {
  handleCreateChatLink,
  handleCreateConsultation,
  handleGetConsultations,
  handleGetConsultationById,
  handleUpdateConsultationStatus,
} from "../controllers/consultationController.js";
import chatLinkRateLimit from "../middlewares/chatLinkRateLimit.js";

const router = Router();
router.get("/", handleGetConsultations); // daftar konsultasi
router.get("/:id", handleGetConsultationById); // detail daftar konsltasi
router.post("/", handleCreateConsultation); // buat konsultasi
router.post("/:id/chat-link", chatLinkRateLimit, handleCreateChatLink); // wa.me link with the customer's number
router.patch("/:id/status", handleUpdateConsultationStatus); // update only status

export default router;
