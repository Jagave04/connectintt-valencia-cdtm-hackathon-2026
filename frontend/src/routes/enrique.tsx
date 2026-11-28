import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, UserRound, ShieldCheck } from "lucide-react";
import { Shell, input } from "@/components/workspace/Shell";
import { Button } from "@/components/ui/button";
import { useVoice, type VoiceProfile } from "@/lib/voice/store";
import {
  approveFeedback,
  candidateName,
  candidateSkills,
  open_team_event,
  populate_pm_feedback,
  render_match_results,
} from "@/lib/voice/tools";
import { show_updated_employee_profile } from "@/lib/voice/tools";
import {
  InterviewPanel,
  ConversationPanel,
  DetailValue,
} from "@/components/workspace/InterviewPanel";
import { interviewRanking } from "@/lib/voice/interview";

export const Route = createFileRoute("/enrique")({
  head: () => ({
    meta: [
      { title: "Enrique · ConnectiNTT voice workspace" },
      {
        name: "description",
        content:
          "Live team matching, employee voice context and human-approved team validation with Enrique.",
      },
      { property: "og:title", content: "Enrique · ConnectiNTT voice workspace" },
      {
        property: "og:description",
        content:
          "Live team matching, employee voice context and human-approved team validation with Enrique.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EnriquePage,
});
const label = "text-xs font-semibold uppercase tracking-wider text-muted-foreground";
const card = "rounded-2xl border border-border bg-card p-5 sm:p-6";
const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x)))
    : v
      ? [String(v)]
      : [];
const Mock = ({ on }: { on: boolean }) =>
  on ? (
    <span className="rounded-md bg-warning px-2 py-1 text-xs text-warning-foreground">
      Local demo · not saved to server
    </span>
  ) : null;
function EnriquePage() {
  const v = useVoice();
  const [view, setView] = useState(v.view);
  useEffect(() => setView(v.view), [v.view, v.updatedAt]);
  const staff = v.mode !== "employee";
  const tabs = staff
    ? ([
        { id: "match", label: "Team matching", ok: !!v.match },
        { id: "event", label: "Practical validation", ok: !!v.event },
        { id: "feedback", label: "Human approval", ok: !!v.feedback },
      ] as const)
    : ([{ id: "profile", label: "Voice profile", ok: !!v.profile }] as const);
  const visibleView = staff && view === "profile" ? "match" : !staff ? "profile" : view;
  return (
    <Shell>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={label}>{staff ? "Staff / Project Manager" : "Employee"}</p>
          <h1 className="mt-2 font-display text-3xl sm:text-4xl">
            {staff ? "Projects & Validation" : "My Voice Profile"}
          </h1>
        </div>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="h-4 w-4" />
          Human-led decisions
        </span>
      </div>
      <nav className="mt-6 flex flex-wrap gap-2" aria-label="Voice results">
        {tabs.map((t) => (
          <Button
            key={t.id}
            variant={visibleView === t.id ? "default" : "outline"}
            disabled={!t.ok}
            onClick={() => setView(t.id)}
          >
            {t.label}
          </Button>
        ))}
      </nav>
      <div className="mt-8">
        {(!visibleView || !v[visibleView]) && (
          <div className="border-y border-border py-12">
            <UserRound className="mb-4 h-8 w-8 text-muted-foreground" />
            <h2 className="text-xl">
              {staff ? "No team proposal yet" : "Voice interview pending"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {staff
                ? "Project criteria and candidates will appear after a matching request."
                : "Career preferences, work constraints and motivation have not been recorded."}
            </p>
          </div>
        )}
        {visibleView === "match" && v.match && <MatchView m={v.match} />}
        {visibleView === "event" && v.event && <EventView e={v.event} />}
        {visibleView === "feedback" && v.feedback && <FeedbackView f={v.feedback} />}
        {visibleView === "profile" && v.profile && <ProfileView p={v.profile} />}
      </div>
      <details className="mt-8 text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          Call transcript · {v.conversation.length} messages
        </summary>
        <ConversationPanel />
      </details>
    </Shell>
  );
}
function VoiceContext({ profile }: { profile: VoiceProfile | undefined }) {
  return (
    <div className="mt-5 border-t border-border pt-4">
      <span
        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${profile?.interviewed ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground"}`}
      >
        {profile?.interviewed ? (
          <CheckCircle2 className="h-3.5 w-3.5" />
        ) : (
          <UserRound className="h-3.5 w-3.5" />
        )}
        {profile?.interviewed
          ? "Voice interviewed · Extended info"
          : "Official CV only · Voice interview missing"}
      </span>
      {profile?.interviewed ? (
        <>
          <p className="mt-4 text-sm font-semibold">Voice preferences & context</p>
          <dl className="mt-2 space-y-2 text-sm">
            <div>
              <dt className="font-medium">Career preferences</dt>
              <dd className="text-muted-foreground">
                {profile.career_preferences || "Not recorded"}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Work style & constraints</dt>
              <dd className="text-muted-foreground">
                {profile.work_style_and_constraints || "Not recorded"}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Motivation & differentiators</dt>
              <dd className="text-muted-foreground">
                {profile.differentiator_notes || "Not recorded"}
              </dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          Pending: project preferences, work arrangements/restrictions and motivation.
        </p>
      )}
      {profile?.validated_feedback && (
        <p className="mt-4 rounded-lg bg-success p-3 text-sm text-success-foreground">
          Human-validated feedback: {profile.validated_feedback}
        </p>
      )}
      {profile && <InterviewPanel employeeId={profile.employee_id} />}
    </div>
  );
}
function MatchView({ m }: { m: NonNullable<ReturnType<typeof useVoice>["match"]> }) {
  const v = useVoice();
  const [busy, setBusy] = useState(false);
  const cands: any[] = interviewRanking(m.data?.candidates ?? [], m.params, v.profiles, m.mock);
  const selected = cands.filter((c) => c.recommended);
  const roles = [...new Set(cands.map((c) => c.role))];
  const criteria = [
    ["Project / implied sector", m.params["project_description"]],
    [
      "Roles",
      Array.isArray(m.params["roles"])
        ? m.params["roles"]
            .map((r: any) => (typeof r === "string" ? r : `${r.count ?? 1} × ${r.role}`))
            .join(" · ")
        : m.params["roles"],
    ],
    ["Team size", m.params["team_size"] ?? m.data?.team_size],
    ["Required availability · hard filter", m.params["required_availability"]],
    [
      "Minimum experience · hard filter",
      m.params["min_years_experience"] != null ? `${m.params["min_years_experience"]} years` : null,
    ],
    ["Location · hard filter", m.params["location_filter"]],
    ["Essential skills", list(m.params["required_skills"]).join(", ")],
    ["Desirable skills · not essential", list(m.params["desirable_skills"]).join(", ")],
  ];
  return (
    <section className="space-y-8">
      <div className="border-y border-border py-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl">Considerations applied</h2>
          <Mock on={m.mock} />
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {criteria.map(([title, value]) => (
            <div key={String(title)}>
              <dt className={label}>{title}</dt>
              <dd className="mt-1 text-sm">{String(value || "Not specified")}</dd>
            </div>
          ))}
        </dl>
      </div>
      {m.data?.status === "composition_required" && (
        <div className="space-y-3">
          <p className="font-medium">Confirm the role split for {m.data.team_size} people.</p>
          <div className="flex flex-wrap gap-2">
            {(m.data.options ?? []).map((o: { role: string; count: number }[]) => (
              <Button
                key={JSON.stringify(o)}
                variant="outline"
                onClick={() =>
                  render_match_results({
                    ...m.params,
                    roles: o,
                    team_size: o.reduce((n, r) => n + r.count, 0),
                  })
                }
              >
                {o.map((r) => `${r.count} ${r.role}`).join(" + ")}
              </Button>
            ))}
          </div>
        </div>
      )}
      {m.data?.status === "gap" && (
        <p role="alert" className="rounded-xl bg-warning p-4 text-sm text-warning-foreground">
          {m.data.message}
        </p>
      )}
      <h2 className="text-2xl">
        Selected profiles{" "}
        <span className="text-base font-normal text-muted-foreground">
          · {selected.length} selected
        </span>
      </h2>
      {roles.map((role) => (
        <div key={role}>
          <p className={label}>{role}</p>
          <div className="mt-3 grid items-start gap-4 md:grid-cols-2">
            {cands
              .filter((c) => c.role === role)
              .map((c) => {
                const profile = v.profiles[c.employee_id];
                const cv = profile?.official_cv ?? c.official_cv;
                const fullName = candidateName(c) || candidateName(cv) || c.name || c.employee_id;
                const personSkills = candidateSkills(c).length
                  ? candidateSkills(c)
                  : candidateSkills(cv);
                const personRole = cv?.role ?? c.role_category ?? c.role ?? "Team member";
                return (
                  <article
                    key={`${role}-${c.employee_id}-${c.rank}`}
                    className={`${card} ${c.recommended ? "border-primary" : ""}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-display text-xl leading-tight">
                          #{c.rank} {fullName}
                        </h3>
                        <p className="mt-1 text-sm text-muted-foreground">{personRole}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {personSkills.length ? (
                            personSkills.map((s) => (
                              <span
                                key={s}
                                className="rounded-md bg-secondary px-2 py-1 text-xs font-medium text-secondary-foreground"
                              >
                                {s}
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              No verified skills supplied in this profile
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`rounded-md px-2 py-1 text-xs ${c.recommended ? "bg-secondary text-secondary-foreground" : "bg-muted text-muted-foreground"}`}
                      >
                        {c.recommended ? "Selected" : "Alternative"}
                      </span>
                    </div>
                    {c.why && (
                      <div className="mt-3 text-sm text-muted-foreground">
                        <DetailValue value={c.why} />
                      </div>
                    )}
                    <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                      {[
                        ["Role", cv?.role ?? c.role_category ?? c.role],
                        ["Department / area", c.department ?? c.area ?? cv?.department ?? cv?.area],
                        ["Location", c.location ?? cv?.location],
                        ["Work arrangement", c.work_mode ?? cv?.work_mode],
                        ["Availability", profile?.status ?? c.availability],
                        [
                          "Availability dates",
                          cv?.available_from
                            ? `${cv.available_from} → ${cv.available_to ?? "Not supplied"}`
                            : null,
                        ],
                        ["Technical fit · raw score", c.score ?? c.fit_score ?? c.match_score],
                        ["Experience · years", cv?.years_experience ?? c.years_experience],
                      ].map(([title, value]) => (
                        <div key={String(title)}>
                          <dt className="font-medium">{title}</dt>
                          <dd className="text-muted-foreground">
                            <DetailValue value={value} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <p className={`${label} mt-5`}>Official CV</p>
                    <p className="mt-1 text-sm">
                      {list(cv?.skills ?? c.skills ?? c.capabilities).join(" · ") ||
                        "Official skills not supplied"}
                    </p>
                    <dl className="mt-4 space-y-3 text-sm">
                      {[
                        ["Strengths", c.strengths],
                        [
                          "Semantic bridges · employee language → project requirement",
                          c.semantic_bridges,
                        ],
                        ["Evidence", c.evidence],
                        ["Gaps", c.gaps],
                        ["Risks", c.risks],
                      ].map(([title, value]) => (
                        <div key={String(title)}>
                          <dt className="font-medium">{title}</dt>
                          <dd className="text-muted-foreground">
                            <DetailValue value={value} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {c.tie_break && (
                      <section className="mt-5 rounded-lg border border-border bg-secondary p-3 text-sm text-secondary-foreground">
                        <p className="font-semibold">
                          {c.tie_break.decisive
                            ? "Voice interview tie-break"
                            : "Similar CV fit · interview tie-break pending"}
                        </p>
                        <p className="mt-2">
                          Similar profiles: {c.tie_break.similar_names.join(" · ")}
                        </p>
                        <p className="mt-1">
                          Technical scores within 1 point; official CV unchanged.
                        </p>
                        {c.tie_break.decisive && (
                          <p className="mt-2">
                            {c.tie_break.winner_id === c.employee_id
                              ? "Interview preference supports this profile."
                              : "Interview preference supports the other profile."}
                            {c.tie_break.advisory && " Advisory only · server selection preserved."}
                          </p>
                        )}
                        <ul className="mt-2 space-y-2">
                          {c.tie_break.reasons.map((reason: string) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                        {c.tie_break.missing_names.length > 0 && (
                          <p className="mt-2">
                            Missing answers: {c.tie_break.missing_names.join(" · ")}. No
                            interview-based winner confirmed.
                          </p>
                        )}
                        {!c.tie_break.decisive && !c.tie_break.missing_names.length && (
                          <p className="mt-2">No decisive difference in the recorded answers.</p>
                        )}
                      </section>
                    )}
                    <details className="mt-4 text-sm">
                      <summary className="cursor-pointer font-medium">
                        All supplied profile & matching details
                      </summary>
                      <div className="mt-3">
                        <DetailValue
                          value={{
                            ...c,
                            official_cv: cv,
                            interview_fit: undefined,
                            tie_break: undefined,
                          }}
                        />
                      </div>
                    </details>
                    <VoiceContext profile={profile} />
                    {!profile && <InterviewPanel employeeId={c.employee_id} />}
                    <Button
                      className="mt-4"
                      variant="outline"
                      onClick={() =>
                        show_updated_employee_profile({
                          employee_id: c.employee_id,
                          name: fullName,
                        })
                      }
                    >
                      Interview {fullName}
                    </Button>
                  </article>
                );
              })}
          </div>
        </div>
      ))}
      {!!selected.length && (
        <Button
          disabled={busy || m.data.status === "gap"}
          onClick={async () => {
            setBusy(true);
            try {
              await open_team_event({
                match_id: m.data.match_id,
                selected_employee_ids: selected.map((c) => c.employee_id),
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          Practical team validation <ArrowRight />
        </Button>
      )}
      {m.data?.match_id && (
        <p className="break-all text-xs text-muted-foreground">Reference: {m.data.match_id}</p>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Complete matching response</summary>
        <div className="mt-3">
          <DetailValue value={m.data} />
        </div>
      </details>
    </section>
  );
}
function EventView({ e }: { e: NonNullable<ReturnType<typeof useVoice>["event"]> }) {
  const d = e.data ?? {};
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl">{d.title ?? "Team validation"}</h2>
        <Mock on={e.mock} />
      </div>
      <div className="border-y border-border py-6">
        <p className={label}>Practical challenge</p>
        <p className="mt-2">{d.challenge ?? "Challenge not supplied"}</p>
        <p className={`${label} mt-6`}>Evaluation criteria</p>
        <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
          {list(d.criteria).map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <p className="mt-5 text-sm text-muted-foreground">
          Team: {list(d.selected_employee_ids).join(" · ")}
        </p>
      </div>
      <label className="block text-sm font-medium">
        PM observations
        <textarea
          className={`${input} mt-2`}
          rows={4}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
        />
      </label>
      <Button
        disabled={busy || !feedback.trim()}
        onClick={async () => {
          setBusy(true);
          try {
            await populate_pm_feedback({
              event_id: d.event_id,
              pm_feedback_text: feedback,
              member_adjustments: list(d.selected_employee_ids).map((employee_id) => ({
                employee_id,
                change: feedback,
              })),
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        Review feedback <ArrowRight />
      </Button>
      <p className="break-all text-xs text-muted-foreground">Reference: {d.event_id}</p>
      <details className="text-sm">
        <summary className="cursor-pointer">Complete validation response</summary>
        <DetailValue value={d} />
      </details>
    </section>
  );
}
function FeedbackView({ f }: { f: NonNullable<ReturnType<typeof useVoice>["feedback"]> }) {
  const [text, setText] = useState(String(f.params["pm_feedback_text"] ?? ""));
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(String(f.params["pm_feedback_text"] ?? "")), [f.params]);
  const adj: any[] = Array.isArray(f.params["member_adjustments"])
    ? f.params["member_adjustments"]
    : [];
  return (
    <section className="space-y-6">
      <h2 className="text-2xl">Feedback · Before vs. After</h2>
      <p className="text-sm text-muted-foreground">
        {f.approved
          ? "Human confirmation recorded."
          : "Proposed changes · profiles remain unchanged until approval."}
      </p>
      {f.result && (
        <details className="text-sm">
          <summary className="cursor-pointer">Complete feedback response</summary>
          <DetailValue value={f.result} />
        </details>
      )}
      <label className="block text-sm font-medium">
        PM feedback
        <textarea
          rows={3}
          className={`${input} mt-2`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={f.approved}
        />
      </label>
      <div className="grid gap-4 md:grid-cols-2">
        {adj.map((a, i) => (
          <article key={`${a.employee_id}-${i}`} className={card}>
            <h3>{a.name ?? a.employee_id ?? `Member ${i + 1}`}</h3>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <p className={label}>Before</p>
                <p className="mt-2 text-sm">{list(a.before).join(" · ")}</p>
              </div>
              <div className="border-l border-border pl-4">
                <p className={label}>{f.approved ? "After · approved" : "After · proposed"}</p>
                <p className="mt-2 text-sm">{list(a.change ?? a.after).join(" · ")}</p>
              </div>
            </div>
          </article>
        ))}
      </div>
      {f.approved ? (
        <p role="status" className="rounded-xl bg-success p-4 text-sm text-success-foreground">
          Approved by a person ·{" "}
          {f.result?.mock
            ? "Profiles updated in this session; server unavailable."
            : "Profiles updated on the server."}
        </p>
      ) : (
        <Button
          disabled={busy || !text.trim() || !adj.length}
          onClick={async () => {
            setBusy(true);
            try {
              await approveFeedback({ ...f.params, pm_feedback_text: text });
            } finally {
              setBusy(false);
            }
          }}
        >
          <CheckCircle2 />
          Approve & Update Profiles
        </Button>
      )}
    </section>
  );
}
function ProfileView({ p }: { p: NonNullable<ReturnType<typeof useVoice>["profile"]> }) {
  const v = useVoice();
  const d: VoiceProfile = v.profiles[p.data.employee_id] ?? p.data;
  const cv = d.official_cv;
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl">{d.name}</h2>
        <Mock on={p.mock} />
        <span className="rounded-md bg-success px-2 py-1 text-xs text-success-foreground">
          {d.status}
        </span>
      </div>
      <div className="grid gap-8 md:grid-cols-2">
        <div className="border-y border-border py-6">
          <h3>Official CV</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {cv
              ? `${cv.role} · ${cv.years_experience} years · ${cv.location}`
              : "Official CV not available"}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {list(cv?.skills).map((s) => (
              <span key={s} className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                {s}
              </span>
            ))}
          </div>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer">Complete official CV</summary>
            <DetailValue value={cv} />
          </details>
        </div>
        <div>
          <span className={label}>Interview context · separate from official CV</span>
          <InterviewPanel key={d.employee_id} employeeId={d.employee_id} editable />
          {d.voice_transcript && (
            <blockquote className="mt-5 whitespace-pre-wrap border-l-2 border-primary pl-4 text-sm italic text-muted-foreground">
              “{d.voice_transcript}”
            </blockquote>
          )}
        </div>
      </div>
    </section>
  );
}
