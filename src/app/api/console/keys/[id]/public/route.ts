/** Downloads the public key as a .pem file, to send to Simpaisa. */

import { handleRouteError } from "@/lib/api";
import { getSigningKey } from "@/lib/simpaisa/keys";
import { requireAdmin } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const key = await getSigningKey(id);
    return new Response(key.public_key_pem, {
      headers: {
        "Content-Type": "application/x-pem-file",
        "Content-Disposition": `attachment; filename="simpaisa-public-key-${id.slice(0, 8)}.pem"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
