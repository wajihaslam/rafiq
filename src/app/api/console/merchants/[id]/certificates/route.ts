/**
 * Mutual-SSL client certificates of one merchant profile. Upload is PEM: the
 * certificate (with any chain) and its private key. The key is encrypted at
 * rest and never returned.
 */

import { z } from "zod";

import { handleRouteError, ok } from "@/lib/api";
import { listClientCertificates, storeClientCertificate } from "@/lib/simpaisa/certs";
import { getMerchant } from "@/lib/simpaisa/config";
import { requireAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

const schema = z.object({
  label: z.string().max(80).default(""),
  certPem: z.string().min(1, "Paste or choose the certificate PEM."),
  keyPem: z.string().min(1, "Paste or choose the private key PEM."),
});

export async function GET(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    return ok(await listClientCertificates(id));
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
    return ok(await storeClientCertificate(id, input, user.id), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
