import { Router } from "express";
import {
  handleGetFaqs,
  handleGetUnansweredQuestions,
  handleGetFaq,
  handleCreateFaq,
  handleUpdateFaq,
  handleSetFaqActive,
  handleReorderFaqs,
} from "../controllers/faqController.js";

const router = Router();

router.get("/", handleGetFaqs);
// Before /:id, which would read "unanswered" as an id
router.get("/unanswered", handleGetUnansweredQuestions);
router.get("/:id", handleGetFaq);
router.post("/", handleCreateFaq);
router.patch("/:id", handleUpdateFaq);
router.patch("/:id/active", handleSetFaqActive);
router.put("/order", handleReorderFaqs);

export default router;
