export type NoticeTone = "info" | "error" | "warn";

export interface NoticeValue {
  tone: NoticeTone;
  text: string;
}

const TONES: Record<NoticeTone, string> = {
  info: "bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200",
  error: "bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-300",
  warn: "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200",
};

export function Notice({ notice }: { notice: NoticeValue | null }) {
  if (!notice) return null;
  return <p className={`rounded-lg px-3 py-2 text-sm ${TONES[notice.tone]}`}>{notice.text}</p>;
}

/** Sandbox in neutral, production in red: you should never wonder which one you are on. */
export function KindBadge({ kind }: { kind: "sandbox" | "production" }) {
  return kind === "production" ? (
    <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-medium text-white">
      Production
    </span>
  ) : (
    <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
      Sandbox
    </span>
  );
}

/** Reads the `{ ok, data } | { ok: false, message }` envelope from `@/lib/api`. */
export async function callApi<T>(
  url: string,
  init: RequestInit & { json?: unknown } = {},
): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  const { json, ...rest } = init;
  try {
    const response = await fetch(url, {
      ...rest,
      headers: json !== undefined ? { "Content-Type": "application/json" } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
    const payload = await response.json();
    return payload.ok
      ? { ok: true, data: payload.data as T }
      : { ok: false, message: payload.message ?? `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: `Request failed: ${String(error)}` };
  }
}
