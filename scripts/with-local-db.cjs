require("dotenv/config");
const { spawnSync } = require("node:child_process");

const [database, command, ...args] = process.argv.slice(2);
if (!["hireflow_demo", "hireflow_test"].includes(database) || !command || process.env.NODE_ENV === "production") {
  throw new Error("Usage: node scripts/with-local-db.cjs hireflow_demo|hireflow_test <command> [...args]");
}
const url = new URL(process.env.DATABASE_URL || "");
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Only local PostgreSQL is supported");
url.pathname = "/" + database;
const options = { ...process.env, DATABASE_URL: url.toString(), HIREFLOW_DEMO_SEED: "1",
  NODE_ENV: database === "hireflow_test" ? "test" : "development", SYNC_ENABLED: "false", CALENDAR_SYNC_ENABLED: "false" };
const result = spawnSync(command, args, { stdio: "inherit", env: options });
process.exitCode = result.status ?? 1;
