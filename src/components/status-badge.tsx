import { statusLabel } from "@/lib/channels";

const STYLES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  in_review: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-800",
  posted: "bg-blue-100 text-blue-800",
  published: "bg-blue-100 text-blue-800",
};

export function StatusBadge({ status, scheduledFor }: { status: string; scheduledFor?: string | null }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STYLES[status] ?? STYLES.draft}`}
    >
      {status === "published" ? "Published" : statusLabel(status, scheduledFor)}
    </span>
  );
}
