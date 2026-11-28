import { useConversation } from "@11labs/react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { createPortal } from "react-dom";
import { Mic, PhoneOff, Wrench } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getVoice, setVoice, useVoice } from "@/lib/voice/store";
import { hydrateVoice, SAMPLES, TOOLS } from "@/lib/voice/tools";
import { captureMessage } from "@/lib/voice/interview";

const AGENT_ID = import.meta.env["VITE_ELEVENLABS_AGENT_ID"] as string | undefined;
type ToolName = keyof typeof TOOLS;
export function VoiceAgentController() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const targetId =
      pathname === "/projects/new"
        ? "create-project-voice-controls"
        : pathname === "/my-work"
          ? "employee-voice-controls"
          : null;
    if (!targetId) {
      setPortal(null);
      return;
    }
    const sync = () =>
      setPortal((prev) => {
        const t = document.getElementById(targetId);
        return t === prev ? prev : t;
      });
    const observer = new MutationObserver(sync);
    sync();
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pathname]);
  const voice = useVoice();
  const [connecting, setConnecting] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const callStart = useRef<string | null>(null);
  useEffect(() => {
    void hydrateVoice();
  }, []);
  const wrap = useCallback(
    (name: ToolName) => async (params: Record<string, unknown>) => {
      if (name === "show_updated_employee_profile" && window.location.pathname === "/my-work") {
        setVoice({
          voiceDraft: { fields: draftFields(params ?? {}), at: new Date().toISOString() },
          activity: "Enrique filled your profile boxes · review and confirm",
          updatedAt: new Date().toISOString(),
        });
        toast.success("Enrique · profile boxes auto-filled", {
          description: "Review the text, then Confirm & Update.",
        });
        return JSON.stringify({ status: "FILLED_FOR_REVIEW" });
      }
      if (name === "render_match_results") {
        // Return to ElevenLabs at once; results paint in the background and never throw into the call.
        setVoice({ mode: "staff", activity: "Enrique is preparing the team…" });
        void navigate({ to: "/enrique" }).catch(() => {});
        void Promise.resolve()
          .then(() => TOOLS.render_match_results(params ?? {}))
          .then(() => setVoice({ view: "match", updatedAt: new Date().toISOString() }))
          .catch((e) => {
            setVoice({ activity: "The team could not be displayed · please try again" });
            toast.error("Enrique · render_match_results", {
              description: e instanceof Error ? e.message : "Could not update the screen",
            });
          });
        return "Team shown on screen";
      }
      try {
        const out = await TOOLS[name](params ?? {});
        await navigate({ to: "/enrique" });
        return out;
      } catch (e) {
        setVoice({ activity: "The update could not be completed · please try again" });
        toast.error(`Enrique · ${name}`, {
          description: e instanceof Error ? e.message : "Could not update the screen",
        });
        return JSON.stringify({ status: "ERROR", retryable: true });
      }
    },
    [navigate],
  );
  const conversation = useConversation({
    onMessage: captureMessage,
    clientTools: {
      render_match_results: wrap("render_match_results"),
      open_team_event: wrap("open_team_event"),
      populate_pm_feedback: wrap("populate_pm_feedback"),
      show_updated_employee_profile: wrap("show_updated_employee_profile"),
    },
    onConnect: () => setVoice({ activity: "Enrique is connected · live conversation" }),
    onDisconnect: () => {
      setVoice({ activity: "Call ended · results kept" });
      if (window.location.pathname !== "/my-work") return;
      const v = getVoice();
      if (callStart.current && v.voiceDraft && v.voiceDraft.at >= callStart.current) return;
      const said = v.conversation
        .filter(
          (m) => m.source === "user" && (!callStart.current || m.created_at >= callStart.current),
        )
        .map((m) => m.text)
        .join(" ")
        .trim();
      if (said)
        setVoice({
          voiceDraft: {
            fields: { ...v.voiceDraft?.fields, voice_transcript: said },
            at: new Date().toISOString(),
          },
          activity: "Call ended · transcript added to your profile boxes",
        });
    },
    onError: (e: unknown) => {
      setVoice({ activity: "Could not connect to Enrique" });
      toast.error("Enrique call problem", { description: String(e) });
    },
  });
  const connected = conversation.status === "connected";
  const status = !connected ? "Disconnected" : conversation.isSpeaking ? "Speaking" : "Listening";
  async function start() {
    if (!AGENT_ID || connecting || connected) return;
    setConnecting(true);
    callStart.current = new Date().toISOString();
    setVoice({ activity: "Connecting to Enrique · microphone access needed" });
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      const session = conversation.startSession({ agentId: AGENT_ID }).then(async (id) => {
        if (expired) await conversation.endSession();
        return id;
      });
      await Promise.race([
        session,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            reject(
              new Error(
                "ElevenLabs did not connect within 20 seconds. Check the agent availability and try again.",
              ),
            );
          }, 20000);
        }),
      ]);
    } catch (e) {
      setVoice({ activity: "Call not started · audio connection unavailable; please try again" });
      toast.error("Could not start the call", {
        description: e instanceof Error ? e.message : "Microphone permission is needed.",
      });
    } finally {
      if (timer) clearTimeout(timer);
      setConnecting(false);
    }
  }
  const controls = (
    <div className="w-full text-header-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm font-semibold">
          Enrique <span className="font-normal text-header-foreground/70">· Voice assistant</span>
        </span>
        <span className="rounded-md bg-header-muted px-2.5 py-1 text-xs">
          {voice.mode === "employee" ? "Employee Mode" : "Staff / PM Mode"}
        </span>
        <span className="flex items-center gap-1.5 text-xs" aria-live="polite">
          <span
            className={`h-2 w-2 rounded-full ${connected ? "animate-pulse bg-success" : "bg-header-foreground/40"}`}
          />
          {status}
        </span>
        {!AGENT_ID ? (
          <span className="text-xs text-header-foreground/70">
            Voice call off · set VITE_ELEVENLABS_AGENT_ID
          </span>
        ) : connected ? (
          <Button variant="secondary" size="sm" onClick={() => conversation.endSession()}>
            <PhoneOff />
            Hang up
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={start}
            disabled={connecting}
            title="Enrique needs microphone access for the voice call"
          >
            <Mic />
            {connecting ? "Connecting…" : "Talk to Enrique"}
          </Button>
        )}
        {pathname === "/my-work" && (
          <Button
            variant="ghost"
            size="sm"
            className="text-xs hover:bg-header-muted hover:text-header-foreground"
            onClick={() =>
              void wrap("show_updated_employee_profile")({
                ...EMPLOYEE_SAMPLE,
                employee_id: getVoice().activeEmployeeId,
              })
            }
          >
            Simulate Enrique response
          </Button>
        )}
        <div className="relative">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Simulate Tool"
            title="Simulate Tool"
            onClick={() => setSimOpen((v) => !v)}
            className="hover:bg-header-muted hover:text-header-foreground"
          >
            <Wrench />
          </Button>
          {simOpen && (
            <div className="absolute right-0 z-50 mt-2 w-72 max-w-[85vw] rounded-xl border border-border bg-card p-2 text-foreground shadow-lg">
              <p className="px-2 py-1 text-xs text-muted-foreground">
                Tool simulation · local testing
              </p>
              {(Object.keys(TOOLS) as ToolName[]).map((t) => (
                <Button
                  key={t}
                  variant="ghost"
                  className="h-auto w-full justify-start whitespace-normal break-all px-2 py-2 text-left font-mono text-xs"
                  onClick={async () => {
                    setSimOpen(false);
                    await wrap(t)(SAMPLES[t] ?? {});
                  }}
                >
                  {t}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div
        className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-header-border pt-2 text-xs text-header-foreground/75"
        role="status"
      >
        <span>
          {voice.activity}
          {voice.updatedAt && ` · ${new Date(voice.updatedAt).toLocaleTimeString("en-GB")}`}
        </span>
        <span>AI Assistant · Art. 50 EU AI Act</span>
      </div>
      {voice.conversation.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">
            Live conversation · {voice.conversation.length} messages
          </summary>
          <div role="log" aria-live="polite" className="mt-2 max-h-60 space-y-3 overflow-y-auto">
            {voice.conversation.map((m) => (
              <p key={m.id} className="whitespace-pre-wrap break-words">
                <strong>{m.source === "ai" ? "Enrique" : "You"}:</strong> {m.text}
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
  return portal ? createPortal(controls, portal) : controls;
}

const FIELDS = [
  "voice_transcript",
  "differentiator_notes",
  "career_preferences",
  "work_style_and_constraints",
  "leadership_level",
];
function draftFields(params: Record<string, unknown>) {
  return Object.fromEntries(
    FIELDS.filter((k) => params[k] != null && String(params[k]).trim()).map((k) => [
      k,
      String(params[k]),
    ]),
  );
}
const EMPLOYEE_SAMPLE = {
  voice_transcript:
    "On the claims dashboard project I ran the requirements workshops, kept the sprint backlog in order and presented the dashboard demo to the client's claims director.",
  differentiator_notes:
    "Stakeholder facilitation, Power BI dashboards, calming tense client meetings",
  career_preferences:
    "Next I'd like a client-facing delivery lead role, ideally in insurance or banking",
  work_style_and_constraints:
    "Hybrid from Madrid · up to 2 travel days per month · no travel on Fridays",
  leadership_level: "3/5 · led a team of 4 analysts",
};
