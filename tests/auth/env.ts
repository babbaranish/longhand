// Imported first by the auth tests. Nothing here connects to a database.
process.env.DATABASE_URL ??= "postgres://nobody@127.0.0.1:1/none";
process.env.APP_ORIGIN = "http://longhand.localhost:3210";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.SETUP_CODE = "correct-horse-battery-staple";
process.env.DATA_DIR = "/tmp/longhand-test";

export const ORIGIN = "http://longhand.localhost:3210";
