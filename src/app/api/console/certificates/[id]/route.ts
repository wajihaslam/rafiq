import { z } from "zod";

import { handleRouteError, ok } from "@/lib/api";
import { activateClientCertificate, deleteClientCertificate } from "@/lib/simpaisa/certs";
import { requireAdmin } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

/** Make this the certificate presented on every call. */
export async function PATCH(request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    z.object({ active: z.literal(true) }).parse(await request.json());
    await activateClientCertificate(id);
    return ok({ activated: id });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    await deleteClientCertificate(id);
    return ok({ deleted: id });
  } catch (error) {
    return handleRouteError(error);
  }
}
