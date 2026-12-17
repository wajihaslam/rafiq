/** Edit or remove a custom environment. Presets are refused. */

import { handleRouteError, ok } from "@/lib/api";
import { deleteEnvironment, updateEnvironment } from "@/lib/simpaisa/config";
import { environmentUpdateSchema } from "@/lib/simpaisa/schemas";
import { requireAdmin } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await requireAdmin();
    const { id } = await context.params;
    const input = environmentUpdateSchema.parse(await request.json());
    return ok(await updateEnvironment(id, input, user.id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    await deleteEnvironment(id);
    return ok({ deleted: id });
  } catch (error) {
    return handleRouteError(error);
  }
}
