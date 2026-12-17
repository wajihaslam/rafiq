/**
 * The one way a request reaches Simpaisa.
 *
 *  - Node's https client, so the merchant's client certificate can be
 *    presented (mutual SSL, docs/simpaisa/platform/rsa-mutual-ssl.md).
 *    TLS 1.2 or later.
 *  - A hard timeout. A call that times out is *indeterminate*, not failed:
 *    the request may have been processed. Nothing here retries, ever.
 *  - Every call is written to the API log with secrets redacted and personal
 *    identifiers masked (see `@/lib/api-logs`).
 */

import "server-only";
import http from "node:http";
import https from "node:https";

import { logApiCall, type ApiLogInput } from "@/lib/api-logs";
import { serverEnv } from "@/lib/env";
import type { LoadedClientCertificate } from "./certs";
import type { SimpaisaProduct } from "./types";

const TIMEOUT_MS = 25_000;

export interface PreparedRequest {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  /** Exactly what goes on the wire; null for a GET. */
  bodyText: string | null;
}

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  rawText: string;
  json: unknown;
  durationMs: number;
}

/** No usable answer came back. The outcome is unknown. */
export class UnreachableError extends Error {
  constructor(
    message: string,
    readonly durationMs: number,
  ) {
    super(message);
    this.name = "UnreachableError";
  }
}

/** Agents are reused per certificate, so TLS sessions are too. */
const agents = new Map<string, https.Agent>();

function agentFor(cert: LoadedClientCertificate | null): https.Agent {
  const id = cert ? `${cert.id}:${cert.fingerprint}` : "none";
  let agent = agents.get(id);
  if (!agent) {
    agent = new https.Agent({
      keepAlive: true,
      minVersion: "TLSv1.2",
      ...(cert ? { cert: cert.certPem, key: cert.keyPem } : {}),
    });
    agents.set(id, agent);
  }
  return agent;
}

function rawRequest(
  prepared: PreparedRequest,
  cert: LoadedClientCertificate | null,
): Promise<Omit<RawResponse, "json" | "durationMs">> {
  const url = new URL(prepared.url);
  const isHttps = url.protocol === "https:";
  const lib = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: prepared.method,
        headers: {
          ...prepared.headers,
          ...(prepared.bodyText !== null
            ? { "Content-Length": String(Buffer.byteLength(prepared.bodyText, "utf8")) }
            : {}),
        },
        ...(isHttps ? { agent: agentFor(cert) } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(", ") : v;
          }
          resolve({
            status: res.statusCode ?? 0,
            headers,
            rawText: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`No answer within ${TIMEOUT_MS / 1000}s`)));
    req.on("error", reject);
    if (prepared.bodyText !== null) req.write(prepared.bodyText);
    req.end();
  });
}

/**
 * Sends one request and logs it. Throws `UnreachableError` when nothing usable
 * came back; any HTTP answer, even a 500, is returned for the caller to read.
 */
export async function send(
  prepared: PreparedRequest,
  context: {
    label: string;
    product: SimpaisaProduct;
    merchantProfileId: string;
    cert: LoadedClientCertificate | null;
    userId: string | null;
  },
): Promise<RawResponse> {
  if (serverEnv.simpaisaEgressProxyUrl()) {
    // Better to refuse than to go out from an IP Simpaisa has not whitelisted.
    throw new Error(
      "SIMPAISA_EGRESS_PROXY_URL is set, but sending through a proxy is not built yet. Unset it, or ask for the proxy support to be added.",
    );
  }

  const startedAt = Date.now();
  const requestBody = prepared.bodyText === null ? null : safeParse(prepared.bodyText);
  const log = (fields: Partial<ApiLogInput>) =>
    logApiCall({
      direction: "outbound",
      label: context.label,
      method: prepared.method,
      url: prepared.url,
      requestHeaders: prepared.headers,
      requestBody,
      durationMs: Date.now() - startedAt,
      userId: context.userId,
      product: context.product,
      merchantProfileId: context.merchantProfileId,
      ...fields,
    });

  let raw: Omit<RawResponse, "json" | "durationMs">;
  try {
    raw = await rawRequest(prepared, context.cert);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await log({ error: message, outcome: "indeterminate" });
    throw new UnreachableError(message, Date.now() - startedAt);
  }

  const json = safeParse(raw.rawText);
  const durationMs = Date.now() - startedAt;
  const code = statusCodeOf(json);
  await log({
    statusCode: raw.status,
    responseHeaders: raw.headers,
    responseBody: json ?? raw.rawText,
    gatewayCode: code,
    durationMs,
  });
  return { ...raw, json, durationMs };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `status` at the top level, or under `response` / `data`, whichever exists. */
export function statusCodeOf(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  for (const candidate of [o.status, (o.response as Record<string, unknown>)?.status, (o.data as Record<string, unknown>)?.status]) {
    if (typeof candidate === "string" && candidate) return candidate;
    if (typeof candidate === "number") return String(candidate).padStart(4, "0");
  }
  return null;
}
