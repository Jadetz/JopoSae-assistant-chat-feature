import "dotenv/config";
import { createServer } from "node:http";
import app from "./app.js";
import logger from "./lib/logger.js";
import { startSocketServer } from "./realtime/socketServer.js";
import { startLiveChatListener } from "./realtime/liveChatListener.js";

const log = logger.child({ component: "http" });
const PORT = process.env.PORT || 3000;

// Express and socket.io share one HTTP server, so the dashboard reaches both on one origin
const httpServer = createServer(app);
startSocketServer(httpServer);
startLiveChatListener();

httpServer.listen(PORT, () => {
  console.log("Welcome back Mas jadetz");
  log.info({ port: PORT }, "API server listening");
});
