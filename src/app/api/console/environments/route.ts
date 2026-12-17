/**
 * Simpaisa environments. Admin-only: an environment decides which host real
 * requests go to. Presets are seeded by migration 0011; only custom
 * environments can be created here.
 */

import { handleRouteError, ok } from "@/lib/api";
import { createEnvironment, listEnvironments } from "@/lib/simpaisa/config";
import { environmentSchema } from "@/lib/simpaisa/schemas";
import { PRODUCTS, type SimpaisaProduct } from "@/lib/simpaisa/types";
import { requireAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const product = new URL(request.url).searchParams.get("product");
    const filter = PRODUCTS.includes(product as SimpaisaProduct)
      ? (product as SimpaisaProduct)
      : undefined;
    return ok(await listEnvironments(filter));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAdmin();
    const input = environmentSchema.parse(await request.json());
    return ok(await createEnvironment(input, user.id), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
