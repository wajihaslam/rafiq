/**
 * Which environment and merchant a product's screens use. Switching to a
 * production environment here is what points the console at real money, so
 * it is admin-only like everything else under /api/console.
 */

import { handleRouteError, ok } from "@/lib/api";
import { getActiveContextState, setActiveContext } from "@/lib/simpaisa/config";
import { activeContextSchema } from "@/lib/simpaisa/schemas";
import { PRODUCTS, type SimpaisaProduct } from "@/lib/simpaisa/types";
import { requireAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const param = new URL(request.url).searchParams.get("product") ?? "remittance";
    const product = PRODUCTS.includes(param as SimpaisaProduct)
      ? (param as SimpaisaProduct)
      : "remittance";
    return ok(await getActiveContextState(product));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requireAdmin();
    const input = activeContextSchema.parse(await request.json());
    return ok(
      await setActiveContext(
        input.product,
        input.environmentId,
        input.merchantProfileId,
        user.id,
      ),
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
