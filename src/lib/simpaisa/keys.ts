/**
 * RSA signing keys per merchant profile, and Simpaisa's public key for checking
 * response signatures.
 *
 * Simpaisa asks for RSA 2048-bit keys, stored as PKCS#8
 * (docs/simpaisa/platform/signature-samples.md). The public key is what you
 * send to Simpaisa. The private key is sealed with the vault before it
 * reaches the database, and is only ever unsealed inside a request that signs
 * with it. No function here returns it to a caller outside the server.
 */

import "server-only";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  type KeyObject,
} from "node:crypto";

import { open, seal } from "@/lib/crypto/vault";
import { SettingsError } from "@/lib/settings";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { NotFoundError } from "./config";

export interface SigningKeyInfo {
  id: string;
  merchant_profile_id: string;
  label: string;
  public_key_pem: string;
  fingerprint_sha256: string;
  bits: number;
  source: "generated" | "imported";
  is_active: boolean;
  created_at: string;
}

const COLUMNS =
  "id, merchant_profile_id, label, public_key_pem, fingerprint_sha256, bits, source, is_active, created_at";

const aad = (id: string) => `signing_keys:${id}`;

/** SHA-256 of the DER public key, as colon-separated hex. */
export function fingerprint(publicKey: KeyObject): string {
  const der = publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256")
    .update(der)
    .digest("hex")
    .match(/.{2}/g)!
    .join(":");
}

interface ParsedKey {
  privatePem: string;
  publicPem: string;
  bits: number;
  fingerprint: string;
}

/** Accepts PKCS#1 (`BEGIN RSA PRIVATE KEY`) or PKCS#8; stores PKCS#8. */
export function parsePrivateKey(pem: string): ParsedKey {
  let key: KeyObject;
  try {
    key = createPrivateKey({ key: pem.trim(), format: "pem" });
  } catch {
    throw new SettingsError(
      "privateKey",
      "That is not an unencrypted PEM private key. Remove any passphrase first (openssl pkey -in key.pem -out plain.pem).",
    );
  }
  if (key.asymmetricKeyType !== "rsa") {
    throw new SettingsError("privateKey", "Simpaisa needs an RSA key.");
  }
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (bits < 2048) {
    throw new SettingsError("privateKey", `The key is ${bits} bits; Simpaisa needs at least 2048.`);
  }
  const publicKey = createPublicKey(key);
  return {
    privatePem: key.export({ type: "pkcs8", format: "pem" }).toString(),
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    bits,
    fingerprint: fingerprint(publicKey),
  };
}

export function generateRsaKey(): ParsedKey {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return parsePrivateKey(privateKey.export({ type: "pkcs8", format: "pem" }).toString());
}

export async function listSigningKeys(merchantProfileId: string): Promise<SigningKeyInfo[]> {
  const { data, error } = await getSupabaseAdminClient()
    .from("signing_keys")
    .select(COLUMNS)
    .eq("merchant_profile_id", merchantProfileId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not read signing keys: ${error.message}`);
  return (data ?? []) as SigningKeyInfo[];
}

export async function getSigningKey(id: string): Promise<SigningKeyInfo> {
  const { data, error } = await getSupabaseAdminClient()
    .from("signing_keys")
    .select(COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the signing key: ${error.message}`);
  if (!data) throw new NotFoundError("Signing key");
  return data as SigningKeyInfo;
}

/**
 * Stores a key. The first key of a merchant becomes active by itself; later
 * ones are activated explicitly, after Simpaisa has the new public key.
 */
export async function storeSigningKey(
  merchantProfileId: string,
  parsed: ParsedKey,
  label: string,
  source: "generated" | "imported",
  userId: string,
): Promise<SigningKeyInfo> {
  const id = randomUUID();
  // Seal before any write, so a missing KEK stores nothing at all.
  const sealed = seal(parsed.privatePem, aad(id));
  const admin = getSupabaseAdminClient();

  const existing = await listSigningKeys(merchantProfileId);
  const { data, error } = await admin
    .from("signing_keys")
    .insert({
      id,
      merchant_profile_id: merchantProfileId,
      label: label.trim() || (source === "generated" ? "Generated key" : "Imported key"),
      public_key_pem: parsed.publicPem,
      fingerprint_sha256: parsed.fingerprint,
      bits: parsed.bits,
      source,
      is_active: !existing.some((k) => k.is_active),
      created_by: userId,
    })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(`Could not save the signing key: ${error.message}`);

  const secret = await admin.from("signing_key_secrets").insert({ key_id: id, sealed });
  if (secret.error) {
    await admin.from("signing_keys").delete().eq("id", id);
    throw new Error(`Could not save the private key: ${secret.error.message}`);
  }
  return data as SigningKeyInfo;
}

export async function activateSigningKey(id: string): Promise<SigningKeyInfo> {
  const key = await getSigningKey(id);
  const admin = getSupabaseAdminClient();
  // Two steps because of the one-active-per-merchant index.
  const off = await admin
    .from("signing_keys")
    .update({ is_active: false })
    .eq("merchant_profile_id", key.merchant_profile_id)
    .eq("is_active", true);
  if (off.error) throw new Error(`Could not switch keys: ${off.error.message}`);
  const on = await admin.from("signing_keys").update({ is_active: true }).eq("id", id);
  if (on.error) throw new Error(`Could not switch keys: ${on.error.message}`);
  return { ...key, is_active: true };
}

export async function deleteSigningKey(id: string): Promise<void> {
  await getSigningKey(id);
  const { error } = await getSupabaseAdminClient().from("signing_keys").delete().eq("id", id);
  if (error) throw new Error(`Could not delete the signing key: ${error.message}`);
}

/** The key requests are signed with, unsealed for this request only. */
export async function loadActiveSigningKey(
  merchantProfileId: string,
): Promise<{ info: SigningKeyInfo; privateKey: KeyObject } | null> {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from("signing_keys")
    .select(COLUMNS)
    .eq("merchant_profile_id", merchantProfileId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(`Could not read the signing key: ${error.message}`);
  if (!data) return null;
  const info = data as SigningKeyInfo;

  const secret = await admin
    .from("signing_key_secrets")
    .select("sealed")
    .eq("key_id", info.id)
    .maybeSingle();
  if (secret.error || !secret.data) {
    throw new Error("The active signing key has no private half stored. Generate or import it again.");
  }
  const pem = open((secret.data as { sealed: string }).sealed, aad(info.id));
  return { info, privateKey: createPrivateKey(pem.toString("utf8")) };
}

/** Saves Simpaisa's public key (or clears it with null). */
export async function setSimpaisaPublicKey(
  merchantProfileId: string,
  pem: string | null,
): Promise<string | null> {
  let normalised: string | null = null;
  if (pem && pem.trim()) {
    try {
      const key = createPublicKey(pem.trim());
      normalised = key.export({ type: "spki", format: "pem" }).toString();
    } catch {
      throw new SettingsError("simpaisaPublicKey", "That is not a PEM public key.");
    }
  }
  const { error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .update({ simpaisa_public_key_pem: normalised })
    .eq("id", merchantProfileId);
  if (error) throw new Error(`Could not save Simpaisa's public key: ${error.message}`);
  return normalised;
}

export async function getSimpaisaPublicKey(merchantProfileId: string): Promise<string | null> {
  const { data, error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .select("simpaisa_public_key_pem")
    .eq("id", merchantProfileId)
    .maybeSingle();
  if (error) return null; // column missing before migration 0012
  return (data as { simpaisa_public_key_pem: string | null } | null)?.simpaisa_public_key_pem ?? null;
}
