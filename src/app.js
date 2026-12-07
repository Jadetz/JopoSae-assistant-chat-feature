import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pool from "./db.js";
import faqRoutes from "./routes/faqRoutes.js";
import serviceRoutes from "./routes/serviceRoutes.js";
import consultationRoutes from "./routes/consultationRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import healthRoutes from "./routes/healthRoutes.js";
import statsRoutes from "./routes/statsRoutes.js";
import navRoutes from "./routes/navRoutes.js";
import contentRoutes from "./routes/contentRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import mediaRoutes from "./routes/mediaRoutes.js";
import { sendSuccess } from "./lib/respond.js";
import { allowedOrigins } from "./lib/allowedOrigins.js";
import apiRateLimit from "./middlewares/apiRateLimit.js";
import notFoundHandler from "./middlewares/notFoundHandler.js";
import errorHandler from "./middlewares/errorHandler.js";
import requireAdmin from "./middlewares/requireAdmin.js";
import requireOwner from "./middlewares/requireOwner.js";
const app = express();
// No need to tell visitors which framework to look up weaknesses for
app.disable("x-powered-by");

// How many reverse proxies stand in front of the API (0 on a laptop, 1 behind nginx), so req.ip
// is the visitor and not the proxy. Never true: anyone could then pick their own IP with
// X-Forwarded-For and walk past the login limit. 0 is passed as false, the only value for which
// express-rate-limit warns (ERR_ERL_UNEXPECTED_X_FORWARDED_FOR) when a proxy header shows up.
const trustProxyValue = process.env.TRUST_PROXY_HOPS?.trim() || "0";
if (!/^\d+$/.test(trustProxyValue)) {
  throw new Error(
    "TRUST_PROXY_HOPS must be a whole number, 0 or more (1 behind nginx).",
  );
}
const trustProxyHops = Number(trustProxyValue);
app.set("trust proxy", trustProxyHops === 0 ? false : trustProxyHops);

// middleware
app.use(
  cors({
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: true,
  }),
);
// Before the body is read and the session is looked up, so a flood costs as little as possible
app.use("/api", apiRateLimit);
// inflate: false refuses compressed bodies. The dashboard never sends one, and unpacking them is
// work that anyone could ask for without signing in (GHSA-27r3-jxmh-p828).
app.use(express.json({ inflate: false }));
app.use(cookieParser());
// endpoint call
// Data routes need a signed-in admin: /api/auth/google, /api/auth/logout, /api/health/db, and / stay public.
app.use("/api/faqs", requireAdmin, faqRoutes);
app.use("/api/services", requireAdmin, serviceRoutes);
app.use("/api/consultations", requireAdmin, consultationRoutes);
app.use("/api/stats", requireAdmin, statsRoutes);
app.use("/api/nav", requireAdmin, navRoutes);
app.use("/api/content", requireAdmin, contentRoutes);
app.use("/api/chats", requireAdmin, chatRoutes);
app.use("/api/media", requireAdmin, mediaRoutes);
// Kelola admin is owner-only: requireOwner runs after requireAdmin has found who is asking.
app.use("/api/admins", requireAdmin, requireOwner, adminRoutes);
app.use("/api/auth", authRoutes);
app.get("/", (req, res) => {
  sendSuccess(res, {
    message: "Server ok masseh.",
  });
});

app.get("/api/health/db", async (req, res) => {
  const result = await pool.query("SELECT NOW () AS server_time");
  sendSuccess(res, {
    message: "Koneksi database berhasil.",
    data: result.rows[0],
  });
});
// Below /api/health/db on purpose: Express tries routes in order, so the public db check
// answers first and only the other /api/health paths reach requireAdmin.
app.use("/api/health", requireAdmin, healthRoutes);

// Unknown routes, then every error; both must stay below all routes
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
