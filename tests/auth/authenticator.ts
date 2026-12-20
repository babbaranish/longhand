import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest();
const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const HAS_CREDENTIAL = 0x40;

/** A software passkey, so the real WebAuthn checks run in tests. */
export function softwarePasskey({ origin, verified = true }: { origin: string; verified?: boolean }) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const id = randomBytes(16);
  const uv = verified ? USER_VERIFIED : 0;
  const rpHash = sha256(new URL(origin).hostname);
  const clientData = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const base = { id: id.toString("base64url"), rawId: id.toString("base64url"), type: "public-key", clientExtensionResults: {} };

  return {
    create(challenge: string) {
      const coseKey = Buffer.concat([
        Buffer.from("a5010203262001215820", "hex"),
        Buffer.from(jwk.x!, "base64url"),
        Buffer.from("225820", "hex"),
        Buffer.from(jwk.y!, "base64url"),
      ]);
      const authData = Buffer.concat([
        rpHash,
        Buffer.from([USER_PRESENT | uv | HAS_CREDENTIAL, 0, 0, 0, 0]),
        Buffer.alloc(16),
        Buffer.from([0, id.length]),
        id,
        coseKey,
      ]);
      // CBOR: { fmt: "none", attStmt: {}, authData }
      const attestationObject = Buffer.concat([
        Buffer.from([0xa3, 0x63]), Buffer.from("fmt"), Buffer.from([0x64]), Buffer.from("none"),
        Buffer.from([0x67]), Buffer.from("attStmt"), Buffer.from([0xa0]),
        Buffer.from([0x68]), Buffer.from("authData"), Buffer.from([0x58, authData.length]), authData,
      ]);
      return {
        ...base,
        response: {
          clientDataJSON: clientData("webauthn.create", challenge).toString("base64url"),
          attestationObject: attestationObject.toString("base64url"),
          transports: ["internal"],
        },
      };
    },
    get(challenge: string) {
      const authData = Buffer.concat([rpHash, Buffer.from([USER_PRESENT | uv, 0, 0, 0, 0])]);
      const data = clientData("webauthn.get", challenge);
      return {
        ...base,
        response: {
          clientDataJSON: data.toString("base64url"),
          authenticatorData: authData.toString("base64url"),
          signature: sign("sha256", Buffer.concat([authData, sha256(data)]), privateKey).toString("base64url"),
        },
      };
    },
  };
}

/** Keeps cookies between requests the way one browser would. */
export function browser(handler: (request: Request) => Promise<Response>, origin: string) {
  const cookies = new Map<string, string>();
  return {
    cookies,
    async send(path: string, body?: unknown, extra: Record<string, string> = {}) {
      const response = await handler(
        new Request(`${origin}/api/auth${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            origin,
            cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...extra,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
      for (const line of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
        if (/max-age=0/i.test(line)) cookies.delete(name);
        else cookies.set(name, value);
      }
      const text = await response.text();
      return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
    },
  };
}
