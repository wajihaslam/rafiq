/** Merchant profiles: a MID on one environment, plus its headers and signing behaviour. */

import { handleRouteError, ok } from "@/lib/api";
import { createMerchant, listMerchants } from "@/lib/simpaisa/config";
import { merchantSchema } from "@/lib/simpaisa/schemas";
import { requireAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    return ok(await listMerchants());
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAdmin();
    const input = merchantSchema.parse(await request.json());
    return ok(await createMerchant(input, user.id), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
