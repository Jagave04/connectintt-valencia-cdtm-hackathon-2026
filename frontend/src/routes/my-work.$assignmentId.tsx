import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Loading, Shell, btnGhost, btnPrimary, input } from "@/components/workspace/Shell";
import { assignmentsQuery, projectsQuery, saveWrapUp, wrapUpsQuery } from "@/lib/workspace/api";
import { SKILL_OPTIONS } from "@/lib/workspace/brief";
import { extractSkills } from "@/lib/workspace/matching";

export const Route = createFileRoute("/my-work/$assignmentId")({
  head: () => ({
    meta: [
      { title: "Project wrap-up — ConnectiNTT" },
      {
        name: "description",
        content: "Two questions about what you did and what you'd like to do again.",
      },
      { property: "og:title", content: "Project wrap-up — ConnectiNTT" },
      {
        property: "og:description",
        content: "Two questions about what you did and what you'd like to do again.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WrapUpPage,
});

function WrapUpPage() {
  const { assignmentId } = Route.useParams();
  const assignments = useQuery(assignmentsQuery);
  const projects = useQuery(projectsQuery);
  const wraps = useQuery(wrapUpsQuery);
  const a = assignments.data?.find((x) => x.id === assignmentId);
  const p = projects.data?.find((x) => x.id === a?.project_id);
  const existing = wraps.data?.find((w) => w.assignment_id === assignmentId);
  const [contribution, setContribution] = useState("");
  const [again, setAgain] = useState("");
  const [review, setReview] = useState<{ quote: string; skills: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  if (assignments.isPending || wraps.isPending)
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  if (!a)
    return (
      <Shell>
        <p role="alert">Assignment not found.</p>
      </Shell>
    );

  return (
    <Shell>
      <Link
        to="/my-work"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> My work
      </Link>
      <h1 className="mt-4 font-display text-4xl tracking-tight">{p?.name ?? "Project"} wrap-up</h1>
      <p className="mt-1 text-muted-foreground">
        {a.role} · Two short questions. Nothing is saved until you confirm it.
      </p>
      {existing ? (
        <div className="mt-8 rounded-2xl bg-success p-6 text-success-foreground">
          <p className="font-medium">Added to your profile.</p>
          <p className="mt-2 text-sm">“{existing.contribution}”</p>
        </div>
      ) : !review ? (
        <div className="mt-8 max-w-2xl space-y-6">
          <label className="block">
            <span className="font-display text-xl">What did you personally contribute?</span>
            <textarea
              rows={4}
              className={`${input} mt-2`}
              value={contribution}
              onChange={(e) => setContribution(e.target.value)}
              placeholder="e.g. I ran the requirements workshops and coordinated sprint planning with the client…"
            />
          </label>
          <label className="block">
            <span className="font-display text-xl">What would you like to do again?</span>
            <textarea
              rows={3}
              className={`${input} mt-2`}
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              placeholder="e.g. Own delivery priorities with the client"
            />
          </label>
          <div className="flex gap-3">
            <button
              type="button"
              disabled={!contribution.trim()}
              onClick={() =>
                setReview({
                  quote: contribution.trim(),
                  skills: extractSkills(`${contribution} ${again}`),
                })
              }
              className={btnPrimary}
            >
              Review what will be saved
            </button>
            <button
              type="button"
              onClick={() => {
                setContribution(
                  "I ran the requirements workshops with the claims team and coordinated sprint planning, owning delivery priorities with the client.",
                );
                setAgain("Leading delivery with the client");
              }}
              className={btnGhost}
            >
              Try an example
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-8 max-w-2xl space-y-5 rounded-2xl border border-border bg-card p-6 animate-in fade-in">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            This will be added to your profile
          </p>
          <label className="block text-sm font-medium">
            Evidence quote
            <textarea
              rows={3}
              className={`${input} mt-1`}
              value={review.quote}
              onChange={(e) => setReview({ ...review, quote: e.target.value })}
            />
          </label>
          <div>
            <p className="text-sm font-medium">Skills this shows</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SKILL_OPTIONS.map((s) => {
                const on = review.skills.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setReview({
                        ...review,
                        skills: on ? review.skills.filter((x) => x !== s) : [...review.skills, s],
                      })
                    }
                    className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            Next time: {again || "—"} · Linked to {p?.name}
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              disabled={busy || !review.skills.length || !review.quote.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await saveWrapUp(a, contribution, again, review.skills, review.quote);
                  await qc.invalidateQueries();
                  navigate({ to: "/my-work" });
                } finally {
                  setBusy(false);
                }
              }}
              className={btnPrimary}
            >
              Add to my profile
            </button>
            <button type="button" onClick={() => setReview(null)} className={btnGhost}>
              Back
            </button>
          </div>
        </div>
      )}
    </Shell>
  );
}
