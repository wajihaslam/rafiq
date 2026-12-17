"use client";

import { useState } from "react";

import { RemittanceCall, type ScreenEnvironment } from "./RemittanceCall";

/**
 * Double API flow: register the remitter and beneficiary, then remit against
 * the same reference. Step 2 opens pre-filled once step 1 succeeds.
 */
export function DoubleFlow({ environment }: { environment: ScreenEnvironment }) {
  const [registered, setRegistered] = useState<{ reference: string; purpose?: string } | null>(null);

  return (
    <div className="space-y-8">
      <div>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Step 1 · Register remit info
        </h2>
        <RemittanceCall
          operation="register"
          environment={environment}
          onResult={(r) => {
            const body = r.preview.body as { request?: { reference?: string; purpose?: string } } | null;
            if (r.sent && r.outcome?.ok && body?.request?.reference) {
              setRegistered({ reference: body.request.reference, purpose: body.request.purpose });
            }
          }}
        />
      </div>

      <div>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Step 2 · Remit initiate
        </h2>
        {registered ? (
          <p className="mb-3 text-sm text-emerald-700 dark:text-emerald-400">
            Registered <code>{registered.reference}</code>. Step 2 is filled in with it.
          </p>
        ) : (
          <p className="mb-3 text-sm text-slate-500">
            Register first, or type a reference you registered earlier.
          </p>
        )}
        <RemittanceCall
          key={registered?.reference ?? "unregistered"}
          operation="initiate_double"
          environment={environment}
          initialValues={
            registered
              ? { reference: registered.reference, ...(registered.purpose ? { purpose: registered.purpose } : {}) }
              : undefined
          }
        />
      </div>
    </div>
  );
}
