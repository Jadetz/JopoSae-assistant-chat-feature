import { Router } from "express";
import { handleGetBadges } from "../controllers/navController.js";

const router = Router();
router.get("/badges", handleGetBadges); // sidebar numbers for Konsultasi and Kesehatan sistem.

export default router;
