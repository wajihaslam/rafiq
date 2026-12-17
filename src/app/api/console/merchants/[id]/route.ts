import { handleRouteError, ok } from "@/lib/api";
import { deleteMerchant, getMerchant, updateMerchant } from "@/lib/simpaisa/config";
import { merchantSchema } from "@/lib/simpaisa/schemas";
import { requireAdmin } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    return ok(await getMerchant(id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: Request, context: Context) {
  try {
    const user = await requireAdmin();
    const { id } = await context.params;
    const input = merchantSchema.parse(await request.json());
    return ok(await updateMerchant(id, input, user.id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    await deleteMerchant(id);
    return ok({ deleted: id });
  } catch (error) {
    return handleRouteError(error);
  }
}
