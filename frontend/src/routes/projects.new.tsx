import { useQueryClient } from "@tanstack/react-query";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Shell } from "@/components/workspace/Shell";
import { PERSONAS, createProject } from "@/lib/workspace/api";
import { draftBrief } from "@/lib/workspace/brief";
import { setVoice } from "@/lib/voice/store";

export const Route = createFileRoute("/projects/new")({
  head: () => ({
    meta: [
      { title: "New project — ConnectiNTT" },
      {
        name: "description",
        content: "Describe what you want to deliver and turn it into a staffing brief.",
      },
      { property: "og:title", content: "New project — ConnectiNTT" },
      {
        property: "og:description",
        content: "Describe what you want to deliver and turn it into a staffing brief.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NewProject,
});

const EXAMPLE =
  "We need to deliver an insurance claims dashboard for a client in Madrid. A business analyst should run requirements with the claims team and a data engineer should build the Python/SQL pipeline. February to June 2026.";

function NewProject() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setVoice({ creatingProject: true });
    return () => setVoice({ creatingProject: false });
  }, []);
  const navigate = useNavigate();
  const qc = useQueryClient();
  async function submit() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const draft = {
        ...draftBrief(text),
        owner: PERSONAS.manager.name,
        description: text.trim(),
        stage: "brief" as const,
      };
      const p = createProject(draft);
      await qc.invalidateQueries();
      navigate({ to: "/projects/$id", params: { id: p.id } });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell>
      <div className="mx-auto max-w-2xl py-8">
        <h1 className="font-display text-4xl tracking-tight">What are you trying to deliver?</h1>
        <p className="mt-3 text-muted-foreground">
          Describe it in your own words. We’ll draft a brief you can check before anyone is
          proposed.
        </p>
        <section className="mt-8 rounded-lg bg-header p-5" aria-label="Enrique project call">
          <ClientOnly>
            <div id="create-project-voice-controls" />
          </ClientOnly>
        </section>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          placeholder="e.g. A pricing dashboard for our motor insurance team…"
          className="mt-8 w-full rounded-2xl border border-input bg-card p-5 text-base leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
          aria-label="Project description"
        />
        <div className="mt-4 flex flex-wrap gap-3">
          <Button type="button" onClick={submit} disabled={!text.trim() || busy}>
            {busy ? "Drafting…" : "Draft the brief"}
          </Button>
          <Button type="button" variant="outline" onClick={() => setText(EXAMPLE)}>
            Try an example
          </Button>
        </div>
      </div>
    </Shell>
  );
}
