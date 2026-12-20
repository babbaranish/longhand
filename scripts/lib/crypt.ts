import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Transform } from "node:stream";

// File layout: magic (8), version (1), salt (32), then chunks of up to CHUNK bytes, each followed by its tag.
// Every file gets its own key from the master key and a random salt, so chunk nonces can simply count up.
// The nonce also says whether a chunk is the last one: a cut, reordered or extended file fails to decrypt.
const MAGIC = Buffer.from("LONGHAND");
const VERSION = 1;
const SALT = 32;
export const HEADER = MAGIC.length + 1 + SALT;
export const CHUNK = 64 * 1024;
export const TAG = 16;

const fileKey = (master: Buffer, salt: Buffer) =>
  Buffer.from(hkdfSync("sha256", master, salt, "longhand backup v1", 32));

function nonce(index: number, last: boolean) {
  const out = Buffer.alloc(12);
  out.writeUInt32BE(index, 7); // throws past 2^32 chunks (256 TB) instead of repeating a nonce
  out[11] = last ? 1 : 0;
  return out;
}

/** Cuts a stream into pieces of `size()` bytes. The last piece may be shorter, or empty for an empty stream. */
function inPieces(size: () => number, handle: (piece: Buffer, last: boolean, out: Transform) => void) {
  let held = Buffer.alloc(0);
  return new Transform({
    transform(data: Buffer, _encoding, done) {
      try {
        held = Buffer.concat([held, data]);
        // Strictly more: a full piece may still turn out to be the last one.
        while (held.length > size()) {
          const piece = held.subarray(0, size());
          held = held.subarray(piece.length);
          handle(piece, false, this);
        }
        done();
      } catch (error) {
        done(error as Error);
      }
    },
    flush(done) {
      try {
        handle(held, true, this);
        done();
      } catch (error) {
        done(error as Error);
      }
    },
  });
}

export function encryptStream(master: Buffer): Transform {
  const salt = randomBytes(SALT);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), salt]);
  const key = fileKey(master, salt);
  let index = 0;
  const stream = inPieces(
    () => CHUNK,
    (piece, last, out) => {
      const cipher = createCipheriv("aes-256-gcm", key, nonce(index++, last), { authTagLength: TAG });
      cipher.setAAD(header);
      out.push(Buffer.concat([cipher.update(piece), cipher.final(), cipher.getAuthTag()]));
    },
  );
  stream.push(header);
  return stream;
}

/** Emits each chunk once it is proven genuine. Only the end of the stream proves that the file is complete. */
export function decryptStream(master: Buffer): Transform {
  let header: Buffer | undefined;
  let key: Buffer;
  let index = 0;

  return inPieces(
    () => (header ? CHUNK + TAG : HEADER),
    (piece, last, out) => {
      if (!header) {
        if (!piece.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This is not a Longhand backup.");
        if (last) throw new Error("The backup is cut short.");
        if (piece[MAGIC.length] !== VERSION) throw new Error("This backup was made by a different version of Longhand.");
        header = piece;
        key = fileKey(master, piece.subarray(-SALT));
        return;
      }
      if (piece.length < TAG) throw new Error("The backup is cut short.");
      const decipher = createDecipheriv("aes-256-gcm", key, nonce(index++, last), { authTagLength: TAG });
      decipher.setAAD(header);
      decipher.setAuthTag(piece.subarray(-TAG));
      const plain = decipher.update(piece.subarray(0, -TAG));
      try {
        decipher.final();
      } catch {
        throw new Error("The backup cannot be opened: the key is wrong, or the file is damaged or incomplete.");
      }
      out.push(plain);
    },
  );
}

/** Wraps a stream of unknown length so that several can follow each other in one file. */
export async function* frame(source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  const size = (n: number) => {
    const out = Buffer.alloc(4);
    out.writeUInt32BE(n);
    return out;
  };
  for await (const piece of source) {
    if (piece.length === 0) continue; // zero marks the end of a section
    yield size(piece.length);
    yield piece;
  }
  yield size(0);
}

/** Reads framed sections back, in order. Each section must be read to its end before the next. */
export function sectionReader(source: AsyncIterable<Buffer>) {
  const input = source[Symbol.asyncIterator]();
  let held = Buffer.alloc(0);

  async function take(size: number) {
    while (held.length < size) {
      const next = await input.next();
      if (next.done) throw new Error("The backup ends too early.");
      held = Buffer.concat([held, next.value]);
    }
    const out = held.subarray(0, size);
    held = held.subarray(size);
    return out;
  }

  return {
    async *section(): AsyncGenerator<Buffer> {
      for (;;) {
        const size = (await take(4)).readUInt32BE();
        if (size === 0) return;
        yield await take(size);
      }
    },
    async end() {
      if (held.length > 0 || !(await input.next()).done) throw new Error("The backup holds unexpected extra data.");
    },
  };
}
