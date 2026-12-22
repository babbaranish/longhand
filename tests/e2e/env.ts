import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Several runs can go at once, each with its own app, database and account: E2E_SLOT=0 (the default) to 9.
 * The app is on port 3211 plus the slot, and the database on 55433 plus the slot.
 */
const SLOT = /^\d$/.test(process.env.E2E_SLOT ?? "") ? Number(process.env.E2E_SLOT) : 0;
export const PORT = 3211 + SLOT;
export const DATABASE_PORT = 55433 + SLOT;

/** The name matters: cookies set for plain localhost would reach every other local server. */
export const ORIGIN = `http://longhand.localhost:${PORT}`;
export const SETUP_CODE = "browser-tests-setup-code";
/**
 * A container of its own, so that these tests and `pnpm test:db` can run at the same time:
 * LONGHAND_TEST_PORT=55433 docker compose -p longhand-e2e -f tests/db/compose.yml up -d --wait
 */
export const DATABASE_URL = `postgresql://longhand_app:test@127.0.0.1:${DATABASE_PORT}/longhand_test`;
/** Images the app stores, and the test account's passkey, so that a second run can sign in again. */
export const WORK_DIR = join(tmpdir(), SLOT ? `longhand-e2e-${SLOT}` : "longhand-e2e");
/** Stands in for the backup folder on the writer's computer. */
export const BACKUP_DIR = join(WORK_DIR, "backups");
mkdirSync(BACKUP_DIR, { recursive: true });
process.env.E2E_BACKUP_DIR = BACKUP_DIR;
export const RESULTS_DIR = SLOT ? `test-results/${SLOT}` : "test-results";
export const SCREENS_DIR = `${RESULTS_DIR}/screens`;

/** Every setting is made up here. Values in the environment win over any env file Next.js finds. */
export const serverEnv = {
  DATABASE_URL,
  APP_ORIGIN: ORIGIN,
  AUTH_SECRET: "only-for-browser-tests-".repeat(2),
  SETUP_CODE,
  DATA_DIR: join(WORK_DIR, "data"),
  BACKUP_DIR,
  NEXT_TELEMETRY_DISABLED: "1",
};
