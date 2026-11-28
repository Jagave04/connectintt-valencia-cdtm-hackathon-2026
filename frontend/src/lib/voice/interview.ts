import {
  getVoice,
  saveVoiceProfile,
  setVoice,
  type InterviewKey,
  type VoiceProfile,
} from "./store";

export const QUESTIONS: { key: InterviewKey; question: string }[] = [
  {
    key: "career_preferences",
    question: "Which project, sector or role would you like to work in?",
  },
  {
    key: "work_style_and_constraints",
    question: "What work arrangement, availability or restrictions should we consider?",
  },
  {
    key: "differentiator_notes",
    question: "What motivates you, and what relevant context is missing from your CV?",
  },
];
export function questionKey(text: string): InterviewKey | null {
  if (!/[?¿]/.test(text)) return null;
  if (
    /modalidad|restric|disponib|remot|hybrid|híbr|work arrangement|availability|constraint/i.test(
      text,
    )
  )
    return "work_style_and_constraints";
  if (/motiva|context|diferenc|differentiat/i.test(text)) return "differentiator_notes";
  if (/prefer|sector|proyecto|project|role|rol\b/i.test(text)) return "career_preferences";
  return null;
}
export function answerInterview(
  id: string,
  key: InterviewKey,
  answer: string,
  source: "voice" | "text" = "text",
  question?: string,
) {
  if (!answer.trim()) return;
  const previous = getVoice().profiles[id];
  const candidate = getVoice().match?.data?.candidates?.find((c: any) => c.employee_id === id);
  const now = new Date().toISOString();
  saveVoiceProfile({
    employee_id: id,
    name: candidate?.name ?? id,
    status: "AVAILABLE",
    official_cv: candidate?.official_cv ?? null,
    career_preferences: "",
    work_style_and_constraints: "",
    differentiator_notes: "",
    voice_transcript: "",
    ...previous,
    [key]: answer.trim(),
    interviewed: true,
    updated_at: now,
    answers: {
      ...previous?.answers,
      [key]: {
        question: question ?? QUESTIONS.find((q) => q.key === key)?.question ?? key,
        answer: answer.trim(),
        source,
        updated_at: now,
      },
    },
  });
  setVoice({ updatedAt: now });
}
export function captureMessage(message: { source?: string; message?: string; text?: string }) {
  const text = message.message ?? message.text;
  if (!text?.trim()) return;
  const v = getVoice();
  const source = message.source === "user" ? "user" : "ai";
  const id = v.mode === "employee" ? v.activeEmployeeId : null;
  const now = new Date().toISOString();
  setVoice({
    conversation: [
      ...v.conversation,
      { id: crypto.randomUUID(), source, text, employee_id: id, created_at: now },
    ],
    updatedAt: now,
  });
  if (source === "ai" && id) {
    const key = questionKey(text);
    // Ambiguous follow-ups remain in the transcript; never guess which CV field they change.
    setVoice({ pendingQuestion: key ? { employee_id: id, key, question: text } : null });
  } else if (source === "user" && id && v.pendingQuestion?.employee_id === id) {
    answerInterview(id, v.pendingQuestion.key, text, "voice", v.pendingQuestion.question);
    setVoice({ pendingQuestion: null });
  }
}

const tokens = (s: string) =>
  [
    ...new Set(
      s
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .match(/[a-z]{4,}/g) ?? [],
    ),
  ].filter(
    (w) =>
      ![
        "with",
        "from",
        "that",
        "this",
        "para",
        "como",
        "project",
        "proyecto",
        "work",
        "trabajo",
        "would",
        "want",
      ].includes(w),
  );
export function interviewFit(profile: VoiceProfile | undefined, params: Record<string, unknown>) {
  if (!profile)
    return { score: 0, reasons: [] as string[], missing: QUESTIONS.map((q) => q.question) };
  const project =
    String(params["project_description"] ?? "") + " " + JSON.stringify(params["roles"] ?? []);
  const targets: Record<InterviewKey, string> = {
    career_preferences: project,
    work_style_and_constraints: [
      params["work_mode"],
      params["location_filter"],
      params["required_availability"],
    ]
      .filter(Boolean)
      .join(" "),
    differentiator_notes: project,
  };
  const reasons: string[] = [];
  for (const q of QUESTIONS) {
    const answer = profile[q.key];
    // Negative or conditional statements require human review, not an automatic preference bonus.
    if (/\b(no|not|never|avoid|except|cannot|can't|sin|prefiero no)\b/i.test(answer)) continue;
    const matches = tokens(targets[q.key]).filter((t) => tokens(answer).includes(t));
    if (matches.length)
      reasons.push(
        `${q.key === "career_preferences" ? "Project / role affinity" : q.key === "work_style_and_constraints" ? "Work arrangement / availability affinity" : "Relevant motivation / context"}: ${matches.join(", ")} — “${answer}”`,
      );
  }
  return {
    score: reasons.length,
    reasons,
    missing: QUESTIONS.filter((q) => !profile[q.key]?.trim()).map((q) => q.question),
  };
}
// Scores are raw rule-engine points: one technical skill is 10 points; near-equal means within 1 point.
export const SIMILAR_SCORE_MARGIN = 1;
export function interviewRanking(
  candidates: any[],
  params: Record<string, unknown>,
  profiles: Record<string, VoiceProfile>,
  local: boolean,
) {
  const selectedIds = new Set<string>();
  return [...new Set(candidates.map((c) => c.role))].flatMap((role) => {
    const group = candidates
      .filter((c) => c.role === role)
      .map((c) => ({ ...c, interview_fit: interviewFit(profiles[c.employee_id], params) }));
    const scored = group.filter(
      (c) =>
        (!local || !selectedIds.has(c.employee_id)) &&
        typeof c.score === "number" &&
        Number.isFinite(c.score),
    );
    const best = Math.max(...scored.map((c) => c.score));
    const peers = scored.filter((c) => best - c.score <= SIMILAR_SCORE_MARGIN);
    const sorted = [...peers].sort(
      (a, b) => b.interview_fit.score - a.interview_fit.score || b.score - a.score,
    );
    const winner = sorted[0];
    const runner = sorted[1];
    const complete = peers.every((c) => !c.interview_fit.missing.length);
    const decisive =
      complete && winner && runner && winner.interview_fit.score > runner.interview_fit.score;
    const order =
      local && decisive ? [...sorted, ...group.filter((c) => !peers.includes(c))] : group;
    const chosen = local
      ? (order.find((c) => c.recommended && !selectedIds.has(c.employee_id)) ??
        order.find((c) => !selectedIds.has(c.employee_id)))
      : undefined;
    const winnerId = local && decisive ? winner.employee_id : chosen?.employee_id;
    if (winnerId) selectedIds.add(winnerId);
    return order.map((c, i) => ({
      ...c,
      ...(local && decisive ? { rank: i + 1, recommended: i === 0 } : {}),
      ...(local ? { recommended: c.employee_id === winnerId } : {}),
      tie_break:
        peers.length > 1 && peers.includes(c)
          ? {
              decisive: Boolean(decisive),
              winner_id: decisive ? winner.employee_id : null,
              similar_names: peers
                .filter((p) => p.employee_id !== c.employee_id)
                .map((p) => p.name),
              missing_names: peers.filter((p) => p.interview_fit.missing.length).map((p) => p.name),
              reasons: decisive ? winner.interview_fit.reasons : c.interview_fit.reasons,
              advisory: !local,
            }
          : null,
    }));
  });
}
