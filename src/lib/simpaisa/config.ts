/**
 * Simpaisa environments, merchant profiles and the active context per product.
 *
 * The real-Simpaisa counterpart of `@/lib/settings`, which keeps driving the
 * mock Collection gateway. Nothing in this module touches a key; signing keys
 * and client certificates live in their own tables and modules.
 *
 * All reads and writes use the secret-key client. Callers must already have
 * checked `requireAdmin()`: these rows decide where money is sent and under
 * whose MID.
 */

import "server-only";
import { cache } from "react";

import { normaliseBaseUrl, SettingsError } from "@/lib/settings";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import type {
  ActiveContextRow,
  ActiveContextState,
  EnvironmentKind,
  MerchantProfile,
  RemittanceFlow,
  SignatureVariant,
  SimpaisaEnvironment,
  SimpaisaProduct,
  SimpaisaRegion,
} from "./types";

const ENV_COLUMNS =
  "id, product, region, kind, label, base_url, requires_mtls, is_preset, preset_key, created_at, updated_at";
const MERCHANT_COLUMNS =
  "id, name, environment_id, merchant_id, operator_id, header_mode, header_version, signature_variant, remittance_flow, notes, created_at, updated_at";

/**
 * A product's screens cannot run because something is not set up yet. No
 * request was sent, so nothing can have happened on Simpaisa's side.
 */
export class SimpaisaConfigurationError extends Error {
  constructor(
    readonly product: SimpaisaProduct,
    readonly missing: string[],
  ) {
    super(
      `${product.charAt(0).toUpperCase()}${product.slice(1)} is not configured yet. Missing: ${missing.join(", ")}. An administrator can set this on the ${product} settings page.`,
    );
    this.name = "SimpaisaConfigurationError";
  }
}

/** The request referred to a row that does not exist. */
export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found.`);
    this.name = "NotFoundError";
  }
}

function fail(context: string, error: { message: string; code?: string }): never {
  // 23503: still referenced (e.g. deleting an environment that has merchants).
  if (error.code === "23503") {
    throw new SettingsError(context, "It is still in use. Remove what refers to it first.");
  }
  // 23505: unique violation, the only one users can hit is a duplicate name.
  if (error.code === "23505") {
    throw new SettingsError(context, "That name is already used on this environment.");
  }
  // P0001: raised by the active-context consistency trigger.
  if (error.code === "P0001") {
    throw new SettingsError(context, error.message);
  }
  throw new Error(`${context}: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Environments
// ---------------------------------------------------------------------------

export const listEnvironments = cache(
  async (product?: SimpaisaProduct): Promise<SimpaisaEnvironment[]> => {
    let query = getSupabaseAdminClient()
      .from("simpaisa_environments")
      .select(ENV_COLUMNS)
      .order("product")
      .order("region")
      .order("kind", { ascending: false }) // sandbox before production
      .order("label");
    if (product) query = query.eq("product", product);
    const { data, error } = await query;
    if (error) fail("environments", error);
    return (data ?? []) as SimpaisaEnvironment[];
  },
);

export async function getEnvironment(id: string): Promise<SimpaisaEnvironment> {
  const { data, error } = await getSupabaseAdminClient()
    .from("simpaisa_environments")
    .select(ENV_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) fail("environment", error);
  if (!data) throw new NotFoundError("Environment");
  return data as SimpaisaEnvironment;
}

export interface EnvironmentInput {
  product: SimpaisaProduct;
  region: SimpaisaRegion;
  kind: EnvironmentKind;
  label: string;
  baseUrl: string;
  requiresMtls: boolean;
}

function checkedBaseUrl(kind: EnvironmentKind, value: string): string {
  const url = normaliseBaseUrl(value);
  if (kind === "production" && !url.startsWith("https://")) {
    throw new SettingsError("baseUrl", "A production environment must use https.");
  }
  return url;
}

/** Custom environments only. Presets come from the migration. */
export async function createEnvironment(
  input: EnvironmentInput,
  userId: string,
): Promise<SimpaisaEnvironment> {
  const { data, error } = await getSupabaseAdminClient()
    .from("simpaisa_environments")
    .insert({
      product: input.product,
      region: input.region,
      kind: input.kind,
      label: input.label.trim(),
      base_url: checkedBaseUrl(input.kind, input.baseUrl),
      requires_mtls: input.requiresMtls,
      updated_by: userId,
    })
    .select(ENV_COLUMNS)
    .single();
  if (error) fail("environment", error);
  return data as SimpaisaEnvironment;
}

/**
 * Presets are read-only: their URLs are the documented ones, and an edit would
 * quietly send "production" traffic somewhere else. Add a custom environment
 * instead.
 */
async function assertEditable(id: string): Promise<SimpaisaEnvironment> {
  const env = await getEnvironment(id);
  if (env.is_preset) {
    throw new SettingsError(
      "environment",
      "Preset environments come from the Simpaisa docs and cannot be changed. Add a custom environment instead.",
    );
  }
  return env;
}

export async function updateEnvironment(
  id: string,
  input: Omit<EnvironmentInput, "product">,
  userId: string,
): Promise<SimpaisaEnvironment> {
  await assertEditable(id);
  const { data, error } = await getSupabaseAdminClient()
    .from("simpaisa_environments")
    .update({
      region: input.region,
      kind: input.kind,
      label: input.label.trim(),
      base_url: checkedBaseUrl(input.kind, input.baseUrl),
      requires_mtls: input.requiresMtls,
      updated_by: userId,
    })
    .eq("id", id)
    .select(ENV_COLUMNS)
    .single();
  if (error) fail("environment", error);
  return data as SimpaisaEnvironment;
}

