/** Shown on admin-only pages to a signed-in user without `profiles.is_admin`. */
export function NotAdmin({ title }: { title: string }) {
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-slate-500">
        This page is limited to administrators. Ask one to set{" "}
        <code>profiles.is_admin</code> for your account.
      </p>
    </div>
  );
}
