import PG from "pg";
import logger from "./lib/logger.js";
import ERROR_CODES from "./lib/errorCodes.js";
import { reportError } from "./services/errorReporter.js";

const { Pool } = PG;
const log = logger.child({ component: "db" });

// Shared with the live chat listener, which needs its own connection outside the pool
const connectionConfig = {
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 5432,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME,
};

const pool = new Pool(connectionConfig);

// errorReporter imports a repository that imports this file: a circular import.
// It is safe because reportError is only called here when the pool reports an error,
// long after every module has finished loading, never while db.js itself loads.
pool.on("error", (error) => {
  reportError(
    log,
    { err: error, code: ERROR_CODES.DB_POOL_ERROR },
    "Unexpected PostgreSQL pool error",
  );
});
// Run work(client) on one connection between BEGIN and COMMIT.
// If work throws, everything it wrote is rolled back and the error goes to the caller.
const withTransaction = async (work) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

// Same as withTransaction, but the content triggers record adminId as the one making the change.
// set_config with a parameter, never SET LOCAL built from a template literal. The third argument
// true ends the setting with this transaction, so the next user of this pooled connection is clean.
const withAdminTransaction = (adminId, work) =>
  withTransaction(async (client) => {
    await client.query("SELECT set_config('app.admin_id', $1, true)", [
      String(adminId),
    ]);
    return work(client);
  });

export default pool;
export { connectionConfig, withTransaction, withAdminTransaction };
