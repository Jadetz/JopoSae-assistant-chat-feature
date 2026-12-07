import { spawn } from "node:child_process";
import { join } from "node:path";
import { connectionConfig } from "../src/db.js";

// Runs the PostgreSQL command-line tools (pg_dump, pg_restore, psql) on the database from .env.

const STDERR_MAX_LENGTH = 2000;

// The password travels in the environment, never as an argument: arguments show up in the process
// list, where every user of the server can read them.
const toolEnvironment = {
  ...process.env,
  PGHOST: connectionConfig.host,
  PGPORT: String(connectionConfig.port),
  PGUSER: connectionConfig.user,
  PGPASSWORD: connectionConfig.password,
  PGDATABASE: connectionConfig.database,
  PGCLIENTENCODING: "UTF8",
};

const toolPath = (tool) => {
  const binDir = process.env.PG_BIN_DIR?.trim();
  return binDir ? join(binDir, tool) : tool;
};

// Resolves when the tool ends with code 0, rejects with the end of its error output otherwise.
// No shell, so a file name is only ever a file name. showOutput: print what the tool says (psql).
const runPostgresTool = (tool, args, { showOutput = false } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(toolPath(tool), args, {
      env: toolEnvironment,
      stdio: ["ignore", showOutput ? "inherit" : "ignore", "pipe"],
    });
    let errorOutput = "";
    child.stderr.on("data", (chunk) => {
      errorOutput = `${errorOutput}${chunk}`.slice(-STDERR_MAX_LENGTH);
    });
    child.on("error", (error) =>
      reject(
        error.code === "ENOENT"
          ? new Error(
              `${tool} was not found. Install the PostgreSQL client tools, or set PG_BIN_DIR.`,
            )
          : error,
      ),
    );
    child.on("close", (exitCode) =>
      exitCode === 0
        ? resolve()
        : reject(
            new Error(
              `${tool} ended with code ${exitCode}: ${errorOutput.trim()}`,
            ),
          ),
    );
  });

export { runPostgresTool };
