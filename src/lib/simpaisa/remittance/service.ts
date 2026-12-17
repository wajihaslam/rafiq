/**
 * Runs one Remittance operation against the active environment as the active
 * merchant: validate → build → sign → (preview | send) → read the outcome.
 *
 * Preview (`dryRun`) builds and signs exactly what would be sent and stops.
 * RSA PKCS#1 v1.5 signatures are deterministic, so a preview and a send of the
 * same input carry the same signature.
 *
 * Money rules:
 *  - A remittance row is written before remit-initiate is sent, so a timeout
 *    still leaves a record to inquire about.
 *  - A reference already submitted and still pending is refused: the answer
 *    to "did it go through?" is Inquiry, not a second send.
 *  - Nothing retries.
 */

import "server-only";

import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { SettingsError } from "@/lib/settings";
import { loadActiveClientCertificate } from "../certs";
import { getActiveContext, SimpaisaConfigurationError } from "../config";
import { getSimpaisaPublicKey, loadActiveSigningKey } from "../keys";
import {
  checkResponseSignature,
  serializeRequest,
  signData,
  signedBody,
  type ResponseSignatureCheck,
} from "../signer";
import { send, statusCodeOf, UnreachableError, type PreparedRequest } from "../transport";
import type { MerchantProfile, SimpaisaEnvironment } from "../types";
import { OPERATIONS, validateInput, type OperationDef, type OperationId } from "./operations";
import { codeMessage, readInitiateCode, readState, type FinalState } from "./states";

export class InputError extends SettingsError {
  constructor(readonly errors: Record<string, string>) {
    super(Object.keys(errors)[0] ?? "input", Object.values(errors)[0] ?? "Invalid input.");
    this.name = "InputError";
  }
}

export interface RunResult {
  operation: OperationId;
  environment: { label: string; kind: string; region: string; baseUrl: string };
  merchant: { name: string; merchantId: string };
  preview: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: unknown;
    signature: { variant: string; keyFingerprint: string; keyLabel: string } | null;
    clientCertificate: string | null;
  };
  sent: boolean;
  response: {
    status: number;
    headers: Record<string, string>;
    body: unknown;
    rawText: string;
    durationMs: number;
    signatureCheck: ResponseSignatureCheck;
  } | null;
  /** Transport failure: nothing usable came back. */
  error: string | null;
  outcome: {
    code: string | null;
    codeMessage: string | null;
    /** For remit, register and inquiry. Null for a plain lookup. */
    state: FinalState | null;
    ok: boolean;
    note: string;
  } | null;
}

function buildPath(op: OperationDef, mid: string, values: Record<string, string>) {
  const base = `/remittance/${encodeURIComponent(mid)}`;
  const q = (params: Record<string, string | undefined>) => {
    const search = new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])),
    ).toString();
    return search ? `?${search}` : "";
  };
  switch (op.id) {
    case "fx":
      return `${base}/getFxRate`;
    case "purposes":
      return `${base}/reasons/list`;
    case "banks_pk":
      return `${base}/banks/listByAccountType${q({ accountType: values.accountType })}`;
    case "fetch_account":
      return `${base}/fetch-account`;
    case "banks_bd":
      return `${base}/banks/list`;
    case "banks_bd_code":
      return `${base}/banks/list/${encodeURIComponent(values.bankCode ?? "")}${q({ routingNo: values.routingNo })}`;
    case "initiate_single":
    case "initiate_double":
      return `${base}/remit-initiate`;
    case "register":
      return `${base}/register-remit-info`;
    case "inquiry":
      return `${base}/inquire${q({ reference: values.reference })}`;
    case "balance":
      return `${base}/balance-data`;
  }
}

/** Fields that go in the URL rather than in a signed body. */
const PATH_FIELDS = new Set(["accountType", "bankCode", "routingNo"]);

function headersFor(environment: SimpaisaEnvironment, merchant: MerchantProfile) {
  // remittance/overview.md, "Headers".
  return {
    Accept: "text/plain, application/json, application/*+json",
    "Content-Type": "application/json",
    mode: merchant.header_mode,
    region: environment.region,
    version: merchant.header_version,
  };
}

