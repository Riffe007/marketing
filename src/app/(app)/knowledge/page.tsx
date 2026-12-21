import Link from "next/link";
import { BookOpen, ClipboardCheck, FileText, Network } from "lucide-react";
import { PageHeader } from "@/components/charts/figures";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { loadOntology } from "@/lib/knowledge/ontology";
import { can } from "@/lib/policy";
import { DocumentsTab } from "./documents-tab";
import { GraphTab } from "./graph-tab";
import { OntologyTab } from "./ontology-tab";
import { ReviewTab } from "./review-tab";

const TABS = ["documents", "graph", "review", "ontology"] as const;
type Tab = (typeof TABS)[number];

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");
const pageNumber = (value: string | string[] | undefined) => Math.max(1, Math.min(10_000, Number.parseInt(one(value), 10) || 1));

export default async function KnowledgePage({ searchParams }: PageProps<"/knowledge">) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  const tab: Tab = TABS.includes(one(params.tab) as Tab) ? (one(params.tab) as Tab) : "documents";
  const isAdmin = can(profile, "knowledge.manage");

  // Counts for the tab labels: cheap, head-only queries.
  const [ontology, { count: docCount }, { count: entityCount }, { count: reviewCount }] = await Promise.all([
    loadOntology(supabase),
    supabase.from("kb_documents").select("id", { count: "exact", head: true }),
    supabase.from("kg_entities").select("id", { count: "exact", head: true }),
    supabase.from("kg_relations").select("id", { count: "exact", head: true }).eq("status", "extracted"),
  ]);

  const tabs: { id: Tab; label: string; count: number; icon: typeof FileText }[] = [
    { id: "documents", label: "Documents", count: docCount ?? 0, icon: FileText },
    { id: "graph", label: "Graph", count: entityCount ?? 0, icon: Network },
    { id: "review", label: "To review", count: reviewCount ?? 0, icon: ClipboardCheck },
    { id: "ontology", label: "Ontology", count: ontology.classes.size, icon: BookOpen },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge base"
        description="Documents here are what drafts draw their SAVI-specific facts from: mission and brand voice, program descriptions, event details, approved wording about benefits. The AI also reads them into a graph of facts that agents use to answer precisely."
      />

      <nav aria-label="Knowledge sections" className="-mt-2 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => {
          const active = t.id === tab;
          const Icon = t.icon;
          return (
            <Link
              key={t.id}
              href={t.id === "documents" ? "/knowledge" : `/knowledge?tab=${t.id}`}
              aria-current={active ? "page" : undefined}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium ${
                active ? "border-[#338ced] text-white" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Icon className="size-4" aria-hidden />
              {t.label}
              <span
                className={`rounded-full px-1.5 py-px text-[0.6875rem] tabular-nums ${active ? "bg-[#1f7fd1]/25 text-white" : "bg-slate-100 text-slate-600"}`}
              >
                {t.count}
              </span>
            </Link>
          );
        })}
      </nav>

      <Notice ok={params.ok} error={params.error} />
      {params.added && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Document added. New drafts can use it straight away; its facts are read into the graph within about 10 minutes.
        </p>
      )}

      {tab === "documents" && <DocumentsTab supabase={supabase} isAdmin={isAdmin} />}
      {tab === "graph" && (
        <GraphTab
          supabase={supabase}
          ontology={ontology}
          q={one(params.q).trim().slice(0, 200)}
          classFilter={one(params.class)}
          statusFilter={one(params.status)}
          page={pageNumber(params.page)}
        />
      )}
      {tab === "review" && <ReviewTab supabase={supabase} ontology={ontology} isAdmin={isAdmin} page={pageNumber(params.page)} />}
      {tab === "ontology" && (
        <OntologyTab
          supabase={supabase}
          ontology={ontology}
          isAdmin={isAdmin}
          editClass={one(params.editClass)}
          editProperty={one(params.editProperty)}
        />
      )}
    </div>
  );
}
