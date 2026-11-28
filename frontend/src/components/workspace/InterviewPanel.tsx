import { useState } from "react";
import { CheckCircle2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVoice } from "@/lib/voice/store";
import { answerInterview, QUESTIONS } from "@/lib/voice/interview";

export function DetailValue({ value }: { value: unknown }) {
  if (value == null || value === "")
    return <span className="text-muted-foreground">Not supplied</span>;
  if (Array.isArray(value))
    return value.length ? (
      <ul className="space-y-1">
        {value.map((v, i) => (
          <li key={i}>
            <DetailValue value={v} />
          </li>
        ))}
      </ul>
    ) : (
      <span className="text-muted-foreground">None reported</span>
    );
  if (typeof value === "object")
    return (
      <dl className="space-y-2">
        {Object.entries(value).map(([k, v]) => (
          <div key={k}>
            <dt className="font-medium">{k.replaceAll("_", " ")}</dt>
            <dd className="pl-3 text-muted-foreground">
              <DetailValue value={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return <span className="whitespace-pre-wrap break-words">{String(value)}</span>;
}
export function InterviewPanel({
  employeeId,
  editable = false,
}: {
  employeeId: string;
  editable?: boolean;
}) {
  const voice = useVoice();
  const profile = voice.profiles[employeeId];
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const pending = voice.pendingQuestion?.employee_id === employeeId ? voice.pendingQuestion : null;
  return (
    <section className="mt-5 border-t border-border pt-4" aria-label="Employee interview">
      <h3 className="text-sm font-semibold">Interview questions & answers</h3>
      <div className="mt-3 space-y-5">
        {QUESTIONS.map((q) => {
          const recorded = profile?.answers?.[q.key];
          const answer = recorded?.answer ?? profile?.[q.key];
          const question =
            pending?.key === q.key ? pending.question : (recorded?.question ?? q.question);
          return (
            <div key={q.key}>
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium">{question}</p>
                <span
                  className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs ${answer ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground"}`}
                >
                  {answer && <CheckCircle2 className="h-3 w-3" />}
                  {answer ? "Completed" : pending?.key === q.key ? "Listening" : "Pending"}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                {answer || "No answer recorded"}
              </p>
              {recorded && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {recorded.source === "voice"
                    ? "Voice response"
                    : recorded.source === "text"
                      ? "Written response"
                      : "Profile update"}{" "}
                  · {new Date(recorded.updated_at).toLocaleTimeString("en-GB")}
                </p>
              )}
              {editable && (
                <form
                  className="mt-2 flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    answerInterview(employeeId, q.key, drafts[q.key] ?? "", "text", question);
                    setDrafts((d) => ({ ...d, [q.key]: "" }));
                  }}
                >
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">Answer: {q.question}</span>
                    <textarea
                      aria-label={`Answer: ${q.question}`}
                      rows={2}
                      className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm focus-visible:outline-ring"
                      value={drafts[q.key] ?? ""}
                      onChange={(e) => setDrafts((d) => ({ ...d, [q.key]: e.target.value }))}
                    />
                  </label>
                  <Button
                    type="submit"
                    size="icon"
                    title="Save answer"
                    aria-label={`Save ${q.key} answer`}
                    disabled={!drafts[q.key]?.trim()}
                  >
                    <Send />
                  </Button>
                </form>
              )}
            </div>
          );
        })}
      </div>
      {profile?.additional_details && Object.keys(profile.additional_details).length > 0 && (
        <div className="mt-4 text-sm">
          <h4 className="font-medium">Additional interview context</h4>
          <DetailValue value={profile.additional_details} />
        </div>
      )}
    </section>
  );
}
export function ConversationPanel() {
  const voice = useVoice();
  const entries =
    voice.mode === "employee"
      ? voice.conversation.filter((m) => m.employee_id === voice.activeEmployeeId)
      : voice.conversation;
  return (
    <section className="mt-6 border-y border-border py-5" aria-label="Enrique conversation">
      <h2 className="text-lg font-semibold">Conversation with Enrique</h2>
      <div
        className="mt-3 max-h-80 space-y-4 overflow-y-auto"
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {entries.length ? (
          entries.map((m) => (
            <div key={m.id} className="border-l-2 border-primary pl-3">
              <p className="text-xs font-semibold text-muted-foreground">
                {m.source === "ai"
                  ? "Enrique"
                  : (voice.profiles[m.employee_id ?? ""]?.name ?? "You")}{" "}
                · {new Date(m.created_at).toLocaleTimeString("en-GB")}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.text}</p>
            </div>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">No conversation recorded yet.</p>
        )}
      </div>
    </section>
  );
}
