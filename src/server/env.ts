import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().startsWith("postgres"),
  /** The one address the app is opened at. Passkeys are bound to its hostname. */
  APP_ORIGIN: z.url().default("http://longhand.localhost:3210"),
  AUTH_SECRET: z.string().min(32),
  /** One-time code that allows creating the first and only account. */
  SETUP_CODE: z.string().min(20),
  /** Absolute folder for covers and images. Never inside the project or public/. */
  DATA_DIR: z.string().startsWith("/"),
});

let cached: z.infer<typeof schema> | undefined;

/** Read lazily so that `next build` works without secrets. */
export function env() {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Names only: values are secrets.
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`Missing or invalid settings in .env.local: ${names}`);
  }
  cached = parsed.data;
  return cached;
}
