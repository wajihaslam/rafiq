/**
 * Row shapes and enums for the Simpaisa console. Holds no secrets, so it is
 * safe to import from Client Components. The server-only data access lives in
 * `./config`.
 */

export const PRODUCTS = ["remittance", "collection", "disbursement"] as const;
export type SimpaisaProduct = (typeof PRODUCTS)[number];

export const REGIONS = ["PK", "BD", "EG"] as const;
export type SimpaisaRegion = (typeof REGIONS)[number];

export const ENVIRONMENT_KINDS = ["sandbox", "production"] as const;
export type EnvironmentKind = (typeof ENVIRONMENT_KINDS)[number];

/** docs/simpaisa/README.md, discrepancy 1. */
export const SIGNATURE_VARIANTS = ["java", "prehashed"] as const;
export type SignatureVariant = (typeof SIGNATURE_VARIANTS)[number];

export const REMITTANCE_FLOWS = ["single", "double"] as const;
export type RemittanceFlow = (typeof REMITTANCE_FLOWS)[number];

export interface SimpaisaEnvironment {
  id: string;
  product: SimpaisaProduct;
  region: SimpaisaRegion;
  kind: EnvironmentKind;
  label: string;
  base_url: string;
  requires_mtls: boolean;
  is_preset: boolean;
  preset_key: string | null;
  created_at: string;
  updated_at: string;
}

export interface MerchantProfile {
  id: string;
  name: string;
  environment_id: string;
  merchant_id: string;
  operator_id: string | null;
  header_mode: string;
  header_version: string;
  signature_variant: SignatureVariant;
  remittance_flow: RemittanceFlow;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActiveContextRow {
  product: SimpaisaProduct;
  environment_id: string | null;
  merchant_profile_id: string | null;
  updated_at: string;
}

/** What a product's screens run against. Either half may be unset. */
export interface ActiveContextState {
  product: SimpaisaProduct;
  environment: SimpaisaEnvironment | null;
  merchant: MerchantProfile | null;
}

export const REGION_LABELS: Record<SimpaisaRegion, string> = {
  PK: "Pakistan",
  BD: "Bangladesh",
  EG: "Egypt",
};
