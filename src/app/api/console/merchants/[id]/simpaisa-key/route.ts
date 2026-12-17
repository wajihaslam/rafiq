/** Simpaisa's public key, used to check the signature on their responses. */

import { z } from "zod";

import { handleRouteError, ok } from "@/lib/api";
import { getMerchant } from "@/lib/simpaisa/config";
import { setSimpaisaPublicKey } from "@/lib/simpaisa/keys";
import { requireAdmin } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    await getMerchant(id);
    const { pem } = z.object({ pem: z.string().nullable() }).parse(await request.json());
    return ok({ pem: await setSimpaisaPublicKey(id, pem) });
  } catch (error) {
    return handleRouteError(error);
  }
}
