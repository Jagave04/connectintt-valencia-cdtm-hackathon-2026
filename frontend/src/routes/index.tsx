import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, Shell } from "@/components/workspace/Shell";
import { employeesQuery, type Project } from "@/lib/workspace/api";
import { useTrackerProjects } from "@/lib/workspace/tracker";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Projects — ConnectiNTT" },
      {
        name: "description",
        content: "Create a project brief and get an evidence-backed team proposal.",
      },
      { property: "og:title", content: "Projects — ConnectiNTT" },
      {
        property: "og:description",
        content: "Create a project brief and get an evidence-backed team proposal.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Projects,
});

const STAGE: Record<Project["stage"], { label: string; next: string; tone: string }> = {
  brief: {
    label: "Brief in progress",
    next: "Finish brief",
    tone: "bg-warning text-warning-foreground",
  },
  proposal: {
    label: "In review",
    next: "Review team",
    tone: "bg-secondary text-secondary-foreground",
  },
  approved: {
    label: "Team approved",
    next: "View approved team",
    tone: "bg-success text-success-foreground",
  },
  completed: { label: "Completed", next: "View team", tone: "bg-muted text-muted-foreground" },
};

function Projects() {
  const tracker = useTrackerProjects();
  const employees = useQuery(employeesQuery);
  const byId = new Map((employees.data ?? []).map((e) => [e.id, e]));
  return (
    <Shell>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="font-display text-4xl tracking-tight">Projects</h1>
          <p className="mt-2 text-muted-foreground">Who should you put on this project, and why?</p>
        </div>
        <Button asChild>
          <Link to="/projects/new">
            <Plus className="h-4 w-4" /> Create project
          </Link>
        </Button>
      </div>
      <div className="mt-10 space-y-3">
        {tracker.map((p) => {
          const team = Object.values(p.approved_team ?? p.proposal ?? {}).flatMap((id) => {
            const e = id ? byId.get(id) : undefined;
            return e ? [e] : [];
          });
          return (
            <Link
              key={p.id}
              to="/projects/$id"
              params={{ id: p.id }}
              className="group flex flex-wrap items-center gap-6 rounded-2xl border border-border bg-card p-6 transition-all hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-display text-xl">{p.name}</h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STAGE[p.stage].tone}`}
                  >
                    {STAGE[p.stage].label}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Owner: {p.owner} · {p.location || "Location TBD"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {p.start_date ?? "Start TBD"} → {p.end_date ?? "End TBD"}
                  {p.id.startsWith("sample-project-") ? " · Sample project" : ""}
                </p>
              </div>
              {team.length > 0 && (
                <div className="flex -space-x-2">
                  {team.map((e) => (
                    <Avatar key={e.id} initials={e.initials} size="sm" />
                  ))}
                </div>
              )}
              <span className="flex items-center gap-1 text-sm font-medium text-primary">
                {STAGE[p.stage].next}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          );
        })}
      </div>
    </Shell>
  );
}
