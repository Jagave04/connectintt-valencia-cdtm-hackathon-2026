import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Check, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Avatar, Loading, Shell, btnGhost, btnPrimary, input } from "@/components/workspace/Shell";
import {
  composition,
  evaluateTeam,
  isEngineId,
  slotKeys,
  slotRole,
  statedTeamSize,
  substitute,
  teamSize,
  type EngineAlternative,
  type EngineMember,
  type RoleCount,
} from "@/lib/workspace/engine";
import {
  approveProject,
  employeesQuery,
  evidenceQuery,
  updateProject,
  type Project,
} from "@/lib/workspace/api";
import { ROLE_OPTIONS, SKILL_OPTIONS } from "@/lib/workspace/brief";
import {
  buildProposal,
  compare,
  rankForRole,
  reasonFor,
  type Assessment,
  type Brief,
  type Employee,
  type Evidence,
  type RoleNeed,
} from "@/lib/workspace/matching";
import { SAMPLE_EVIDENCE, useTrackerProjects } from "@/lib/workspace/tracker";

export const Route = createFileRoute("/projects/$id")({
  head: () => ({
    meta: [
      { title: "Project — ConnectiNTT" },
      {
        name: "description",
        content: "Confirm the brief, review the proposed team and approve it.",
      },
      { property: "og:title", content: "Project — ConnectiNTT" },
      {
        property: "og:description",
        content: "Confirm the brief, review the proposed team and approve it.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProjectPage,
});

function ProjectPage() {
  const { id } = Route.useParams();
  const projects = useTrackerProjects();
  const employees = useQuery(employeesQuery);
  const evidence = useQuery(evidenceQuery);
  if (employees.isPending || evidence.isPending)
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  const current = projects.find((p) => p.id === id);
  if (!current)
    return (
      <Shell>
        <p role="alert">
          Project not found.{" "}
          <Link to="/" className="text-primary underline">
            Back to projects
          </Link>
        </p>
      </Shell>
    );
  const names = new Map(projects.map((p) => [p.id, p.name]));
  return (
    <Shell>
      <Workspace
        key={id}
        p={current}
        employees={employees.data ?? []}
        evidence={[
          ...(evidence.data ?? []),
          ...(id.startsWith("sample-project-") ? SAMPLE_EVIDENCE : []),
        ]}
        projectNames={names}
      />
    </Shell>
  );
}

function Workspace({
  p,
  employees,
  evidence,
  projectNames,
}: {
  p: Project;
  employees: Employee[];
  evidence: Evidence[];
  projectNames: Map<string, string>;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(p.stage === "brief");
  const [flash, setFlash] = useState<string | null>(null);
  const save = async (patch: Partial<Project>) => {
    await updateProject(p.id, patch);
    await qc.invalidateQueries();
  };
  const brief: Brief = {
    roles: p.roles,
    location: p.location,
    start_date: p.start_date,
    end_date: p.end_date,
  };
  const stageLabel = {
    brief: "Brief in progress",
    proposal: "Team proposed — awaiting your decision",
    approved: "Team approved",
    completed: "Completed",
  }[p.stage];

  return (
    <div className="space-y-10">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Projects
        </Link>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-4xl tracking-tight">{p.name}</h1>
          <span
            key={p.stage}
            className={`animate-in fade-in zoom-in-95 rounded-full px-3 py-1 text-xs font-medium duration-500 ${p.stage === "approved" ? "bg-success text-success-foreground" : p.stage === "brief" ? "bg-warning text-warning-foreground" : "bg-secondary text-secondary-foreground"}`}
          >
            {stageLabel}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Owner: {p.owner}</p>
      </div>
      {flash && (
        <p className="animate-in fade-in slide-in-from-top-2 rounded-xl bg-success px-4 py-3 text-sm text-success-foreground">
          {flash}
        </p>
      )}

      {editing ? (
        <BriefEditor
          p={p}
          onCancel={p.stage === "brief" ? undefined : () => setEditing(false)}
          onBuild={async (b) => {
            // Same request as Enrique: the composition goes to the engine; local matching only if the engine can't answer.
            const c = composition(b.roles);
            const live = await evaluateTeam(c);
            let proposal: Record<string, string | null>;
            let note: string | null = null;
            if (live?.status === "ok")
              proposal = Object.fromEntries(
                (live.proposed_team as EngineMember[]).map((m) => [m.slot, m.id]),
              );
            else if (live?.status === "gap") {
              proposal = Object.fromEntries(slotKeys(c).map((k) => [k, null]));
              note = `Not enough eligible people: ${live.message}`;
            } else
              proposal = buildProposal(
                {
                  roles: b.roles,
                  location: b.location,
                  start_date: b.start_date,
                  end_date: b.end_date,
                },
                employees,
                evidence,
              );
            await save({
              ...b,
              proposal,
              previous_proposal: p.proposal,
              stage: "proposal",
              approved_team: null,
              approved_at: null,
            });
            setFlash(note);
            setEditing(false);
          }}
        />
      ) : (
        <BriefSummary p={p} onEdit={() => setEditing(true)} />
      )}

      {!editing && p.stage === "proposal" && p.proposal && (
        <Proposal
          p={p}
          brief={brief}
          employees={employees}
          evidence={evidence}
          projectNames={projectNames}
          save={save}
          onApprove={async () => {
            await approveProject(p);
            await qc.invalidateQueries();
            setFlash("Team approved. The lineup below is now saved to this project.");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}
      {!editing && (p.stage === "approved" || p.stage === "completed") && (
        <Approved p={p} brief={brief} employees={employees} evidence={evidence} />
      )}
      {p.id.startsWith("sample-project-") && (
        <section className="space-y-3 border-t border-border pt-6">
          <h2 className="font-display text-2xl">Feedback & history</h2>
          <p className="text-sm text-muted-foreground">
            Sample project · illustrative evidence and history
          </p>
          {SAMPLE_EVIDENCE.map((e) => (
            <blockquote key={e.id} className="text-sm">
              <p>“{e.quote}”</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {employees.find((person) => person.id === e.employee_id)?.name} · {e.source}
              </p>
            </blockquote>
          ))}
          <p className="text-xs text-muted-foreground">
            {p.created_at.slice(0, 10)} · Brief recorded
            {p.approved_at
              ? ` · ${p.approved_at.slice(0, 10)} · Team approved by ${p.owner}`
              : " · Team awaiting review"}
            {p.stage === "completed" ? ` · ${p.end_date} · Project completed` : ""}
          </p>
        </section>
      )}
    </div>
  );
}

function BriefSummary({ p, onEdit }: { p: Project; onEdit: () => void }) {
  return (
    <section className="grid gap-6 rounded-2xl border border-border bg-card p-6 md:grid-cols-[1fr_1.2fr]">
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Your words
        </p>
        <p className="mt-2 font-display text-lg leading-relaxed">“{p.description}”</p>
      </div>
      <div className="space-y-3 text-sm">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Brief
          </p>
          {p.stage !== "completed" && (
            <button
              type="button"
              onClick={onEdit}
              className="text-sm font-medium text-primary hover:underline"
            >
              Revise brief
            </button>
          )}
        </div>
        <p>
          {teamSize(composition(p.roles))}{" "}
          {teamSize(composition(p.roles)) === 1 ? "person" : "people"} ·{" "}
          {p.location || "Any location"} · {p.start_date ?? "?"} → {p.end_date ?? "?"}
        </p>
        {p.roles.map((r) => (
          <p key={r.role}>
            <span className="font-medium">
              {r.count ?? 1} × {r.role}:
            </span>{" "}
            <span className="text-muted-foreground">
              {r.skills.join(", ") || "no essential skills"}
            </span>
          </p>
        ))}
      </div>
    </section>
  );
}

type Draft = Pick<Project, "name" | "roles" | "location" | "start_date" | "end_date">;
function BriefEditor({
  p,
  onBuild,
  onCancel,
}: {
  p: Project;
  onBuild: (b: Draft) => Promise<void>;
  onCancel: (() => void) | undefined;
}) {
  const [d, setD] = useState<Draft>({
    name: p.name,
    roles: p.roles,
    location: p.location,
    start_date: p.start_date,
    end_date: p.end_date,
  });
  const [busy, setBusy] = useState(false);
  const setRole = (i: number, r: RoleNeed) =>
    setD({ ...d, roles: d.roles.map((x, j) => (j === i ? r : x)) });
  const total = teamSize(composition(d.roles));
  const stated = statedTeamSize(p.description);
  const [splitOk, setSplitOk] = useState(false);
  const needsSplit = stated !== null && stated !== total && !splitOk;
  return (
    <section className="grid gap-8 md:grid-cols-[1fr_1.4fr]">
      <aside className="rounded-2xl bg-muted p-6">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Your words
        </p>
        <p className="mt-2 font-display text-lg leading-relaxed">“{p.description}”</p>
        <p className="mt-4 text-xs text-muted-foreground">
          Check the brief reflects what you meant. Nobody is proposed until you build the proposal.
        </p>
      </aside>
      <div className="space-y-5 rounded-2xl border border-border bg-card p-6">
        <label className="block text-sm font-medium">
          Project name
          <input
            className={`${input} mt-1`}
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block text-sm font-medium">
            Location
            <input
              className={`${input} mt-1`}
              value={d.location}
              onChange={(e) => setD({ ...d, location: e.target.value })}
            />
          </label>
          <label className="block text-sm font-medium">
            Start
            <input
              type="date"
              className={`${input} mt-1`}
              value={d.start_date ?? ""}
              onChange={(e) => setD({ ...d, start_date: e.target.value || null })}
            />
          </label>
          <label className="block text-sm font-medium">
            End
            <input
              type="date"
              className={`${input} mt-1`}
              value={d.end_date ?? ""}
              onChange={(e) => setD({ ...d, end_date: e.target.value || null })}
            />
          </label>
        </div>
        <div>
          <p className="text-sm font-medium">
            Team · {total} {total === 1 ? "person" : "people"}
          </p>
          {stated !== null && stated !== total && (
            <div
              role="status"
              className="mt-2 rounded-xl bg-warning p-3 text-sm text-warning-foreground"
            >
              You asked for {stated} people; the roles below add up to {total}. Set how many people
              each role needs, or confirm this split.
              <label className="mt-2 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={splitOk}
                  onChange={(e) => setSplitOk(e.target.checked)}
                />{" "}
                Use this split ({total} people)
              </label>
            </div>
          )}
          <div className="mt-2 space-y-3">
            {d.roles.map((r, i) => (
              <div key={i} className="rounded-xl border border-border p-4">
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Role"
                    className={input}
                    value={r.role}
                    onChange={(e) => setRole(i, { ...r, role: e.target.value })}
                  >
                    {ROLE_OPTIONS.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-sm">
                    People
                    <input
                      type="number"
                      min={1}
                      max={10}
                      aria-label={`People for ${r.role}`}
                      className={`${input} w-20`}
                      value={r.count ?? 1}
                      onChange={(e) =>
                        setRole(i, {
                          ...r,
                          count: Math.min(10, Math.max(1, Number(e.target.value) || 1)),
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Remove role"
                    onClick={() => setD({ ...d, roles: d.roles.filter((_, j) => j !== i) })}
                    className="rounded-full p-2 text-muted-foreground hover:bg-muted"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Essential skills</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {SKILL_OPTIONS.map((s) => {
                    const on = r.skills.includes(s);
                    return (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setRole(i, {
                            ...r,
                            skills: on ? r.skills.filter((x) => x !== s) : [...r.skills, s],
                          })
                        }
                        className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:border-foreground"}`}
                      >
                        {s}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setD({
                  ...d,
                  roles: [...d.roles, { role: ROLE_OPTIONS[0]!, skills: [], count: 1 }],
                })
              }
              className="text-sm font-medium text-primary hover:underline"
            >
              + Add a role
            </button>
          </div>
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            disabled={busy || !d.roles.length || !d.name.trim() || needsSplit}
            onClick={async () => {
              setBusy(true);
              try {
                await onBuild(d);
              } finally {
                setBusy(false);
              }
            }}
            className={btnPrimary}
          >
            {busy ? "Matching…" : "Build team proposal"}
          </button>
          {onCancel && (
            <button type="button" onClick={onCancel} className={btnGhost}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function Chips({ a }: { a: Assessment }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {a.met.map((m) => (
        <span
          key={m.skill}
          className="inline-flex items-center gap-1 rounded-full bg-success px-2 py-0.5 text-xs text-success-foreground"
        >
          <Check className="h-3 w-3" />
          {m.skill}
        </span>
      ))}
      {a.missing.map((m) => (
        <span
          key={m}
          className="inline-flex items-center gap-1 rounded-full bg-warning px-2 py-0.5 text-xs text-warning-foreground"
        >
          <AlertTriangle className="h-3 w-3" />
          No {m}
        </span>
      ))}
    </div>
  );
}

function EvidenceList({ a, projectNames }: { a: Assessment; projectNames: Map<string, string> }) {
  const items = a.met.flatMap((m) => m.evidence);
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-muted p-4 text-sm">
      {items.map((e) => (
        <blockquote key={e.id}>
          <p className="italic">“{e.quote}”</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {e.skill} ·{" "}
            {e.source === "Wrap-up"
              ? `Confirmed by ${a.employee.name.split(" ")[0]} in a project wrap-up${e.project_id ? ` · ${projectNames.get(e.project_id) ?? "past project"}` : ""}`
              : "From CV"}
          </p>
        </blockquote>
      ))}
      {!items.length && (
        <p className="text-muted-foreground">No work evidence for the required skills.</p>
      )}
      {a.unknowns.length > 0 && (
        <p className="text-xs text-muted-foreground">Unknown: {a.unknowns.join(" · ")}</p>
      )}
    </div>
  );
}

/** Member views + per-seat alternatives for an engine team, re-read on every change (the engine is deterministic). */
function useEngineTeam(p: Project, team: Record<string, string | null> | null) {
  const ids = Object.values(team ?? {});
  const c = composition(p.roles);
  return useQuery({
    queryKey: ["engine-team", c, ids],
    enabled: ids.length > 0 && ids.every(isEngineId),
    queryFn: () => evaluateTeam(c, { team_ids: ids as string[], alternatives_per_slot: 3 }),
  });
}

function Proposal({
  p,
  brief,
  employees,
  evidence,
  projectNames,
  save,
  onApprove,
}: {
  p: Project;
  brief: Brief;
  employees: Employee[];
  evidence: Evidence[];
  projectNames: Map<string, string>;
  save: (patch: Partial<Project>) => Promise<void>;
  onApprove: () => Promise<void>;
}) {
  const [comparing, setComparing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const c = composition(p.roles);
  const slots = slotKeys(c);
  const ranks = useMemo(
    () =>
      Object.fromEntries(p.roles.map((r) => [r.role, rankForRole(r, brief, employees, evidence)])),
    [p.roles, brief, employees, evidence],
  );
  const engine = useEngineTeam(p, p.proposal);
  const prev = p.previous_proposal;
  const changed = prev
    ? slots.filter((s) => prev[s] !== undefined && prev[s] !== p.proposal![s])
    : [];
  useEffect(() => {
    setComparing(null);
  }, [p.proposal]);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const nameOf = (id: string | null | undefined) => (id ? (byId.get(id)?.name ?? id) : "nobody");
  const choose = async (slot: string, id: string) => {
    setComparing(null);
    await save({ proposal: { ...p.proposal!, [slot]: id }, previous_proposal: p.proposal });
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 className="font-display text-2xl">
          Proposed team · {teamSize(c)} {teamSize(c) === 1 ? "person" : "people"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {engine.data?.status === "ok"
            ? `${engine.data.teams_possible} possible teams · ${engine.data.teams_evaluated} evaluated by the engine`
            : "Matched by role, essential skills, dates and location."}
        </p>
      </div>
      {changed.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-secondary px-4 py-3 text-sm text-secondary-foreground animate-in fade-in slide-in-from-top-2">
          <span className="flex-1">
            {changed
              .map((s) => `${s}: ${nameOf(prev![s])} → ${nameOf(p.proposal![s])}`)
              .join(" · ")}
          </span>
          <button
            type="button"
            onClick={() => save({ proposal: prev, previous_proposal: p.proposal })}
            className="inline-flex items-center gap-1 font-medium hover:underline"
          >
            <Undo2 className="h-4 w-4" />
            Undo
          </button>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {slots.map((slot) => {
          const role = slotRole(slot);
          const id = p.proposal![slot] ?? null;
          const isChanged = changed.includes(slot);
          const taken = new Set(
            Object.entries(p.proposal!)
              .filter(([k]) => k !== slot)
              .map(([, v]) => v),
          );
          const list = (ranks[role] ?? []).filter((x) => !taken.has(x.employee.id));
          const a = list.find((x) => x.employee.id === id);
          const m = isEngineId(id)
            ? (engine.data?.current_team as EngineMember[] | undefined)?.find((x) => x.id === id)
            : undefined;
          const alts = ((engine.data?.alternatives ?? []) as EngineAlternative[]).filter(
            (x) => x.replaces === id,
          );
          return (
            <article
              key={slot}
              className={`rounded-2xl border bg-card p-6 transition-all duration-500 ${isChanged ? "border-primary shadow-md ring-4 ring-primary/10" : "border-border"}`}
            >
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {slot}
              </p>
              {isEngineId(id) ? (
                <>
                  <EngineMemberCard
                    id={id!}
                    m={m}
                    loading={engine.isLoading}
                    open={open === slot}
                    highlight={isChanged}
                  />
                  <div className="mt-4 flex gap-4 text-sm font-medium">
                    <button
                      type="button"
                      onClick={() => setOpen(open === slot ? null : slot)}
                      className="text-primary hover:underline"
                    >
                      {open === slot ? "Hide evidence" : "View evidence"}
                    </button>
                    {alts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setComparing(comparing === slot ? null : slot)}
                        className="text-primary hover:underline"
                      >
                        Compare alternatives
                      </button>
                    )}
                  </div>
                  {comparing === slot && (
                    <EngineComparison
                      team={Object.values(p.proposal!) as string[]}
                      leaving={id!}
                      alts={alts}
                      c={c}
                      onChoose={(nid) => choose(slot, nid)}
                      onClose={() => setComparing(null)}
                    />
                  )}
                </>
              ) : a ? (
                <div
                  key={a.employee.id}
                  className="animate-in fade-in slide-in-from-bottom-1 duration-500"
                >
                  <div className="mt-3 flex items-center gap-3">
                    <Avatar
                      initials={a.employee.initials}
                      size="lg"
                      tone={isChanged ? "accent" : "ink"}
                    />
                    <div>
                      <p className="font-display text-xl">{a.employee.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.employee.location} · {a.employee.work_mode} ·{" "}
                        {a.employee.years_experience} yrs
                        {a.employee.leadership ? ` · Leadership ${a.employee.leadership}/5` : ""}
                      </p>
                    </div>
                  </div>
                  <p className="mt-4 text-sm">{reasonFor(a)}</p>
                  <div className="mt-3">
                    <Chips a={a} />
                  </div>
                  {a.availability !== "available" && (
                    <p className="mt-2 text-xs text-warning-foreground">
                      {a.availability === "unknown"
                        ? "Availability unknown — confirm before kickoff."
                        : "Only partly available for these dates."}
                    </p>
                  )}
                  <div className="mt-4 flex gap-4 text-sm font-medium">
                    <button
                      type="button"
                      onClick={() => setOpen(open === slot ? null : slot)}
                      className="text-primary hover:underline"
                    >
                      {open === slot ? "Hide evidence" : "View evidence"}
                    </button>
                    {list.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setComparing(comparing === slot ? null : slot)}
                        className="text-primary hover:underline"
                      >
                        Compare alternatives
                      </button>
                    )}
                  </div>
                  {open === slot && <EvidenceList a={a} projectNames={projectNames} />}
                  {comparing === slot && (
                    <Comparison
                      current={a}
                      others={list.filter((x) => x.employee.id !== a.employee.id)}
                      onChoose={(nid) => choose(slot, nid)}
                      onClose={() => setComparing(null)}
                    />
                  )}
                </div>
              ) : (
                <div className="mt-3 rounded-xl bg-warning p-4 text-sm text-warning-foreground">
                  Nobody left in the pool for this seat. Revise the brief or staff it externally.
                </div>
              )}
            </article>
          );
        })}
      </div>
      <div className="flex justify-end border-t border-border pt-6">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onApprove();
            } finally {
              setBusy(false);
            }
          }}
          className={btnPrimary}
        >
          Approve team
        </button>
      </div>
    </section>
  );
}

function EngineMemberCard({
  id,
  m,
  loading,
  open,
  highlight,
}: {
  id: string;
  m: EngineMember | undefined;
  loading: boolean;
  open: boolean;
  highlight?: boolean;
}) {
  return (
    <div key={id} className="animate-in fade-in slide-in-from-bottom-1 duration-500">
      <div className="mt-3 flex items-center gap-3">
        <Avatar initials={id.slice(-2)} size="lg" tone={highlight ? "accent" : "ink"} />
        <div>
          <p className="font-display text-xl">{m?.name ?? id}</p>
          <p className="text-xs text-muted-foreground">
            {m
              ? `${m.role_category} · ${m.availability.status}`
              : loading
                ? "Loading from the engine…"
                : "Engine unreachable — details unavailable"}
          </p>
        </div>
      </div>
      {m && (
        <>
          <p className="mt-4 text-sm">
            <span className="font-medium">Owns:</span> {m.assigned_responsibility}
          </p>
          {m.pending_point && (
            <p className="mt-2 text-xs text-warning-foreground">Open: {m.pending_point}</p>
          )}
          {open && (
            <div className="mt-3 space-y-2 rounded-xl bg-muted p-4 text-sm">
              {m.evidence.map((e) => (
                <blockquote key={e.field_path}>
                  <p className="italic">“{e.claim}”</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {e.source} · {e.field_path}
                  </p>
                </blockquote>
              ))}
              {!m.evidence.length && (
                <p className="text-muted-foreground">No qualifying evidence.</p>
              )}
              <p className="text-xs text-muted-foreground">
                Unresolved: {m.unresolved_questions.join(" · ")}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Swap preview for one seat: the engine compares the whole team before and after. Nothing is saved until "Choose". */
function EngineComparison({
  team,
  leaving,
  alts,
  c,
  onChoose,
  onClose,
}: {
  team: string[];
  leaving: string;
  alts: EngineAlternative[];
  c: RoleCount[];
  onChoose: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [altId, setAltId] = useState(alts[0]!.id);
  const preview = useQuery({
    queryKey: ["engine-swap", team, leaving, altId],
    queryFn: () => substitute(team, leaving, altId, c),
  });
  const cmp = preview.data?.swap_impact?.comparison;
  const labels = (xs: { label: string }[] | undefined) => (xs ?? []).map((x) => x.label).join(", ");
  return (
    <div className="mt-5 animate-in fade-in slide-in-from-top-2 rounded-xl border border-border bg-background p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">
          Replace {leaving}: what does the whole team gain or give up?
        </p>
        <button
          type="button"
          aria-label="Close comparison"
          onClick={onClose}
          className="rounded-full p-1 hover:bg-muted"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {alts.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setAltId(o.id)}
            className={`rounded-full border px-2.5 py-1 text-xs ${o.id === altId ? "border-primary text-primary" : "border-border"}`}
          >
            {o.name} · {o.short_tag}
          </button>
        ))}
      </div>
      {preview.isLoading && <p className="mt-3 text-sm text-muted-foreground">Comparing teams…</p>}
      {!preview.isLoading && !cmp && (
        <p className="mt-3 text-sm text-warning-foreground">
          The engine could not compare this swap.
        </p>
      )}
      {cmp && (
        <div className="mt-3 space-y-1 text-xs">
          <p>
            Team coverage {cmp.score_before.coverage}/{cmp.score_before.max_coverage} →{" "}
            {cmp.score_after.coverage}/{cmp.score_after.max_coverage}
          </p>
          <p>
            <span className="font-medium text-success-foreground">Team gains:</span>{" "}
            {labels(cmp.gained) || "nothing new"}
          </p>
          <p>
            <span className="font-medium text-warning-foreground">Team gives up:</span>{" "}
            {labels(cmp.lost) || "nothing"}
          </p>
          <p className="text-muted-foreground">Kept by the team: {labels(cmp.retained) || "—"}</p>
        </div>
      )}
      <button
        type="button"
        disabled={!cmp}
        onClick={() => onChoose(altId)}
        className={`${btnPrimary} mt-4`}
      >
        Choose {altId}
      </button>
    </div>
  );
}

function Comparison({
  current,
  others,
  onChoose,
  onClose,
}: {
  current: Assessment;
  others: Assessment[];
  onChoose: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [altId, setAltId] = useState(others[0]!.employee.id);
  const alt = others.find((o) => o.employee.id === altId) ?? others[0];
  if (!alt) return null;
  const { gain, lose } = compare(current, alt);
  const first = alt.employee.name.split(" ")[0];
  return (
    <div className="mt-5 animate-in fade-in slide-in-from-top-2 rounded-xl border border-border bg-background p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">What would I gain, and what would I give up?</p>
        <button
          type="button"
          aria-label="Close comparison"
          onClick={onClose}
          className="rounded-full p-1 hover:bg-muted"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {others.length > 1 && (
        <div className="mt-2 flex gap-2">
          {others.map((o) => (
            <button
              key={o.employee.id}
              type="button"
              onClick={() => setAltId(o.employee.id)}
              className={`rounded-full border px-2.5 py-1 text-xs ${o.employee.id === altId ? "border-primary text-primary" : "border-border"}`}
            >
              {o.employee.name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
        {[current, alt].map((x, i) => (
          <div key={x.employee.id} className={`rounded-lg p-3 ${i ? "bg-secondary" : "bg-muted"}`}>
            <div className="flex items-center gap-2">
              <Avatar initials={x.employee.initials} size="sm" tone={i ? "accent" : "ink"} />
              <span className="font-medium">{x.employee.name}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {i ? "Alternative" : "Current"} · {x.employee.location}
            </p>
            <div className="mt-2">
              <Chips a={x} />
            </div>
            <p className="mt-2 text-xs italic text-muted-foreground">
              {x.met.find((m) => m.evidence.length)?.evidence[0]?.quote ?? x.employee.preference}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
        <p>
          <span className="font-medium text-success-foreground">You gain:</span>{" "}
          {gain.join(", ") || "nothing new"}
        </p>
        <p>
          <span className="font-medium text-warning-foreground">You give up:</span>{" "}
          {lose.join(", ") || "nothing"}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onChoose(alt.employee.id)}
        className={`${btnPrimary} mt-4`}
      >
        Choose {first}
      </button>
    </div>
  );
}

function Approved({
  p,
  brief,
  employees,
  evidence,
}: {
  p: Project;
  brief: Brief;
  employees: Employee[];
  evidence: Evidence[];
}) {
  const team = p.approved_team ?? {};
  const engine = useEngineTeam(p, p.approved_team);
  return (
    <section className="space-y-5">
      <h2 className="font-display text-2xl">Confirmed lineup</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {slotKeys(composition(p.roles)).map((slot) => {
          const id = team[slot];
          const need = p.roles.find((r) => r.role === slotRole(slot));
          const e = employees.find((x) => x.id === id);
          const a = e && need ? rankForRole(need, brief, [e], evidence)[0] : undefined;
          return (
            <article
              key={slot}
              className="animate-in fade-in rounded-2xl border border-border bg-card p-6 duration-700"
            >
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {slot}
              </p>
              {isEngineId(id) ? (
                <EngineMemberCard
                  id={id!}
                  m={(engine.data?.current_team as EngineMember[] | undefined)?.find(
                    (x) => x.id === id,
                  )}
                  loading={engine.isLoading}
                  open={false}
                />
              ) : a ? (
                <>
                  <div className="mt-3 flex items-center gap-3">
                    <Avatar initials={a.employee.initials} size="lg" />
                    <p className="font-display text-xl">{a.employee.name}</p>
                  </div>
                  <div className="mt-3">
                    <Chips a={a} />
                  </div>
                  {(a.missing.length > 0 || a.unknowns.length > 0) && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      Unresolved: {[...a.missing.map((m) => `no ${m}`), ...a.unknowns].join(" · ")}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-3 rounded-xl bg-warning p-3 text-sm text-warning-foreground">
                  Unfilled — gap remains open.
                </p>
              )}
            </article>
          );
        })}
      </div>
      {p.approved_at && (
        <p className="text-xs text-muted-foreground">
          Approved {new Date(p.approved_at).toLocaleString()}
        </p>
      )}
    </section>
  );
}
