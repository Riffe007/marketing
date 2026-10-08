/** Shows the ?ok= / ?error= message left by a server action redirect. */
export function Notice({ ok, error }: { ok?: unknown; error?: unknown }) {
  if (typeof error === "string") {
    return (
      <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
        {error}
      </p>
    );
  }
  if (typeof ok === "string") {
    return (
      <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        {ok}
      </p>
    );
  }
  return null;
}
