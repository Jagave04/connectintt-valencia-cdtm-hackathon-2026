import { beforeEach, describe, expect, it } from "vitest";
import { answerInterview, captureMessage, interviewRanking } from "@/lib/voice/interview";
import { getVoice, saveVoiceProfile, setVoice, type VoiceProfile } from "@/lib/voice/store";

const profile = (id: string, preferences: string): VoiceProfile => ({
  employee_id: id,
  name: id,
  status: "AVAILABLE",
  official_cv: {
    id,
    name: id,
    initials: id,
    role: "Business Analyst",
    skills: ["SQL"],
    location: "Madrid",
    work_mode: "Hybrid",
    years_experience: 5,
    leadership: 3,
    available_from: null,
    available_to: null,
    preference: "",
  },
  interviewed: true,
  career_preferences: preferences,
  work_style_and_constraints: "Hybrid Madrid",
  differentiator_notes: "Client collaboration",
  voice_transcript: "",
  updated_at: "2026-11-21",
});
const candidates = [
  {
    employee_id: "a",
    name: "A",
    role: "Business Analyst",
    score: 17.4,
    recommended: true,
    rank: 1,
  },
  {
    employee_id: "b",
    name: "B",
    role: "Business Analyst",
    score: 17.3,
    recommended: false,
    rank: 2,
  },
];
const params = {
  project_description: "Insurance client collaboration",
  location_filter: "Madrid",
  work_mode: "Hybrid",
};
beforeEach(() =>
  setVoice({
    profiles: {},
    conversation: [],
    pendingQuestion: null,
    activeEmployeeId: "a",
    mode: "employee",
  }),
);
describe("live interview answers", () => {
  it("records Enrique's question and the employee answer without modifying official CV skills", () => {
    saveVoiceProfile(profile("a", ""));
    captureMessage({ source: "ai", message: "Which sector do you prefer?" });
    captureMessage({ source: "user", message: "Insurance, with client collaboration" });
    expect(getVoice().profiles["a"]?.answers?.career_preferences?.question).toBe(
      "Which sector do you prefer?",
    );
    expect(getVoice().profiles["a"]?.answers?.career_preferences?.answer).toBe(
      "Insurance, with client collaboration",
    );
    expect(getVoice().profiles["a"]?.official_cv?.skills).toEqual(["SQL"]);
    expect(getVoice().conversation.map((m) => m.text)).toEqual([
      "Which sector do you prefer?",
      "Insurance, with client collaboration",
    ]);
  });
  it("never attributes an answer to a different employee or guesses an ambiguous question", () => {
    captureMessage({ source: "ai", message: "Which sector do you prefer?" });
    setVoice({ activeEmployeeId: "b" });
    captureMessage({ source: "user", message: "Banking" });
    expect(getVoice().profiles["b"]).toBeUndefined();
    captureMessage({ source: "ai", message: "Can you tell me more?" });
    captureMessage({ source: "user", message: "More information" });
    expect(getVoice().profiles["b"]).toBeUndefined();
  });
  it("completes written answers immediately in shared state", () => {
    answerInterview("a", "work_style_and_constraints", "Hybrid Madrid", "text");
    expect(getVoice().profiles["a"]?.answers?.work_style_and_constraints?.source).toBe("text");
    expect(getVoice().profiles["a"]?.work_style_and_constraints).toBe("Hybrid Madrid");
  });
});
describe("similar CV tie-breaks", () => {
  it("never recommends the same employee for two slots after interview updates", () => {
    const twoSlots = [
      ...candidates.map((c) => ({ ...c, role: "Business Analyst #1" })),
      ...candidates.map((c) => ({ ...c, role: "Business Analyst #2" })),
    ];
    const ranked = interviewRanking(
      twoSlots,
      params,
      { a: profile("a", "Banking"), b: profile("b", "Insurance") },
      true,
    );
    const selected = ranked.filter((c) => c.recommended);
    expect(selected).toHaveLength(2);
    expect(new Set(selected.map((c) => c.employee_id)).size).toBe(2);
  });
  it("chooses the near-equal candidate with explicit interview affinity and explains why", () => {
    const ranked = interviewRanking(
      candidates,
      params,
      { a: profile("a", "Banking"), b: profile("b", "Insurance") },
      true,
    );
    expect(ranked[0]?.employee_id).toBe("b");
    expect(ranked[0]?.recommended).toBe(true);
    expect(ranked[0]?.score).toBe(17.3);
    expect(ranked[0]?.tie_break?.reasons.join(" ")).toContain("Insurance");
  });
  it("does not promote an interview over a clearly stronger technical CV", () => {
    const ranked = interviewRanking(
      [{ ...candidates[0], score: 27.4 }, candidates[1]],
      params,
      { a: profile("a", "Banking"), b: profile("b", "Insurance") },
      true,
    );
    expect(ranked[0]?.employee_id).toBe("a");
    expect(ranked[0]?.tie_break).toBeNull();
  });
  it("makes missing interview answers visible instead of rejecting that candidate", () => {
    const ranked = interviewRanking(candidates, params, { b: profile("b", "Insurance") }, true);
    expect(ranked[0]?.employee_id).toBe("a");
    expect(ranked[0]?.tie_break?.decisive).toBe(false);
    expect(ranked[0]?.tie_break?.missing_names).toEqual(["A"]);
  });
  it("preserves authoritative backend selection while exposing advisory interview criteria", () => {
    const ranked = interviewRanking(
      candidates,
      params,
      { a: profile("a", "Banking"), b: profile("b", "Insurance") },
      false,
    );
    expect(ranked[0]?.employee_id).toBe("a");
    expect(ranked[0]?.recommended).toBe(true);
    expect(ranked[0]?.tie_break?.winner_id).toBe("b");
    expect(ranked[0]?.tie_break?.advisory).toBe(true);
  });
  it("does not treat negative preferences as positive affinity", () => {
    const ranked = interviewRanking(
      candidates,
      params,
      { a: profile("a", "Banking"), b: profile("b", "I do not want Insurance") },
      true,
    );
    expect(ranked[0]?.employee_id).toBe("a");
    expect(ranked[0]?.tie_break?.decisive).toBe(false);
  });
});
