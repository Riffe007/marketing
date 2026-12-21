import Link from "next/link";

/** The page for an address that does not exist anywhere in the hub. */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-5 w-fit rounded-2xl bg-white px-5 py-3 shadow-lg">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static brand image */}
            <img src="/savi-logo.webp" alt="SAVI" width={240} height={100} className="h-auto w-48" />
          </div>
        </div>
        <div className="card space-y-4 text-center">
          <h1 className="text-xl font-semibold text-brand">Page not found</h1>
          <p className="text-sm text-slate-700">
            There is nothing at this address. The link may be out of date, or there may be a typo in it.
          </p>
          <Link href="/" className="btn">
            Go to the home screen
          </Link>
        </div>
      </div>
    </main>
  );
}