export async function runOperation(
  operationId: string,
  input: Record<string, unknown>,
  options: { dryRun: boolean; userId: string },
): Promise<RunResult> {
  const op = OPERATIONS[operationId as OperationId];
  if (!op) throw new SettingsError("operation", `Unknown operation "${operationId}".`);

  const { environment, merchant } = await getActiveContext("remittance");
  const { values, errors } = validateInput(op, input);
  if (Object.keys(errors).length) throw new InputError(errors);

  const url = `${environment.base_url}${buildPath(op, merchant.merchant_id, values)}`;
  const headers = headersFor(environment, merchant);

  let bodyText: string | null = null;
  let body: unknown = null;
  let signature: RunResult["preview"]["signature"] = null;
  if (op.method === "POST") {
    const key = await loadActiveSigningKey(merchant.id);
    if (!key) {
      throw new SimpaisaConfigurationError("remittance", [
        `an active signing key for ${merchant.name} (add one under Remittance → Settings → the merchant)`,
      ]);
    }
    const request = Object.fromEntries(
      Object.entries(values).filter(([k]) => !PATH_FIELDS.has(k)),
    );
    const requestJson = serializeRequest(request);
    const sig = signData(requestJson, key.privateKey, merchant.signature_variant);
    bodyText = signedBody(requestJson, sig);
    body = JSON.parse(bodyText);
    signature = {
      variant: merchant.signature_variant,
      keyFingerprint: key.info.fingerprint_sha256,
      keyLabel: key.info.label,
    };
  }

  const cert = await loadActiveClientCertificate(merchant.id);
  if (environment.requires_mtls && !cert) {
    throw new SimpaisaConfigurationError("remittance", [
      `a client certificate for ${merchant.name}: ${environment.label} requires mutual SSL`,
    ]);
  }

  const result: RunResult = {
    operation: op.id,
    environment: {
      label: environment.label,
      kind: environment.kind,
      region: environment.region,
      baseUrl: environment.base_url,
    },
    merchant: { name: merchant.name, merchantId: merchant.merchant_id },
    preview: {
      method: op.method,
      url,
      headers,
      body,
      signature,
      clientCertificate: cert ? cert.fingerprint : null,
    },
    sent: false,
    response: null,
    error: null,
    outcome: null,
  };
  if (options.dryRun) return result;

  // Record first, send second: a timeout must not lose track of the money.
  if (op.kind === "remit" || op.kind === "register") {
    await recordBeforeSend(op, environment, merchant, values, options.userId);
  }

  const prepared: PreparedRequest = { method: op.method, url, headers, bodyText };
  const simpaisaPublicKey = await getSimpaisaPublicKey(merchant.id);
  try {
    const raw = await send(prepared, {
      label: `remittance.${op.id}`,
      product: "remittance",
      merchantProfileId: merchant.id,
      cert,
      userId: options.userId,
    });
    result.sent = true;
    result.response = {
      status: raw.status,
      headers: raw.headers,
      body: raw.json,
      rawText: raw.rawText.slice(0, 20_000),
      durationMs: raw.durationMs,
      signatureCheck: (() => {
        try {
          return checkResponseSignature(
            raw.rawText,
            raw.json,
            simpaisaPublicKey,
            merchant.signature_variant,
          );
        } catch {
          return "mismatch";
        }
      })(),
    };
    result.outcome = readOutcome(op, raw.status, raw.json);
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
    result.sent = true;
    result.error = error.message;
    result.outcome = {
      code: null,
      codeMessage: null,
      state: op.kind === "lookup" ? null : "pending",
      ok: false,
      note:
        op.kind === "remit"
          ? "No answer. The remittance may or may not have gone through: use Inquiry with this reference. Do not send it again."
          : "No answer from Simpaisa. Nothing to undo; try again.",
    };
  }

  await recordAfterSend(op, merchant, values, result);
  return result;
}

function readOutcome(op: OperationDef, status: number, json: unknown): RunResult["outcome"] {
  const code = statusCodeOf(json);
  const message = codeMessage(code);

  if (op.kind === "inquiry") {
    const remittance = (json as { remittance?: { state?: string; comment?: string } } | null)
      ?.remittance;
    if (!remittance) {
      return {
        code,
        codeMessage: message,
        state: "pending",
        ok: false,
        note: `No remittance in the answer (HTTP ${status}). The reference may not exist yet.`,
      };
    }
    const reading = readState(remittance.state);
    return {
      code,
      codeMessage: message,
      state: reading.state,
      ok: reading.state !== "rejected",
      note: remittance.comment ? `${reading.note} Comment: ${remittance.comment}` : reading.note,
    };
  }

  if (op.kind === "remit") {
    const reading = readInitiateCode(code);
    return { code, codeMessage: message, state: reading.state, ok: reading.state !== "rejected", note: reading.note };
  }

  if (op.kind === "register") {
    const ok = code === "0000";
    return {
      code,
      codeMessage: message,
      state: ok ? "pending" : "rejected",
      ok,
      note: ok
        ? "Registered. Now remit against this reference (step 2)."
        : `Registration refused${message ? `: ${message}` : ""}.`,
    };
  }

  // Plain lookups. Balance answers with no status code at all.
  const ok = status >= 200 && status < 300 && (code === null || code === "0000");
  return {
    code,
    codeMessage: message,
    state: null,
    ok,
    note: ok ? "OK" : `Simpaisa answered HTTP ${status}${message ? `, ${message}` : ""}.`,
  };
}

