/**
 * Encryption at rest for private keys (AES-256-GCM).
 *
 * A sealed value is `v<version>:<iv>:<tag>:<ciphertext>`, each part base64.
 * The caller supplies an AAD naming the row the value belongs to (for example
 * `signing_keys:<id>`), so a sealed blob copied onto another row fails to
 * open instead of quietly signing as the wrong merchant.
 *
 * The key (KEK) comes from `SIMPAISA_KEK`. A missing or malformed KEK fails
 * closed: nothing is stored unencrypted, and nothing is sent.
 */

import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { serverEnv } from "@/lib/env";

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

function decodeKek(value: string | undefined, name: string): Buffer {
  if (!value) {
    throw new VaultError(
      `${name} is not set. Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))" and add it to .env.local and Vercel.`,
    );
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new VaultError(`${name} must be 32 bytes, base64-encoded (got ${key.length} bytes).`);
  }
  return key;
}

function currentKek(): { key: Buffer; version: number } {
  return {
    key: decodeKek(serverEnv.simpaisaKek(), "SIMPAISA_KEK"),
    version: serverEnv.simpaisaKekVersion(),
  };
}

function kekForVersion(version: number): Buffer {
  if (version === serverEnv.simpaisaKekVersion()) return currentKek().key;
  return decodeKek(serverEnv.simpaisaKekFor(version), `SIMPAISA_KEK_V${version}`);
}

export function seal(plaintext: string | Buffer, aad: string): string {
  const { key, version } = currentKek();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([
    cipher.update(typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v${version}:${iv.toString("base64")}:${tag.toString("base64")}:${data.toString("base64")}`;
}

export function open(sealed: string, aad: string): Buffer {
  const match = /^v(\d+):([^:]+):([^:]+):([^:]*)$/.exec(sealed);
  if (!match) throw new VaultError("Stored secret is not in the expected format.");
  const [, version, iv, tag, data] = match;
  const decipher = createDecipheriv(
    "aes-256-gcm",
    kekForVersion(Number(version)),
    Buffer.from(iv!, "base64"),
  );
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tag!, "base64"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(data!, "base64")), decipher.final()]);
  } catch {
    throw new VaultError(
      "Stored secret could not be decrypted: wrong SIMPAISA_KEK, or the value was tampered with.",
    );
  }
}
