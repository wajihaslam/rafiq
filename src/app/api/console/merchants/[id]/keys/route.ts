/**
 * Signing keys of one merchant profile. POST generates a new RSA-2048 key pair
 * on the server, or imports a private key. Only the public half and the
 * fingerprint are ever returned.
 */

import { z } from "zod";

import { handleRouteError, ok } from "@/lib/api";
import { getMerchant } from "@/lib/simpaisa/config";
import {
  generateRsaKey,
  listSigningKeys,
  parsePrivateKey,
  storeSigningKey,
} from "@/lib/simpaisa/keys";
import { requireAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("generate"), label: z.string().max(80).default("") }),
  z.object({
    action: z.literal("import"),
    label: z.string().max(80).default(""),
    privateKeyPem: z.string().min(1, "Paste the private key PEM."),
  }),
]);

export async function GET(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    return ok(await listSigningKeys(id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const user = await requireAdmin();
    const { id } = await context.params;
    await getMerchant(id);
    const input = schema.parse(await request.json());
    const parsed =
      input.action === "generate" ? generateRsaKey() : parsePrivateKey(input.privateKeyPem);
    const key = await storeSigningKey(id, parsed, input.label, input.action === "generate" ? "generated" : "imported", user.id);
    return ok(key, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