export async function deleteEnvironment(id: string): Promise<void> {
  await assertEditable(id);
  const { error } = await getSupabaseAdminClient()
    .from("simpaisa_environments")
    .delete()
    .eq("id", id);
  if (error) fail("environment", error);
}

// ---------------------------------------------------------------------------
// Merchant profiles
// ---------------------------------------------------------------------------

export const listMerchants = cache(async (): Promise<MerchantProfile[]> => {
  const { data, error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .select(MERCHANT_COLUMNS)
    .order("name");
  if (error) fail("merchants", error);
  return (data ?? []) as MerchantProfile[];
});

export async function getMerchant(id: string): Promise<MerchantProfile> {
  const { data, error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .select(MERCHANT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) fail("merchant", error);
  if (!data) throw new NotFoundError("Merchant profile");
  return data as MerchantProfile;
}

export interface MerchantInput {
  name: string;
  environmentId: string;
  merchantId: string;
  operatorId: string | null;
  headerMode: string;
  headerVersion: string;
  signatureVariant: SignatureVariant;
  remittanceFlow: RemittanceFlow;
  notes: string | null;
}

function merchantRow(input: MerchantInput, userId: string) {
  return {
    name: input.name.trim(),
    environment_id: input.environmentId,
    merchant_id: input.merchantId.trim(),
    operator_id: input.operatorId?.trim() || null,
    header_mode: input.headerMode.trim(),
    header_version: input.headerVersion.trim(),
    signature_variant: input.signatureVariant,
    remittance_flow: input.remittanceFlow,
    notes: input.notes?.trim() || null,
    updated_by: userId,
  };
}

export async function createMerchant(
  input: MerchantInput,
  userId: string,
): Promise<MerchantProfile> {
  await getEnvironment(input.environmentId); // a clear 404 rather than an FK error
  const { data, error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .insert(merchantRow(input, userId))
    .select(MERCHANT_COLUMNS)
    .single();
  if (error) fail("merchant", error);
  return data as MerchantProfile;
}

/**
 * Moving a merchant to another environment clears it from any active context
 * that used it. The database trigger `merchant_profiles_env_change` does this.
 */
export async function updateMerchant(
  id: string,
  input: MerchantInput,
  userId: string,
): Promise<MerchantProfile> {
  await getEnvironment(input.environmentId);
  const { data, error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .update(merchantRow(input, userId))
    .eq("id", id)
    .select(MERCHANT_COLUMNS)
    .maybeSingle();
  if (error) fail("merchant", error);
  if (!data) throw new NotFoundError("Merchant profile");
  return data as MerchantProfile;
}

export async function deleteMerchant(id: string): Promise<void> {
  const { error } = await getSupabaseAdminClient()
    .from("merchant_profiles")
    .delete()
    .eq("id", id);
  if (error) fail("merchant", error);
}

// ---------------------------------------------------------------------------
// Active context
// ---------------------------------------------------------------------------

/**
 * What a product's screens are pointed at right now, gaps included. Never
 * throws for a gap, so the settings page can always render to fix one.
 */
export const getActiveContextState = cache(
  async (product: SimpaisaProduct): Promise<ActiveContextState> => {
    const { data, error } = await getSupabaseAdminClient()
      .from("simpaisa_active_context")
      .select("product, environment_id, merchant_profile_id, updated_at")
      .eq("product", product)
      .maybeSingle();
    if (error) {
      // The table may not exist yet on an install that has not run 0011.
      console.warn("[simpaisa] could not read the active context:", error.message);
      return { product, environment: null, merchant: null };
    }

    const row = data as ActiveContextRow | null;
    const [environment, merchant] = await Promise.all([
      row?.environment_id ? getEnvironment(row.environment_id).catch(() => null) : null,
      row?.merchant_profile_id
        ? getMerchant(row.merchant_profile_id).catch(() => null)
        : null,
    ]);
    return { product, environment, merchant };
  },
);

/** For a call that is about to be made: both halves must be set. */
export async function getActiveContext(product: SimpaisaProduct): Promise<{
  environment: SimpaisaEnvironment;
  merchant: MerchantProfile;
}> {
  const state = await getActiveContextState(product);
  const missing: string[] = [];
  if (!state.environment) missing.push("environment");
  if (!state.merchant) missing.push("merchant profile");
  if (missing.length) throw new SimpaisaConfigurationError(product, missing);
  return { environment: state.environment!, merchant: state.merchant! };
}

/**
 * Switching the environment drops a merchant that is not on it, rather than
 * refusing. The usual intent is "go to production", and the merchant is picked
 * next.
 */
export async function setActiveContext(
  product: SimpaisaProduct,
  environmentId: string | null,
  merchantProfileId: string | null,
  userId: string,
): Promise<ActiveContextState> {
  let merchantId = merchantProfileId;
  if (environmentId) {
    const env = await getEnvironment(environmentId);
    if (env.product !== product) {
      throw new SettingsError("environment", `That is not a ${product} environment.`);
    }
    if (merchantId) {
      const merchant = await getMerchant(merchantId);
      if (merchant.environment_id !== environmentId) merchantId = null;
    }
  } else {
    merchantId = null;
  }

  const { error } = await getSupabaseAdminClient()
    .from("simpaisa_active_context")
    .upsert(
      {
        product,
        environment_id: environmentId,
        merchant_profile_id: merchantId,
        updated_by: userId,
      },
      { onConflict: "product" },
    );
  if (error) fail("active context", error);

  // Read again rather than through the request-memoised getter, which would
  // still return the old values.
  const [environment, merchant] = await Promise.all([
    environmentId ? getEnvironment(environmentId) : null,
    merchantId ? getMerchant(merchantId) : null,
  ]);
  return { product, environment, merchant };
}
