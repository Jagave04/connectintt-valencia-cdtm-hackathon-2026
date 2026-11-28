import { useQuery } from "@tanstack/react-query";
import { ClientOnly, createFileRoute, Link, Outlet, useMatchRoute } from "@tanstack/react-router";
import { Avatar, Loading, Shell } from "@/components/workspace/Shell";
import { useVoice } from "@/lib/voice/store";
import { EmployeeVoiceForm } from "@/components/workspace/EmployeeVoiceForm";
import { InterviewPanel, ConversationPanel } from "@/components/workspace/InterviewPanel";
import { groupEvidence, uniqueAssignments } from "@/lib/workspace/presentation";
import {
  PERSONAS,
  assignmentsQuery,
  evidenceQuery,
  projectsQuery,
  wrapUpsQuery,
} from "@/lib/workspace/api";

export const Route = createFileRoute("/my-work")({
  head: () => ({
    meta: [
      { title: "My work — ConnectiNTT" },
      {
        name: "description",
        content: "Turn the work you just finished into evidence for your next opportunity.",
      },
      { property: "og:title", content: "My work — ConnectiNTT" },
      {
        property: "og:description",
        content: "Turn the work you just finished into evidence for your next opportunity.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MyWork,
});

function MyWork() {
  const matchRoute = useMatchRoute();
  if (matchRoute({ to: "/my-work/$assignmentId" })) return <Outlet />;
  return <MyWorkList />;
}

function MyWorkList() {
  const voice = useVoice();
  const activeProfile = voice.profiles[voice.activeEmployeeId];
  const me = activeProfile
    ? {
        id: activeProfile.employee_id,
        name: activeProfile.name,
        initials: activeProfile.name
          .split(/\s+/)
          .map((n) => n[0])
          .slice(0, 2)
          .join(""),
      }
    : PERSONAS.employee;
  const assignments = useQuery(assignmentsQuery);
  const projects = useQuery(projectsQuery);
  const wraps = useQuery(wrapUpsQuery);
  const evidence = useQuery(evidenceQuery);
  const mine = uniqueAssignments((assignments.data ?? []).filter((a) => a.employee_id === me.id));
  const pname = new Map((projects.data ?? []).map((p) => [p.id, p]));
  const myEvidence = groupEvidence((evidence.data ?? []).filter((e) => e.employee_id === me.id));
  return (
    <Shell>
      <div className="flex items-center gap-4">
        <Avatar initials={me.initials} size="lg" tone="accent" />
        <div>
          <h1 className="font-display text-4xl tracking-tight">My work</h1>
          <p className="mt-1 text-muted-foreground">
            {me.name} · Completed projects & confirmed evidence
          </p>
        </div>
      </div>
      {assignments.isPending ? (
        <Loading />
      ) : (
        <div className="mt-10 space-y-3">
          {mine.map((a) => {
            const p = pname.get(a.project_id);
            const done = (wraps.data ?? []).some((w) => w.assignment_id === a.id);
            return (
              <Link
                key={a.id}
                to="/my-work/$assignmentId"
                params={{ assignmentId: a.id }}
                className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-6 transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex-1">
                  <h2 className="font-display text-xl">{p?.name ?? "Project"}</h2>
                  <p className="text-sm text-muted-foreground">
                    {a.role} · {a.status === "completed" ? "Completed" : "Active"}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-medium ${done ? "bg-success text-success-foreground" : a.status === "completed" ? "bg-warning text-warning-foreground" : "bg-muted text-muted-foreground"}`}
                >
                  {done
                    ? "Added to profile"
                    : a.status === "completed"
                      ? "Wrap-up waiting"
                      : "In progress"}
                </span>
              </Link>
            );
          })}
        </div>
      )}
      {!mine.length && (
        <p className="mt-8 text-sm text-muted-foreground">No projects assigned to {me.name}.</p>
      )}
      <section className="mt-10 border-y border-border py-6">
        <h2 className="font-display text-2xl">Voice profile</h2>
        <ClientOnly>
          <div id="employee-voice-controls" className="mt-4 rounded-2xl bg-header p-4" />
        </ClientOnly>
        <EmployeeVoiceForm employeeId={me.id} />
        {activeProfile?.interviewed ? (
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="font-medium">Career preferences</dt>
              <dd className="mt-1 text-muted-foreground">
                {activeProfile.career_preferences || "Not recorded"}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Work style & constraints</dt>
              <dd className="mt-1 text-muted-foreground">
                {activeProfile.work_style_and_constraints || "Not recorded"}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Motivation & context</dt>
              <dd className="mt-1 text-muted-foreground">
                {activeProfile.differentiator_notes || "Not recorded"}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Voice interview pending · project preferences, work constraints and motivation.
          </p>
        )}

        <InterviewPanel employeeId={me.id} editable />
      </section>
      <ConversationPanel />
      <h2 className="mt-12 font-display text-2xl">On my profile</h2>
      <ul className="mt-4 space-y-3">
        {myEvidence.map((e) => (
          <li
            key={`${e.source}-${e.quote}`}
            className="rounded-xl border border-border bg-card p-4 text-sm"
          >
            <p className="italic">“{e.quote}”</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {e.skills.join(" · ")} ·{" "}
              {e.source === "Wrap-up"
                ? `My wrap-up · ${pname.get(e.project_id ?? "")?.name ?? ""}`
                : "CV"}
            </p>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
