import Link from "next/link";

/** Shown inside the hub when something asked for (a campaign, a page, a report) does not exist or is not yours to see. */
export default function AppNotFound() {
  return (
    <div className="mx-auto mt-10 max-w-md">
      <div className="card space-y-4 text-center">
        <h1 className="text-xl font-semibold text-brand">We could not find that</h1>
        <p className="text-sm text-slate-700">
          It may have been deleted, or the link may be out of date. If someone shared it with you, ask them to check
          it.
        </p>
        <Link href="/" className="btn">
          Go to the home screen
        </Link>
      </div>
    </div>
  );
}
