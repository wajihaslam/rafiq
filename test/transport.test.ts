import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseCertificate } from "@/lib/simpaisa/certs";
import { send, UnreachableError } from "@/lib/simpaisa/transport";

function hasOpenssl() {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** A self-signed cert + key, as rsa-mutual-ssl.md tells merchants to make. */
function selfSigned(dir: string, name: string) {
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "2",
    "-subj", `/CN=${name}`,
    "-keyout", join(dir, `${name}.key`), "-out", join(dir, `${name}.crt`),
  ], { stdio: "ignore" });
  return {
    cert: readFileSync(join(dir, `${name}.crt`), "utf8"),
    key: readFileSync(join(dir, `${name}.key`), "utf8"),
  };
}

describe.skipIf(!hasOpenssl())("transport over mutual TLS", () => {
  const dir = mkdtempSync(join(tmpdir(), "rafiq-mtls-"));
  let server: https.Server;
  let url = "";
  let seen: { peer: string | null; body: string; headers: Record<string, unknown> } | null = null;
  const client = hasOpenssl() ? selfSigned(dir, "merchant") : { cert: "", key: "" };

  beforeAll(async () => {
    const serverCert = selfSigned(dir, "localhost");
    server = https.createServer(
      { ...serverCert, requestCert: true, rejectUnauthorized: false, minVersion: "TLSv1.2" },
      (req, res) => {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const peer = (req.socket as import("node:tls").TLSSocket).getPeerCertificate();
          seen = { peer: peer?.fingerprint256 ?? null, body, headers: req.headers };
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ response: { status: "0000", message: "Success" } }));
        });
      },
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // The test server's certificate is self-signed; production keeps full verification.
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  });

  afterAll(() => {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    server?.close();
  });

  it("presents the merchant's client certificate and sends the exact body", async () => {
    const body = `{"request":{"a":"1"},"signature":"c2ln"}`;
    const result = await send(
      {
        method: "POST",
        url: `${url}/remittance/123/getFxRate`,
        headers: { "Content-Type": "application/json", mode: "remittance", region: "PK", version: "3.0" },
        bodyText: body,
      },
      {
        label: "remittance.fx",
        product: "remittance",
        merchantProfileId: "00000000-0000-0000-0000-000000000000",
        cert: { id: "c1", fingerprint: "fp", certPem: client.cert, keyPem: client.key },
        userId: null,
      },
    );
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ response: { status: "0000", message: "Success" } });
    expect(seen!.body).toBe(body);
    expect(seen!.headers.mode).toBe("remittance");
    expect(seen!.peer).toBe(new X509Certificate(client.cert).fingerprint256);
  });

  it("sends no certificate when none is configured", async () => {
    await send(
      { method: "GET", url: `${url}/remittance/123/balance-data`, headers: {}, bodyText: null },
      { label: "remittance.balance", product: "remittance", merchantProfileId: "x", cert: null, userId: null },
    );
    expect(seen!.peer ?? null).toBeFalsy();
  });

  it("reports an unreachable host as UnreachableError", async () => {
    await expect(
      send(
        { method: "GET", url: "https://127.0.0.1:1/x", headers: {}, bodyText: null },
        { label: "remittance.balance", product: "remittance", merchantProfileId: "x", cert: null, userId: null },
      ),
    ).rejects.toBeInstanceOf(UnreachableError);
  });

  it("accepts a matching certificate and key, and rejects a mismatched key", () => {
    const parsed = parseCertificate(client.cert, client.key);
    expect(parsed.subject).toContain("CN=merchant");
    const other = selfSigned(dir, "other");
    expect(() => parseCertificate(client.cert, other.key)).toThrow(/does not belong/);
  });
});
