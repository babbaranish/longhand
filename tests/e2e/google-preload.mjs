// Loaded into the app's server by the Google Drive tests only, because there is no real Google in them:
//   FAKE_GOOGLE_PORT=3399 NODE_OPTIONS=--import=$PWD/tests/e2e/google-preload.mjs npx playwright test tests/e2e/16-library-import.spec.ts
// The app still checks every address itself. Only what it then asks Google for goes to the test instead.
const HOSTS = new Set(["script.google.com", "script.googleusercontent.com", "www.googleapis.com"]);
const port = process.env.FAKE_GOOGLE_PORT;
const real = globalThis.fetch;

if (port) {
  globalThis.fetch = (input, init = {}) => {
    const { href, host } = new URL(input instanceof Request ? input.url : input);
    if (!HOSTS.has(host)) return real(input, init);
    return real(`http://127.0.0.1:${port}/`, { ...init, headers: { ...init.headers, "x-real-url": href } });
  };
}
