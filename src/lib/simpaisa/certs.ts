/**
 * Mutual-SSL client certificates per merchant profile
 * (docs/simpaisa/platform/rsa-mutual-ssl.md).
 *
 * Uploads are PEM: the certificate (optionally followed by its chain) and its
 * private key. A PKCS#12 / .p12 bundle converts with two openssl commands,
 * shown on the upload form. The private key is sealed by the vault; the
 * certificate itself is public and stored as-is.
 *
 * Checks on upload: the key matches the certificate, RSA of at least 2048
 * bits, and the validity window. The SHA-2 signature requirement is not checked
 * here, because Node does not expose a certificate's signature algorithm.
 */

import "server-only";
import { createHash, createPrivateKey, randomUUID, X509Certificate } from "node:crypto";

import { open, seal } from "@/lib/crypto/vault";
import { SettingsError } from "@/lib/settings";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { NotFoundError } from "./config";

export interface ClientCertificateInfo {
  id: string;
  merchant_profile_id: string;
  label: string;
  format: "pem" | "pfx";
  subject: string | null;
  issuer: string | null;
  serial: string | null;
  not_before: string | null;
  not_after: string | null;
  fingerprint_sha256: string;
  is_active: boolean;
  created_at: string;
}

const COLUMNS =
  "id, merchant_profile_id, label, format, subject, issuer, serial, not_before, not_after, fingerprint_sha256, is_active, created_at";

const aad = (id: string) => `client_certificates:${id}`;

export function parseCertificate(certPem: string, keyPem: string) {
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(certPem.trim());
  } catch {
    throw new SettingsError("certificate", "That is not a PEM certificate (BEGIN CERTIFICATE).");
  }
  let key;
  try {
    key = createPrivateKey({ key: keyPem.trim(), format: "pem" });
  } catch {
    throw new SettingsError(
      "privateKey",
      "That is not an unencrypted PEM private key. Remove any passphrase first.",
    );
  }
  if (!cert.checkPrivateKey(key)) {
    throw new SettingsError("privateKey", "This private key does not belong to that certificate.");
  }
  const bits = cert.publicKey.asymmetricKeyDetails?.modulusLength ?? 0;
  if (cert.publicKey.asymmetricKeyType !== "rsa" || bits < 2048) {
    throw new SettingsError("certificate", "Simpaisa needs an RSA certificate of at least 2048 bits.");
  }
  const notAfter = new Date(cert.validTo);
  if (notAfter.getTime() < Date.now()) {
    throw new SettingsError("certificate", `This certificate expired on ${notAfter.toISOString()}.`);
  }
  return {
    certPem: certPem.trim(),
    keyPem: key.export({ type: "pkcs8", format: "pem" }).toString(),
    subject: cert.subject.replace(/\n/g, ", "),
    issuer: cert.issuer.replace(/\n/g, ", "),
    serial: cert.serialNumber,
    notBefore: new Date(cert.validFrom).toISOString(),
    notAfter: notAfter.toISOString(),
    fingerprint: createHash("sha256").update(cert.raw).digest("hex").match(/.{2}/g)!.join(":"),
  };
}

export async function listClientCertificates(
  merchantProfileId: string,
): Promise<ClientCertificateInfo[]> {
  const { data, error } = await getSupabaseAdminClient()
    .from("client_certificates")
    .select(COLUMNS)
    .eq("merchant_profile_id", merchantProfileId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not read client certificates: ${error.message}`);
  return (data ?? []) as ClientCertificateInfo[];
}

async function getClientCertificate(id: string): Promise<ClientCertificateInfo> {
  const { data, error } = await getSupabaseAdminClient()
    .from("client_certificates")
    .select(COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the certificate: ${error.message}`);
  if (!data) throw new NotFoundError("Client certificate");
  return data as ClientCertificateInfo;
}

export async function storeClientCertificate(
  merchantProfileId: string,
  input: { certPem: string; keyPem: string; label: string },
  userId: string,
): Promise<ClientCertificateInfo> {
  const parsed = parseCertificate(input.certPem, input.keyPem);
  const id = randomUUID();
  const sealedKey = seal(parsed.keyPem, aad(id));
  const admin = getSupabaseAdminClient();
  const existing = await listClientCertificates(merchantProfileId);

  const { data, error } = await admin
    .from("client_certificates")
    .insert({
      id,
      merchant_profile_id: merchantProfileId,
      label: input.label.trim() || "Client certificate",
      format: "pem",
      cert_pem: parsed.certPem,
      subject: parsed.subject,
      issuer: parsed.issuer,
      serial: parsed.serial,
      not_before: parsed.notBefore,
      not_after: parsed.notAfter,
      fingerprint_sha256: parsed.fingerprint,
      is_active: !existing.some((c) => c.is_active),
      created_by: userId,
    })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(`Could not save the certificate: ${error.message}`);

  const secret = await admin
    .from("client_certificate_secrets")
    .insert({ cert_id: id, sealed_key: sealedKey });
  if (secret.error) {
    await admin.from("client_certificates").delete().eq("id", id);
    throw new Error(`Could not save the certificate key: ${secret.error.message}`);
  }
  return data as ClientCertificateInfo;
}

export async function activateClientCertificate(id: string): Promise<void> {
  const cert = await getClientCertificate(id);
  const admin = getSupabaseAdminClient();
  const off = await admin
    .from("client_certificates")
    .update({ is_active: false })
    .eq("merchant_profile_id", cert.merchant_profile_id)
    .eq("is_active", true);
  if (off.error) throw new Error(`Could not switch certificates: ${off.error.message}`);
  const on = await admin.from("client_certificates").update({ is_active: true }).eq("id", id);
  if (on.error) throw new Error(`Could not switch certificates: ${on.error.message}`);
}

export async function deleteClientCertificate(id: string): Promise<void> {
  await getClientCertificate(id);
  const { error } = await getSupabaseAdminClient().from("client_certificates").delete().eq("id", id);
  if (error) throw new Error(`Could not delete the certificate: ${error.message}`);
}

export interface LoadedClientCertificate {
  id: string;
  fingerprint: string;
  certPem: string;
  keyPem: string;
}

/** The certificate presented on every call, unsealed for this request only. */
export async function loadActiveClientCertificate(
  merchantProfileId: string,
): Promise<LoadedClientCertificate | null> {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from("client_certificates")
    .select("id, fingerprint_sha256, cert_pem")
    .eq("merchant_profile_id", merchantProfileId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(`Could not read the client certificate: ${error.message}`);
  if (!data) return null;
  const row = data as { id: string; fingerprint_sha256: string; cert_pem: string };

  const secret = await admin
    .from("client_certificate_secrets")
    .select("sealed_key")
    .eq("cert_id", row.id)
    .maybeSingle();
  if (secret.error || !secret.data) {
    throw new Error("The active client certificate has no key stored. Upload it again.");
  }
  return {
    id: row.id,
    fingerprint: row.fingerprint_sha256,
    certPem: row.cert_pem,
    keyPem: open((secret.data as { sealed_key: string }).sealed_key, aad(row.id)).toString("utf8"),
  };
}
