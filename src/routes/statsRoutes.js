import { Router } from "express";
import {
  handleGetSummary,
  handleGetDaily,
  handleGetLastScreens,
  handleGetConsultationStats,
} from "../controllers/statsController.js";

const router = Router();
router.get("/summary", handleGetSummary); // Ringkasan cards, ?period=today|7d|30d.
router.get("/daily", handleGetDaily); // chart, one row per WIB.
router.get("/last-screens", handleGetLastScreens); // closed sessions per last screen.
router.get("/consultations", handleGetConsultationStats); // per service + 8 newest

export default router;
