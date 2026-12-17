import { z } from "zod";

import { handleRouteError, ok } from "@/lib/api";
import { activateSigningKey, deleteSigningKey } from "@/lib/simpaisa/keys";
import { requireAdmin } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

/** Make this the key requests are signed with. */
export async function PATCH(request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    z.object({ active: z.literal(true) }).parse(await request.json());
    return ok(await activateSigningKey(id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    await deleteSigningKey(id);
    return ok({ deleted: id });
  } catch (error) {
    return handleRouteError(error);
  }
}
