/** Shown while a hub screen loads. The header stays in place above it. */
export default function AppLoading() {
  return (
    <div role="status" aria-live="polite" className="flex justify-center pt-16">
      <div className="flex items-center gap-3 text-sm text-slate-600">
        <span
          aria-hidden
          className="size-5 animate-spin rounded-full border-2 border-white/25 border-t-[#faa61a] motion-reduce:animate-none"
        />
        Loading…
      </div>
    </div>
  );
}
