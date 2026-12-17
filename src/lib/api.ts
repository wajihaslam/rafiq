import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { FieldError } from "@/lib/collection/validate";
import { GatewayUnreachableError } from "@/lib/collection/client";
import { classify, codeMessage, customerMessage } from "@/lib/collection/codes";
import { ConfigurationError, SettingsError } from "@/lib/settings";
import { VaultError } from "@/lib/crypto/vault";
import { NotFoundError, SimpaisaConfigurationError } from "@/lib/simpaisa/config";

export interface ApiOk<T = unknown> {
  ok: true;
  data: T;
}

export interface ApiErr {
  ok: false;
  /** Gateway response code when there is one, else an app-level slug. */
  code: string;
  /** Safe to show a customer. */
  message: string;
  /** Present when the outcome is unknown — the UI must not say "failed". */
  indeterminate?: boolean;
}

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json<ApiOk<T>>({ ok: true, data }, init);
}

export function err(
  code: string,
  message: string,
  status = 400,
  indeterminate = false,
) {
  return NextResponse.json<ApiErr>(
    { ok: false, code, message, ...(indeterminate ? { indeterminate: true } : {}) },
    { status },
  );
}

/**
 * One place to turn a thrown error into a response. Note the deliberate
 * asymmetry: a gateway we could not reach becomes an *indeterminate* 202, not a
 * 5xx failure — the request may have been processed on the other side.
 */
export function handleRouteError(error: unknown) {
  if (error instanceof ZodError) {
    return err("BAD_REQUEST", error.issues[0]?.message ?? "Invalid request", 422);
  }
  if (error instanceof FieldError) {
    return err(error.code, `${codeMessage(error.code)} (${error.field})`, 422);
  }
  if (error instanceof GatewayUnreachableError) {
    return err(
      "0037",
      customerMessage("0037"),
      202,
      true,
    );
  }
  if (error instanceof Error && error.message === "UNAUTHENTICATED") {
    return err("UNAUTHENTICATED", "Please sign in to continue.", 401);
  }
  if (error instanceof Error && error.message === "FORBIDDEN") {
    return err("FORBIDDEN", "You do not have access to this setting.", 403);
  }
  if (error instanceof SettingsError) {
    return err("BAD_SETTING", error.message, 422);
  }
  /**
   * 503, and explicitly *not* indeterminate: no request reached the gateway, so
   * unlike an unreachable host this cannot have moved money. Saying "awaiting
   * confirmation" here would be a lie that leaves an order pending forever.
   */
  if (error instanceof ConfigurationError || error instanceof SimpaisaConfigurationError) {
    return err("NOT_CONFIGURED", error.message, 503);
  }
  // A missing or wrong SIMPAISA_KEK. Nothing was stored or sent.
  if (error instanceof VaultError) {
    return err("KEY_VAULT", error.message, 503);
  }
  if (error instanceof NotFoundError) {
    return err("NOT_FOUND", error.message, 404);
  }
  // A table or column the code expects is missing: a migration has not run.
  if (
    error instanceof Error &&
    /(relation|column) .* does not exist|Could not find the .* (table|column)/i.test(error.message)
  ) {
    console.error("[api]", error);
    return err(
      "MIGRATION_MISSING",
      "The database is behind the code. Run the latest migration in supabase/migrations/ (0012 for keys, certificates and remittances).",
      503,
    );
  }
  console.error("[api]", error);
  return err("INTERNAL", "Something went wrong. Please try again.", 500);
}

/** Shapes a gateway call into the response the UI reads. */
export function fromGateway<T extends Record<string, unknown>>(
  code: string,
  extra: T,
) {
  const outcome = classify(code);
  return ok({
    code,
    outcome,
    message: customerMessage(code),
    gatewayMessage: codeMessage(code),
    ...extra,
  });
}
