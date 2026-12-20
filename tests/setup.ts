import { tmpdir } from "node:os";
import { join } from "node:path";

// Database tests create and delete rows, so they may only ever touch the disposable test database.
const url = process.env.TEST_DATABASE_URL;
if (url) {
  const { hostname, pathname } = new URL(url);
  if (pathname !== "/longhand_test" || !["localhost", "127.0.0.1", "[::1]", ""].includes(hostname)) {
    throw new Error("TEST_DATABASE_URL must point at the local longhand_test database.");
  }
  process.env.DATABASE_URL = url;
  // Made-up values, so code that reads settings works without the real ones.
  process.env.APP_ORIGIN ??= "http://localhost:3210";
  process.env.AUTH_SECRET ??= "only-for-tests-".repeat(3);
  process.env.SETUP_CODE ??= "only-for-tests-setup-code";
  process.env.DATA_DIR ??= join(tmpdir(), "longhand-test");
} else {
  delete process.env.DATABASE_URL;
}
