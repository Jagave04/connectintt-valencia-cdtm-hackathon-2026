import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { setVoice, useVoice } from "@/lib/voice/store";
import { show_updated_employee_profile } from "@/lib/voice/tools";

const BOXES = [
  { key: "voice_transcript", label: "What I did (literal quote)", rows: 3 },
  { key: "differentiator_notes", label: "New skills & differentiators", rows: 2 },
  { key: "career_preferences", label: "Career preferences · next interests", rows: 2 },
  { key: "work_style_and_constraints", label: "Work style & constraints", rows: 2 },
  { key: "leadership_level", label: "Leadership level", rows: 1 },
] as const;

export function EmployeeVoiceForm({ employeeId }: { employeeId: string }) {
  const voice = useVoice();
  const profile = voice.profiles[employeeId];
  const [values, setValues] = useState<Record<string, string>>({});
  const [filled, setFilled] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const draft = voice.voiceDraft;
  useEffect(() => {
    if (!draft) return;
    setValues((v) => ({ ...v, ...draft.fields }));
    setFilled(new Set(Object.keys(draft.fields)));
    const t = setTimeout(() => setFilled(new Set()), 2500);
    return () => clearTimeout(t);
  }, [draft]);
  const get = (k: string) =>
    values[k] ??
    String(
      (profile as Record<string, unknown> | undefined)?.[k] ??
        profile?.additional_details?.[k] ??
        "",
    );
  async function confirm() {
    setSaving(true);
    try {
      const params: Record<string, unknown> = { employee_id: employeeId };
      for (const b of BOXES) {
        const v = get(b.key).trim();
        if (v) params[b.key] = v;
      }
      await show_updated_employee_profile(params);
      setVoice({ voiceDraft: null });
      setValues({});
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void confirm();
      }}
    >
      {BOXES.map((b) => (
        <label key={b.key} className="block text-sm">
          <span className="flex items-center gap-2 font-medium">
            {b.label}
            {filled.has(b.key) && (
              <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs text-primary">
                Auto-filled by voice
              </span>
            )}
          </span>
          <textarea
            rows={b.rows}
            value={get(b.key)}
            onChange={(e) => setValues((v) => ({ ...v, [b.key]: e.target.value }))}
            className={`mt-1 w-full rounded-lg border bg-card px-3 py-2 text-sm transition-all duration-700 focus-visible:outline-ring ${filled.has(b.key) ? "border-primary ring-2 ring-primary/30 bg-primary/5" : "border-input"}`}
          />
        </label>
      ))}
      <Button type="submit" disabled={saving || BOXES.every((b) => !get(b.key).trim())}>
        {saving ? "Updating…" : "Confirm & Update"}
      </Button>
    </form>
  );
}
