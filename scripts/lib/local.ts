import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";

export const ROOT = resolve(__dirname, "../..");
export const PG_BIN = "/opt/homebrew/opt/postgresql@17/bin";

/** This Mac's own server over its local socket, as the Mac user who owns the tables. Never DATABASE_URL. */
export const LOCAL = { host: "/tmp", port: 5432, user: userInfo().username };
export const LOCAL_ARGS = ["-h", LOCAL.host, "-p", String(LOCAL.port), "-U", LOCAL.user];

// Settings left over from another project must not send these scripts to another server.
for (const name of Object.keys(process.env)) if (name.startsWith("PG")) delete process.env[name];

export const isLonghandDatabase = (name: string) => /^longhand(_[a-z0-9_]{1,50})?$/.test(name);

/** The database and images folder that the app itself uses, from .env.local. */
export function appSettings() {
  const file = resolve(ROOT, ".env.local");
  if (!existsSync(file)) throw new Error("There is no .env.local yet. Run scripts/setup-db.sh first.");
  // Values already in the environment would win over the file, so clear them first.
  delete process.env.DATABASE_URL;
  delete process.env.DATA_DIR;
  process.loadEnvFile(file);
  const { DATABASE_URL, DATA_DIR } = process.env;
  if (!DATABASE_URL || !DATA_DIR) throw new Error("DATABASE_URL or DATA_DIR is missing from .env.local.");
  const database = new URL(DATABASE_URL).pathname.slice(1);
  if (!isLonghandDatabase(database)) throw new Error(`The database in .env.local is not a Longhand database: ${database}`);
  return { database, dataDir: DATA_DIR };
}

export async function confirm(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} [y/N] `).finally(() => prompt.close());
  return answer.trim().toLowerCase() === "y";
}

/** Settles when the program ends. Never rejects, so it can be awaited late. */
function finished(child: ChildProcess) {
  return new Promise<string | null>((done) => {
    child.once("error", (error) => done(error.message));
    child.once("close", (code, signal) => done(code === 0 ? null : `stopped with ${signal ?? `code ${code}`}`));
  });
}

/** Everything a program prints, as a stream. Fails at the end if the program failed. */
export async function* output(command: string, args: string[]): AsyncGenerator<Buffer> {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"] });
  const end = finished(child);
  try {
    yield* child.stdout as AsyncIterable<Buffer>;
    const problem = await end;
    if (problem) throw new Error(`${command} ${problem}.`);
  } finally {
    child.kill();
  }
}

/** Runs a program, feeding it `source` if given. When the program succeeds, `source` was read to its end. */
export async function run(command: string, args: string[], source?: AsyncIterable<Buffer>) {
  const child = spawn(command, args, { stdio: [source ? "pipe" : "ignore", "inherit", "inherit"] });
  const end = finished(child);
  if (source && child.stdin) {
    const { stdin } = child;
    stdin.on("error", () => {}); // a program that stops reading is reported by its exit code below
    try {
      for await (const chunk of source) {
        if (stdin.writable && !stdin.write(chunk)) {
          await Promise.race([new Promise((ready) => stdin.once("drain", ready)), end]);
        }
      }
    } catch (error) {
      child.kill();
      throw error;
    }
    stdin.end();
  }
  const problem = await end;
  if (problem) throw new Error(`${command} ${problem}.`);
}

/** Ends a script with a plain message instead of a stack trace. */
export function main(script: () => Promise<void>) {
  script().catch((error: unknown) => {
    console.error(`\n${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
