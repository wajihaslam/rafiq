import { execFileSync } from "node:child_process";
import {
  createHash,
  createPublicKey,
  createSign,
  generateKeyPairSync,
  verify,
} from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  checkResponseSignature,
  extractRawSection,
  serializeRequest,
  signData,
  signedBody,
  verifyData,
} from "@/lib/simpaisa/signer";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const request = { fromCurrency: "USD", toCurrency: "PKR", quantity: "100.0", note: "Zoë ✓" };
const data = serializeRequest(request);

function hasOpenssl() {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("signer: java variant (default)", () => {
  const sig = signData(data, privateKey, "java");

  it("is base64 RSASSA-PKCS1-v1_5 / SHA-256 over the UTF-8 bytes", () => {
    expect(sig).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(verify("sha256", Buffer.from(data, "utf8"), publicKey, Buffer.from(sig, "base64"))).toBe(true);
  });

  it("matches Java's SHA256withRSA (same as createSign over the data)", () => {
    expect(sig).toBe(createSign("RSA-SHA256").update(data, "utf8").sign(privateKey, "base64"));
  });

  it("is deterministic, so a preview and a send carry the same signature", () => {
    expect(signData(data, privateKey, "java")).toBe(sig);
  });

  it.skipIf(!hasOpenssl())("matches `openssl dgst -sha256 -sign`", () => {
    const dir = mkdtempSync(join(tmpdir(), "rafiq-sig-"));
    writeFileSync(join(dir, "key.pem"), privateKey.export({ type: "pkcs8", format: "pem" }));
    writeFileSync(join(dir, "data.json"), data, "utf8");
    const out = execFileSync("openssl", ["dgst", "-sha256", "-sign", join(dir, "key.pem"), join(dir, "data.json")]);
    expect(out.toString("base64")).toBe(sig);
  });
});

describe("signer: prehashed variant", () => {
  it("matches the Node sample in signature-samples.md", () => {
    const hash = createHash("sha256").update(data).digest();
    const sample = createSign("RSA-SHA256").update(hash).sign(privateKey, "base64");
    expect(signData(data, privateKey, "prehashed")).toBe(sample);
  });

  it("differs from the java variant", () => {
    expect(signData(data, privateKey, "prehashed")).not.toBe(signData(data, privateKey, "java"));
  });
});

describe("signedBody", () => {
  it("carries the signed bytes verbatim", () => {
    const sig = signData(data, privateKey, "java");
    const body = signedBody(data, sig);
    expect(body).toBe(`{"request":${data},"signature":"${sig}"}`);
    expect(JSON.parse(body).request).toEqual(request);
    expect(extractRawSection(body, "request")).toBe(data);
  });
});

describe("response signatures", () => {
  const pub = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
  const responseText = `{ "response" : {"status":"0000","message":"Success","reference":"r-1"}, "signature":"SIG" }`;
  const section = extractRawSection(responseText, "response")!;

  it("extracts the raw response object", () => {
    expect(section).toBe(`{"status":"0000","message":"Success","reference":"r-1"}`);
    expect(extractRawSection(`{"responseCode":1}`, "response")).toBeNull();
    expect(extractRawSection(`{"a":"\\"response\\":{x}","response":{"k":"}"}}`, "response")).toBe(`{"k":"}"}`);
  });

  it("verifies a signature over the raw bytes", () => {
    const sig = signData(section, privateKey, "java");
    const raw = responseText.replace("SIG", sig);
    expect(checkResponseSignature(raw, JSON.parse(raw), pub, "java")).toBe("verified");
    expect(verifyData(section, sig, publicKey, "java")).toBe(true);
  });

  it("reports mismatch, absent and no-key", () => {
    const raw = responseText.replace("SIG", "AAAA");
    expect(checkResponseSignature(raw, JSON.parse(raw), pub, "java")).toBe("mismatch");
    expect(checkResponseSignature(`{"response":{}}`, { response: {} }, pub, "java")).toBe("absent");
    expect(checkResponseSignature(raw, JSON.parse(raw), null, "java")).toBe("no-key");
  });
});
