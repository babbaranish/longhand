import { tmpdir } from "node:os";
import { join } from "node:path";

/** The name matters: cookies set for plain localhost would reach every other local server. */
export const ORIGIN = "http://longhand.localhost:3211";
export const SETUP_CODE = "browser-tests-setup-code";
/**
 * A container of its own, so that these tests and `pnpm test:db` can run at the same time:
 * LONGHAND_TEST_PORT=55433 docker compose -p longhand-e2e -f tests/db/compose.yml up -d --wait
 */
export const DATABASE_URL = "postgresql://longhand_app:test@127.0.0.1:55433/longhand_test";
/** Images the app stores, and the test account's passkey, so that a second run can sign in again. */
export const WORK_DIR = join(tmpdir(), "longhand-e2e");
export const SCREENS_DIR = "test-results/screens";

/** Every setting is made up here. Values in the environment win over any env file Next.js finds. */
export const serverEnv = {
  DATABASE_URL,
  APP_ORIGIN: ORIGIN,
  AUTH_SECRET: "only-for-browser-tests-".repeat(2),
  SETUP_CODE,
  DATA_DIR: join(WORK_DIR, "data"),
  NEXT_TELEMETRY_DISABLED: "1",
};
