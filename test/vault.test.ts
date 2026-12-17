import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import { open, seal, VaultError } from "@/lib/crypto/vault";

const KEK = randomBytes(32).toString("base64");

describe("vault", () => {
  beforeEach(() => {
    process.env.SIMPAISA_KEK = KEK;
    delete process.env.SIMPAISA_KEK_VERSION;
  });

  it("round-trips", () => {
    const sealed = seal("-----BEGIN PRIVATE KEY-----\nabc", "signing_keys:1");
    expect(sealed).toMatch(/^v1:/);
    expect(open(sealed, "signing_keys:1").toString()).toBe("-----BEGIN PRIVATE KEY-----\nabc");
  });

  it("never produces the same ciphertext twice", () => {
    expect(seal("x", "a")).not.toBe(seal("x", "a"));
  });

  it("refuses a blob moved onto another row", () => {
    const sealed = seal("secret", "signing_keys:1");
    expect(() => open(sealed, "signing_keys:2")).toThrow(VaultError);
  });

  it("refuses a tampered blob", () => {
    const [v, iv, tag, data] = seal("secret", "a").split(":");
    const flipped = Buffer.from(data!, "base64");
    flipped[0]! ^= 1;
    expect(() => open([v, iv, tag, flipped.toString("base64")].join(":"), "a")).toThrow(VaultError);
  });

  it("refuses the wrong key", () => {
    const sealed = seal("secret", "a");
    process.env.SIMPAISA_KEK = randomBytes(32).toString("base64");
    expect(() => open(sealed, "a")).toThrow(VaultError);
  });

  it("fails closed without a key, or with a short one", () => {
    delete process.env.SIMPAISA_KEK;
    expect(() => seal("x", "a")).toThrow(/SIMPAISA_KEK is not set/);
    process.env.SIMPAISA_KEK = randomBytes(16).toString("base64");
    expect(() => seal("x", "a")).toThrow(/32 bytes/);
  });

  it("still opens blobs sealed under an earlier key after rotation", () => {
    const old = seal("secret", "a");
    process.env.SIMPAISA_KEK_V1 = KEK;
    process.env.SIMPAISA_KEK = randomBytes(32).toString("base64");
    process.env.SIMPAISA_KEK_VERSION = "2";
    expect(open(old, "a").toString()).toBe("secret");
    expect(seal("new", "a")).toMatch(/^v2:/);
    delete process.env.SIMPAISA_KEK_V1;
  });
});
