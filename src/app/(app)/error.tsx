"use client"; // Error boundaries must be Client Components.

import Link from "next/link";
import { useEffect } from "react";

/** Shown in place of a hub screen that failed to load. The header stays, so people can go elsewhere. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : undefined;
  // Error text can contain details that are not for the screen; only show it while developing.
  const detail = process.env.NODE_ENV === "development" && error instanceof Error ? error.message : undefined;

  return (
    <div className="mx-auto mt-10 max-w-md">
      <div role="alert" className="card space-y-4 text-center">
        <h1 className="text-xl font-semibold text-brand">Something went wrong</h1>
        <p className="text-sm text-slate-700">
          This screen did not load properly. It is usually a passing problem, so please try again. Nothing you had saved
          has been lost.
        </p>
        {detail && <p className="rounded-md bg-red-50 px-3 py-2 text-left text-xs text-red-700">{detail}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn" onClick={() => retry()}>
            Try again
          </button>
          <Link href="/" className="btn-secondary">
            Go to the home screen
          </Link>
        </div>
        {digest && (
          <p className="text-xs text-slate-500">
            If it keeps happening, send this reference to an admin: <span className="font-mono">{digest}</span>
          </p>
        )}
      </div>
    </div>
  );
}
