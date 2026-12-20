import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { decryptStream, sectionReader } from "./crypt";

/** Decrypts a whole backup without keeping anything. Returns a checksum of its content, throws if any part is bad. */
export async function verifyBackup(file: string, key: Buffer): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), decryptStream(key), async (plain: AsyncIterable<Buffer>) => {
    const reader = sectionReader(
      (async function* () {
        for await (const chunk of plain) {
          hash.update(chunk);
          yield chunk;
        }
      })(),
    );
    for (const section of [reader.section(), reader.section()]) {
      let bytes = 0;
      for await (const chunk of section) bytes += chunk.length;
      if (bytes === 0) throw new Error("Part of the backup is empty.");
    }
    await reader.end();
  });
  return hash.digest("hex");
}
