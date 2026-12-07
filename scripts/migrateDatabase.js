// First, because db.js reads .env while it loads
import "dotenv/config";
import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import pool from "../src/db.js";
import { runPostgresTool } from "./postgresTools.js";
import { backUpOrReport, log, runScript } from "./runScript.js";

// npm run db:migrate -- migrations/008_go_live.sql
// Checks first, then a backup, then the migration. Without a good backup nothing is changed.

const MIGRATIONS_DIR = resolve(import.meta.dirname, "..", "migrations");
// 005a_message_types.sql -> 005a, the value the file itself writes to schema_migrations
const MIGRATION_PATTERN = /^(\d{3}[a-z]?)_\w+\.sql$/;

const versionOf = (name) => name.match(MIGRATION_PATTERN)?.[1];

const findAppliedVersions = async () => {
  const result = await pool.query("SELECT version FROM schema_migrations;");
  return new Set(result.rows.map((row) => row.version));
};

await runScript(async () => {
  const name = basename(process.argv[2] ?? "");
  const files = (await readdir(MIGRATIONS_DIR)).filter(versionOf).sort();
  if (!files.includes(name)) {
    throw new Error(
      "Name one file from the migrations folder: npm run db:migrate -- migrations/<file>.sql",
    );
  }
  const version = versionOf(name);
  const applied = await findAppliedVersions();
  if (applied.has(version)) {
    throw new Error(`Migration ${version} has already been applied`);
  }
  const skipped = files
    .slice(0, files.indexOf(name))
    .filter((file) => !applied.has(versionOf(file)));
  if (skipped.length > 0) {
    throw new Error(`Apply the earlier migration first: ${skipped[0]}`);
  }

  await backUpOrReport();
  await runPostgresTool(
    "psql",
    [
      "--no-psqlrc",
      "--set=ON_ERROR_STOP=1",
      `--file=${join(MIGRATIONS_DIR, name)}`,
    ],
    { showOutput: true },
  );
  if (!(await findAppliedVersions()).has(version)) {
    throw new Error(`${name} ran, but did not record version ${version}`);
  }
  log.info({ version }, "Migration applied");
});