// ---------------------------------------------------------------------------
// The remittance ledger
// ---------------------------------------------------------------------------

function masked(value: string | undefined): string | null {
  return value ? `••••${value.slice(-4)}` : null;
}

async function recordBeforeSend(
  op: OperationDef,
  environment: SimpaisaEnvironment,
  merchant: MerchantProfile,
  values: Record<string, string>,
  userId: string,
) {
  const admin = getSupabaseAdminClient();
  const reference = values.reference!;
  const { data: existing } = await admin
    .from("remittances")
    .select("id, stage, final_state")
    .eq("merchant_profile_id", merchant.id)
    .eq("reference", reference)
    .maybeSingle();
  const row = existing as { id: string; stage: string; final_state: FinalState } | null;

  if (op.kind === "remit" && row?.stage === "submitted" && row.final_state !== "rejected") {
    throw new SettingsError(
      "reference",
      `Reference ${reference} was already submitted and is ${row.final_state}. Use Inquiry instead of sending it again.`,
    );
  }

  const fields = {
    merchant_profile_id: merchant.id,
    environment_id: environment.id,
    reference,
    flow: op.id === "initiate_single" ? "single" : "double",
    stage: op.kind === "register" ? "registered" : "submitted",
    final_state: "pending" as const,
    created_by: userId,
    ...(values.amount ? { amount: values.amount } : {}),
    ...(values.purpose ? { purpose: values.purpose } : {}),
    ...(values.remitterCurrencyCode ? { currency: values.remitterCurrencyCode } : {}),
    ...(values.beneficiaryBankId ? { beneficiary_bank_id: values.beneficiaryBankId } : {}),
    ...(values.beneficiaryAccountNo
      ? { beneficiary_account_masked: masked(values.beneficiaryAccountNo) }
      : {}),
    ...(values.remitterName ? { remitter_name: values.remitterName } : {}),
    ...(values.beneficiaryName ? { beneficiary_name: values.beneficiaryName } : {}),
  };
  const { error } = row
    ? await admin.from("remittances").update(fields).eq("id", row.id)
    : await admin.from("remittances").insert(fields);
  if (error) {
    throw new Error(
      `Could not record the remittance before sending, so it was not sent: ${error.message}`,
    );
  }
}

async function recordAfterSend(
  op: OperationDef,
  merchant: MerchantProfile,
  values: Record<string, string>,
  result: RunResult,
) {
  if (op.kind === "lookup" || !values.reference || !result.outcome) return;
  const patch: Record<string, unknown> = {
    last_code: result.outcome.code,
    last_message: result.outcome.note.slice(0, 200),
  };
  if (op.kind === "inquiry") {
    const remittance = (result.response?.body as { remittance?: Record<string, unknown> } | null)
      ?.remittance;
    if (!remittance) return; // nothing learned; keep what we had
    patch.raw_state = remittance.state ?? null;
    patch.final_state = result.outcome.state;
    patch.simpaisa_uuid = remittance.uuid ?? null;
    patch.last_inquired_at = new Date().toISOString();
  } else if (result.outcome.state) {
    patch.final_state = result.outcome.state;
  }
  // An inquiry for a reference this console never sent has no row: nothing to do.
  const { error } = await getSupabaseAdminClient()
    .from("remittances")
    .update(patch)
    .eq("merchant_profile_id", merchant.id)
    .eq("reference", values.reference);
  if (error) console.warn("[remittance] could not update the ledger:", error.message);
}

export interface RemittanceRow {
  id: string;
  reference: string;
  flow: string;
  stage: string;
  amount: string | null;
  currency: string | null;
  beneficiary_name: string | null;
  beneficiary_account_masked: string | null;
  last_code: string | null;
  raw_state: string | null;
  final_state: FinalState;
  last_inquired_at: string | null;
  created_at: string;
}

export async function listRecentRemittances(merchantProfileId: string, limit = 25) {
  const { data, error } = await getSupabaseAdminClient()
    .from("remittances")
    .select(
      "id, reference, flow, stage, amount, currency, beneficiary_name, beneficiary_account_masked, last_code, raw_state, final_state, last_inquired_at, created_at",
    )
    .eq("merchant_profile_id", merchantProfileId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as RemittanceRow[];
}
