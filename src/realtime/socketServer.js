import { Server } from "socket.io";
import { parseCookie } from "cookie";
import logger from "../lib/logger.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { allowedOrigins } from "../lib/allowedOrigins.js";
import { SESSION_COOKIE_NAME, hashSessionToken } from "../lib/sessionToken.js";
import {
  findActiveSessionByTokenHash,
  findLiveSessionIds,
} from "../repositories/adminSessionRepository.js";
import {
  ADMINS_ROOM,
  adminRoom,
  isLiveDown,
  sessionRoom,
  setSocketServer,
} from "./socketRegistry.js";

// Live chat push to the dashboard (MD/brief-tahap-5.md section 5, kontrak section 6).
// One way only: the server sends, and nothing a client sends is ever read.

const log = logger.child({ component: "socket" });

// The client sends nothing, so anything bigger than this is not our dashboard
const MAX_CLIENT_PAYLOAD_BYTES = 10 * 1024;
const SESSION_RECHECK_MS = 60 * 1000;

// A refused handshake reaches the browser as connect_error with err.data.code,
// the same code a 401 carries, so the dashboard runs one "sesi habis" flow for both.
const refuse = (next, message, code) => {
  const error = new Error(message);
  error.data = { code };
  next(error);
};

// WebSocket only, so every handshake carries the browser's Origin header. A page on another
// site could otherwise open a socket that rides on the admin's cookie (brief, attack map 8).
const allowRequest = (req, callback) => {
  const origin = req.headers.origin;
  const allowed = typeof origin === "string" && allowedOrigins.includes(origin);
  if (!allowed) {
    log.warn("Socket handshake refused: origin not allowed");
  }
  callback(null, allowed);
};

// Same check as requireAdmin: a live session of an admin that is not revoked
const authenticate = async (socket, next) => {
  try {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? "");
    const token = cookies[SESSION_COOKIE_NAME];
    const session =
      typeof token === "string" && token !== ""
        ? await findActiveSessionByTokenHash(hashSessionToken(token))
        : null;
    if (!session) {
      log.warn(
        { code: ERROR_CODES.AUTH_SESSION_REQUIRED },
        "Socket handshake refused",
      );
      return refuse(
        next,
        "Session required",
        ERROR_CODES.AUTH_SESSION_REQUIRED,
      );
    }
    socket.data.adminId = session.id;
    socket.data.sessionId = session.session_id;
    return next();
  } catch (error) {
    log.error({ err: error, code: ERROR_CODES.API_500 }, "Socket login failed");
    return refuse(next, "Server error", ERROR_CODES.API_500);
  }
};

// Catches what the instant disconnects cannot see: a session that expired, and a revoke or
// session delete done straight in SQL. One query for every connected socket.
const recheckSessions = async (io) => {
  const sockets = [...io.of("/").sockets.values()];
  if (sockets.length === 0) {
    return;
  }
  const sessionIds = [
    ...new Set(sockets.map((socket) => socket.data.sessionId)),
  ];
  const liveIds = new Set(await findLiveSessionIds(sessionIds));
  for (const socket of sockets) {
    if (!liveIds.has(socket.data.sessionId)) {
      socket.disconnect(true);
    }
  }
};

const startSocketServer = (httpServer) => {
  const io = new Server(httpServer, {
    transports: ["websocket"],
    cors: { origin: allowedOrigins, credentials: true },
    allowRequest,
    maxHttpBufferSize: MAX_CLIENT_PAYLOAD_BYTES,
  });
  io.use(authenticate);
  io.on("connection", (socket) => {
    socket.join([
      ADMINS_ROOM,
      adminRoom(socket.data.adminId),
      sessionRoom(socket.data.sessionId),
    ]);
    // This dashboard came after the announcement
    if (isLiveDown()) {
      socket.emit("live:down", {});
    }
    log.debug({ admin_id: socket.data.adminId }, "Dashboard socket connected");
  });

  const timer = setInterval(() => {
    recheckSessions(io).catch((error) => {
      log.error(
        { err: error, code: ERROR_CODES.API_500 },
        "Socket session recheck failed",
      );
    });
  }, SESSION_RECHECK_MS);
  // The recheck alone must not keep the process alive
  timer.unref();

  setSocketServer(io);
  return io;
};

export { startSocketServer };
