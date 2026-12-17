/**
 * RSA-SHA256 request signing, per docs/simpaisa/platform/signature-samples.md.
 *
 * The rule that matters most: the bytes that are signed are the bytes that are
 * sent. The `request` object is serialised once, signed, and spliced into the
 * body as-is, so no later re-serialisation can reorder a key or change a space
 * and break the signature.
 *
 * Variants (docs/simpaisa/README.md, discrepancy 1):
 *  - `java`      RSASSA-PKCS1-v1_5 with SHA-256 over the UTF-8 bytes. Matches
 *                the Java and C# samples. The default.
 *  - `prehashed` SHA-256 the bytes first, then sign that digest with
 *                RSA-SHA256 again. Matches the PHP, Node and Python samples.
 * Output is base64 either way.
 */

import "server-only";
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

import type { SignatureVariant } from "./types";

export function serializeRequest(request: Record<string, unknown>): string {
  return JSON.stringify(request);
}

function signedBytes(data: string, variant: SignatureVariant): Buffer {
  const bytes = Buffer.from(data, "utf8");
  return variant === "java" ? bytes : createHash("sha256").update(bytes).digest();
}

export function signData(data: string, key: KeyObject, variant: SignatureVariant): string {
  return sign("sha256", signedBytes(data, variant), key).toString("base64");
}

export function verifyData(
  data: string,
  signature: string,
  publicKey: KeyObject,
  variant: SignatureVariant,
): boolean {
  const raw = signature.startsWith("0x")
    ? Buffer.from(signature.slice(2), "hex")
    : Buffer.from(signature, "base64");
  try {
    return verify("sha256", signedBytes(data, variant), publicKey, raw);
  } catch {
    return false;
  }
}

/** `{"request":<the signed bytes>,"signature":"<base64>"}`. */
export function signedBody(requestJson: string, signature: string): string {
  return `{"request":${requestJson},"signature":${JSON.stringify(signature)}}`;
}

/**
 * The raw text of the top-level `"response"` object, exactly as received, so a
 * response signature can be checked against the bytes Simpaisa signed rather
 * than against our re-serialisation of them. Null when there is no such key.
 */
export function extractRawSection(raw: string, key: string): string | null {
  const needle = `"${key}"`;
  let depth = 0;
  let inString = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      if (depth === 1 && raw.startsWith(needle, i)) {
        let j = i + needle.length;
        while (/\s/.test(raw[j] ?? "")) j++;
        if (raw[j] !== ":") {
          inString = true;
          continue;
        }
        j++;
        while (/\s/.test(raw[j] ?? "")) j++;
        if (raw[j] !== "{") return null;
        return sliceObject(raw, j);
      }
      inString = true;
    } else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
  }
  return null;
}

function sliceObject(raw: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

export type ResponseSignatureCheck = "verified" | "mismatch" | "absent" | "no-key";

/**
 * Best effort and never enforced: the docs do not say which bytes the response
 * signature covers (discrepancy 14). Tries the raw `response` text first, then
 * its compact re-serialisation.
 */
export function checkResponseSignature(
  rawText: string,
  parsed: unknown,
  simpaisaPublicKeyPem: string | null,
  variant: SignatureVariant,
): ResponseSignatureCheck {
  const signature =
    parsed && typeof parsed === "object" && "signature" in parsed
      ? (parsed as { signature?: unknown }).signature
      : undefined;
  if (typeof signature !== "string" || signature === "") return "absent";
  if (!simpaisaPublicKeyPem) return "no-key";

  const key = createPublicKey(simpaisaPublicKeyPem);
  const candidates = [
    extractRawSection(rawText, "response"),
    parsed && typeof parsed === "object" && "response" in parsed
      ? JSON.stringify((parsed as { response: unknown }).response)
      : null,
  ].filter((c): c is string => Boolean(c));

  return candidates.some((c) => verifyData(c, signature, key, variant)) ? "verified" : "mismatch";
}
