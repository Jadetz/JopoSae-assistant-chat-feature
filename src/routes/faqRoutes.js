import { Router } from "express";
import {
  handleGetFaqs,
  handleGetFaq,
  handleCreateFaq,
  handleUpdateFaq,
  handleSetFaqActive,
  handleReorderFaqs,
} from "../controllers/faqController.js";

const router = Router();

router.get("/", handleGetFaqs);
router.get("/:id", handleGetFaq);
router.post("/", handleCreateFaq);
router.patch("/:id", handleUpdateFaq);
router.patch("/:id/active", handleSetFaqActive);
router.put("/order", handleReorderFaqs);

export default router;
