/**
 * Runs one Remittance operation for the console. Admin-only: these calls move
 * real money on a production environment.
 *
 * Body: { input: { ...fields }, dryRun?: boolean }. With dryRun the request is
 * built and signed but not sent, which is what the Preview button shows.
 */

import { z } from "zod";

import { handleRouteError, ok } from "@/lib/api";
import { runOperation } from "@/lib/simpaisa/remittance/service";
import { requireAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
// node:https and node:crypto; and a remit can take a while to answer.
export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  input: z.record(z.unknown()).default({}),
  dryRun: z.boolean().default(false),
});

type Context = { params: Promise<{ op: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const user = await requireAdmin();
    const { op } = await context.params;
    const { input, dryRun } = bodySchema.parse(await request.json());
    return ok(await runOperation(op, input, { dryRun, userId: user.id }));
  } catch (error) {
    return handleRouteError(error);
  }
}
