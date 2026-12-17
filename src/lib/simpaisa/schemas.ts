/**
 * Request bodies for the console's configuration routes. The database checks
 * the same rules again; these exist to give a readable 422 instead of a
 * constraint name.
 */

import { z } from "zod";

import {
  ENVIRONMENT_KINDS,
  PRODUCTS,
  REGIONS,
  REMITTANCE_FLOWS,
  SIGNATURE_VARIANTS,
} from "./types";

const blankToNull = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null));

export const environmentSchema = z.object({
  product: z.enum(PRODUCTS).default("remittance"),
  region: z.enum(REGIONS),
  kind: z.enum(ENVIRONMENT_KINDS),
  label: z.string().trim().min(1, "Give the environment a label.").max(80),
  baseUrl: z.string().trim().min(1, "Base URL is required."),
  requiresMtls: z.boolean().default(false),
});

export const environmentUpdateSchema = environmentSchema.omit({ product: true });

export const merchantSchema = z.object({
  name: z.string().trim().min(1, "Give the merchant a name.").max(80),
  environmentId: z.string().uuid("Pick an environment."),
  merchantId: z
    .string()
    .trim()
    .regex(/^\d{1,10}$/, "Merchant ID is up to 10 digits, as provisioned by Simpaisa."),
  operatorId: blankToNull.refine(
    (v) => v === null || /^\d{1,10}$/.test(v),
    "Operator ID is up to 10 digits.",
  ),
  headerMode: z
    .string()
    .trim()
    .regex(/^[a-z][a-z_-]{0,31}$/, "The mode header is a lowercase word, e.g. remittance.")
    .default("remittance"),
  headerVersion: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+){0,3}$/, "The version header looks like 3.0.")
    .default("3.0"),
  signatureVariant: z.enum(SIGNATURE_VARIANTS).default("java"),
  remittanceFlow: z.enum(REMITTANCE_FLOWS).default("single"),
  notes: blankToNull.refine((v) => v === null || v.length <= 500, "Notes are at most 500 characters."),
});

export const activeContextSchema = z.object({
  product: z.enum(PRODUCTS).default("remittance"),
  environmentId: z.string().uuid().nullable(),
  merchantProfileId: z.string().uuid().nullable(),
});
