import { randomBytes } from "node:crypto";
import { Readable, type Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import { CHUNK, HEADER, TAG, decryptStream, encryptStream, frame, sectionReader } from "../scripts/lib/crypt";

const key = randomBytes(32);

async function run(input: Buffer, transform: Transform, piece = 50_000) {
  const pieces: Buffer[] = [];
  for (let i = 0; i < input.length; i += piece) pieces.push(input.subarray(i, i + piece));
  const out: Buffer[] = [];
  await pipeline(Readable.from(pieces), transform, async (source: AsyncIterable<Buffer>) => {
    for await (const chunk of source) out.push(chunk);
  });
  return Buffer.concat(out);
}
const encrypt = (plain: Buffer) => run(plain, encryptStream(key));
const decrypt = (file: Buffer, withKey = key) => run(file, decryptStream(withKey));

describe("backup encryption", () => {
  it.each([
    ["0 bytes", 0],
    ["1 byte", 1],
    ["one byte under a chunk", CHUNK - 1],
    ["exactly one chunk", CHUNK],
    ["exactly two chunks", CHUNK * 2],
    ["20 MB", 20 * 1024 * 1024],
  ])("round trips %s", async (_name, size) => {
    const plain = randomBytes(size);
    const file = await encrypt(plain);
    expect((await decrypt(file)).equals(plain)).toBe(true);
  });

  it("reads a file that arrives in tiny pieces", async () => {
    const plain = randomBytes(300);
    expect((await run(await encrypt(plain), decryptStream(key), 1)).equals(plain)).toBe(true);
  });

  it("never produces the same file twice", async () => {
    const plain = Buffer.from("same text");
    expect((await encrypt(plain)).equals(await encrypt(plain))).toBe(false);
  });

  describe("refuses", () => {
    const sealed = CHUNK + TAG;
    const make = () => encrypt(randomBytes(CHUNK * 2 + 100));

    it.each([
      ["the version", 8],
      ["the salt", 9],
      ["the first chunk", HEADER + 5],
      ["a tag", HEADER + CHUNK + 1],
      ["the last chunk", HEADER + sealed * 2 + 5],
    ])("a flipped bit in %s", async (_name, offset) => {
      const file = await make();
      file[offset] ^= 1;
      await expect(decrypt(file)).rejects.toThrow();
    });

    it("a file cut at a chunk boundary", async () => {
      const file = await make();
      await expect(decrypt(file.subarray(0, HEADER + sealed * 2))).rejects.toThrow();
      await expect(decrypt(file.subarray(0, HEADER + sealed))).rejects.toThrow();
      await expect(decrypt(file.subarray(0, HEADER))).rejects.toThrow();
    });

    it("a file cut inside a chunk, inside the header, or empty", async () => {
      const file = await make();
      await expect(decrypt(file.subarray(0, file.length - 1))).rejects.toThrow();
      await expect(decrypt(file.subarray(0, 10))).rejects.toThrow();
      await expect(decrypt(Buffer.alloc(0))).rejects.toThrow();
    });

    it("swapped chunks", async () => {
      const file = await make();
      const [a, b] = [HEADER, HEADER + sealed];
      const swapped = Buffer.concat([
        file.subarray(0, a), file.subarray(b, b + sealed), file.subarray(a, b), file.subarray(b + sealed),
      ]);
      await expect(decrypt(swapped)).rejects.toThrow();
    });

    it("a chunk from another backup made with the same key", async () => {
      const [file, other] = [await make(), await make()];
      other.copy(file, HEADER, HEADER, HEADER + sealed);
      await expect(decrypt(file)).rejects.toThrow();
    });

    it("extra bytes at the end", async () => {
      await expect(decrypt(Buffer.concat([await make(), Buffer.from("x")]))).rejects.toThrow();
    });

    it("the wrong key", async () => {
      await expect(decrypt(await make(), randomBytes(32))).rejects.toThrow("wrong");
    });
  });
});

describe("backup sections", () => {
  const collect = async (source: AsyncIterable<Buffer>) => {
    const out: Buffer[] = [];
    for await (const chunk of source) out.push(chunk);
    return Buffer.concat(out).toString();
  };
  async function* framed(...sections: string[][]) {
    for (const section of sections) yield* frame(Readable.from(section.map((s) => Buffer.from(s))));
  }

  it("keeps sections apart, including empty pieces and an empty section", async () => {
    const reader = sectionReader(framed(["data", "", "base"], [], ["images"]));
    expect(await collect(reader.section())).toBe("database");
    expect(await collect(reader.section())).toBe("");
    expect(await collect(reader.section())).toBe("images");
    await reader.end();
  });

  it("refuses a missing section and leftover data", async () => {
    const short = sectionReader(framed(["a"]));
    await collect(short.section());
    await expect(collect(short.section())).rejects.toThrow();
    const long = sectionReader(framed(["a"], ["b"]));
    await collect(long.section());
    await expect(long.end()).rejects.toThrow();
  });
});
