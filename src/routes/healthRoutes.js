import { Router } from "express";
import {
  handleGetBotHealth,
  handleGetFrozenSessions,
  handleGetConnectionHistory,
  handleGetHealthOverview,
  handleGetMediaStorage,
  handleGetErrors,
  handleGetErrorDetail,
  handleResolveErrors,
} from "../controllers/healthController.js";

const router = Router();
router.get("/bot", handleGetBotHealth); // bot connection, for Ringkasan and Kesehatan
router.get("/frozen-sessions", handleGetFrozenSessions); // sessions the sweeper missed
router.get("/connection", handleGetConnectionHistory); // WA connection strip, ?hours=24
router.get("/overview", handleGetHealthOverview); // database, sweeper, closures, timeouts, data checks
router.get("/media", handleGetMediaStorage); // media size, disk space, last deletion
router.get("/errors", handleGetErrors); // error list per code, ?hours=24&level=&source=
router.get("/errors/:code", handleGetErrorDetail); // detail panel of one code
router.patch("/errors/:code/resolve", handleResolveErrors); // Tandai sudah dicek

export default router;
