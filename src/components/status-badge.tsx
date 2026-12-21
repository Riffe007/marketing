import { statusLabel } from "@/lib/channels";

/** Tinted fill, hairline ring and a dot; the word always carries the meaning. */
const STYLES: Record<string, { badge: string; dot: string }> = {
  draft: { badge: "bg-slate-100 text-slate-700 ring-slate-300", dot: "bg-slate-400" },
  in_review: { badge: "bg-amber-50 text-amber-900 ring-amber-200", dot: "bg-amber-400" },
  approved: { badge: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-400" },
  posted: { badge: "bg-blue-100 text-blue-800 ring-blue-100", dot: "bg-blue-400" },
  published: { badge: "bg-blue-100 text-blue-800 ring-blue-100", dot: "bg-blue-400" },
};

export function StatusBadge({ status, scheduledFor }: { status: string; scheduledFor?: string | null }) {
  const style = STYLES[status] ?? STYLES.draft;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ring-1 ring-inset ${style.badge}`}
    >
      <span className={`size-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden />
      {status === "published" ? "Published" : statusLabel(status, scheduledFor)}
    </span>
  );
}
