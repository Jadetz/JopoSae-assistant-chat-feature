import { Router } from "express";
import {
  handleGetAdmins,
  handleInviteAdmin,
  handleRevokeAdmin,
  handleCancelInvitation,
} from "../controllers/adminController.js";

const router = Router();

router.get("/", handleGetAdmins);
router.post("/", handleInviteAdmin);
router.post("/:id/revoke", handleRevokeAdmin);
router.delete("/:id", handleCancelInvitation);

export default router;
