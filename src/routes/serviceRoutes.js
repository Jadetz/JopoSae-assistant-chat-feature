import { Router } from "express";
import {
  handleGetServices,
  handleGetService,
  handleCreateService,
  handleUpdateService,
  handleSetServiceActive,
  handleReorderServices,
} from "../controllers/serviceController.js";

const router = Router();
router.get("/", handleGetServices);
router.get("/:id", handleGetService);
router.post("/", handleCreateService);
router.patch("/:id", handleUpdateService);
router.patch("/:id/active", handleSetServiceActive);
router.put("/order", handleReorderServices);

export default router;
