import { Inflate } from "fflate";
import { type Turn, UnreadableFile } from "./blocks";

/** Far more than a long novel needs (a 200,000-word book is about 10 MB), and little enough to hold in memory. */
export const MAX_UNPACKED = 120 * 1024 * 1024;
const STEP = 32 * 1024;

const damaged = () => new UnreadableFile("This Word file is damaged and can't be read. Open it in Word, save a new copy, and choose that one.");

/**
 * Opens one file of a zip at a time and never unpacks the rest, such as pictures. What comes out is counted while it
 * comes out: the sizes written in the zip can lie.
 */
export function openZip(bytes: Uint8Array, turn: Turn) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = new Map<string, { method: number; size: number; at: number }>();
  let left = MAX_UNPACKED;

  try {
    let end = bytes.length - 22;
    while (view.getUint32(end, true) !== 0x06054b50) end--;
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
      const [name, extra, comment] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true));
      entries.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), {
        method: view.getUint16(at + 10, true),
        size: view.getUint32(at + 20, true),
        at: view.getUint32(at + 42, true),
      });
      at += 46 + name + extra + comment;
    }
  } catch {
    throw damaged();
  }

  /** Null when the zip has no such file. */
  return async function read(name: string): Promise<string | null> {
    const entry = entries.get(name);
    if (!entry) return null;
    const chunks: Uint8Array[] = [];
    const take = (chunk: Uint8Array) => {
      left -= chunk.length;
      if (left < 0) throw new UnreadableFile("This Word file unpacks to far more than a book holds, so it was not opened.");
      chunks.push(chunk);
    };
    try {
      const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
      const packed = bytes.subarray(start, start + entry.size);
      if (packed.length < entry.size) throw damaged();
      if (entry.method === 0) take(packed);
      else if (entry.method === 8) {
        const inflate = new Inflate(take);
        for (let at = 0; at < packed.length; at += STEP) {
          inflate.push(packed.subarray(at, at + STEP), at + STEP >= packed.length);
          await turn();
        }
      } else throw damaged();
    } catch (error) {
      if (error instanceof UnreadableFile || (error as Error).name === "AbortError") throw error;
      throw damaged();
    }
    const decoder = new TextDecoder();
    return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") + decoder.decode();
  };
}
