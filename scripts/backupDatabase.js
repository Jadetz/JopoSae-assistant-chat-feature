// First, because db.js reads .env while it loads
import "dotenv/config";
import { backUpOrReport, runScript } from "./runScript.js";

// npm run db:backup
await runScript(backUpOrReport);
