import { beforeEach, describe, expect, it, vi } from "vitest";
import { getVoice, setVoice } from "@/lib/voice/store";
import { groupEvidence, uniqueAssignments } from "@/lib/workspace/presentation";
import type { Employee, Evidence } from "@/lib/workspace/matching";
import { getTrackerProjects } from "@/lib/workspace/tracker";

const employee: Employee = {
  id: "lucia",
  name: "Lucía Fernández",
  initials: "LF",
  role: "Business Analyst",
  location: "Madrid",
  work_mode: "Hybrid",
  skills: ["Insurance", "SQL"],
  years_experience: 5,
  leadership: 3,
  available_from: "2026-01-01",
  available_to: "2026-12-31",
  preference: "",
};
vi.mock("@/lib/workspace/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace/engine")>()),
  post: vi.fn(async () => null),
}));
vi.mock("@/lib/workspace/api", () => ({
  employeesQuery: { queryFn: () => [employee] },
  evidenceQuery: { queryFn: () => [] },
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
import {
  approveFeedback,
  localMatch,
  open_team_event,
  populate_pm_feedback,
  render_match_results,
  show_updated_employee_profile,
  voiceComposition,
} from "@/lib/voice/tools";

beforeEach(() =>
  setVoice({
    creatingProject: false,
    profiles: {},
    activeEmployeeId: "lucia",
    mode: "staff",
    view: null,
    match: null,
    event: null,
    feedback: null,
    profile: null,
  }),
);
const params = {
  roles: ["Business Analyst"],
  team_size: 1,
  required_skills: ["Insurance"],
  required_availability: "2026-02 to 2026-06",
  min_years_experience: 3,
};
describe("shared voice context", () => {
  it("puts requirements collected inside Create project at the top of Projects", async () => {
    setVoice({ creatingProject: true });
    await render_match_results({ ...params, project_description: "New insurance team in Madrid" });
    expect(getTrackerProjects()[0]?.name).toBe("New insurance team in Madrid");
    expect(getTrackerProjects()[0]?.proposal).toEqual({ "Business Analyst": "lucia" });
    expect(getVoice().view).toBe("match");
  });
  it("retains the official CV and carries voice preferences into later local matching", async () => {
    await show_updated_employee_profile({
      employee_id: "lucia",
      voice_transcript: "I learnt Python",
      career_preferences: "Own delivery",
      work_style_and_constraints: "No Friday travel",
      differentiator_notes: "Calms meetings",
    });
    expect(getVoice().profiles["lucia"]?.official_cv?.skills).toEqual(["Insurance", "SQL"]);
    expect(getVoice().activeEmployeeId).toBe("lucia");
    expect(getVoice().mode).toBe("employee");
    await render_match_results(params);
    const candidate = getVoice().match?.data.candidates[0];
    expect(candidate.employee_id).toBe("lucia");
    expect(getVoice().profiles[candidate.employee_id]?.interviewed).toBe(true);
    expect(getVoice().profiles[candidate.employee_id]?.career_preferences).toBe("Own delivery");
    expect(getVoice().mode).toBe("staff");
  });
  it("does not modify profiles before explicit approval, and saves only after approval", async () => {
    const feedback = {
      member_adjustments: [{ employee_id: "lucia", change: "Leadership 3/5" }],
      pm_feedback_text: "Structured session",
    };
    await populate_pm_feedback(feedback);
    expect(getVoice().profiles["lucia"]).toBeUndefined();
    expect(getVoice().feedback?.approved).toBe(false);
    await approveFeedback(feedback);
    expect(getVoice().profiles["lucia"]?.validated_feedback).toBe("Leadership 3/5");
    expect(getVoice().profiles["lucia"]?.interviewed).toBe(false);
    expect(getVoice().feedback?.approved).toBe(true);
  });
  it("preserves selected employees when the event server is down", async () => {
    const result = JSON.parse(
      await open_team_event({ match_id: "m1", selected_employee_ids: ["lucia", "javier"] }),
    );
    expect(result.selected_employee_ids).toEqual(["lucia", "javier"]);
    expect(getVoice().event?.mock).toBe(true);
  });
});
describe("hard matching filters", () => {
  it("excludes people below the stated minimum experience", () => {
    expect(localMatch({ ...params, min_years_experience: 6 }, [employee], []).candidates).toEqual(
      [],
    );
  });
  it("excludes unavailable people instead of silently relaxing the required dates", () => {
    expect(
      localMatch(params, [{ ...employee, available_to: "2026-03-01" }], []).candidates,
    ).toEqual([]);
  });
  it("keeps desirable skills optional", () => {
    expect(
      localMatch({ ...params, desirable_skills: ["Python"] }, [employee], []).candidates[0]
        ?.employee_id,
    ).toBe("lucia");
  });
  it("requires a role split matching the stated team size", () => {
    expect(voiceComposition({ roles: ["Business Analyst"], team_size: 3 })).toBeNull();
  });
  it("never chooses the same employee for two seats", () => {
    const result = localMatch(
      { roles: [{ role: "Business Analyst", count: 2 }], team_size: 2 },
      [employee],
      [],
    );
    expect(result.candidates.filter((c: { recommended: boolean }) => c.recommended)).toHaveLength(
      1,
    );
    expect(result.role_gaps).toEqual(["Business Analyst #2"]);
  });
});
describe("employee work grouping", () => {
  it("combines identical notes without losing skill tags or project attribution", () => {
    const evidence = (id: string, skill: string, project_id: string | null): Evidence => ({
      id,
      employee_id: "lucia",
      quote: "Coordinated sprint planning",
      source: "Wrap-up",
      skill,
      project_id,
      created_at: "",
    });
    const grouped = groupEvidence([
      evidence("1", "Insurance", null),
      evidence("2", "Leadership", "claims"),
      evidence("3", "Insurance", "claims"),
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.skills).toEqual(["Insurance", "Leadership"]);
    expect(grouped[0]?.project_id).toBe("claims");
  });
  it("shows one project for duplicated assignments", () => {
    const row = {
      employee_id: "lucia",
      project_id: "claims",
      role: "Business Analyst",
      status: "completed",
    };
    expect(
      uniqueAssignments([
        { ...row, id: "1" },
        { ...row, id: "2" },
      ]),
    ).toHaveLength(1);
  });
});
describe("voice role names", () => {
  it("maps the agent's own wording to the engine's role names", () => {
    expect(voiceComposition({ roles: ["2 data engineers", "analista de negocio"] })).toEqual([
      { role: "Data Engineer", count: 2 },
      { role: "Business Analyst", count: 1 },
    ]);
    expect(
      voiceComposition({
        roles: [
          { role: "Ingeniero de datos", count: 1 },
          { role: "BA", count: 1 },
        ],
        team_size: 2,
      }),
    ).toEqual([
      { role: "Data Engineer", count: 1 },
      { role: "Business Analyst", count: 1 },
    ]);
  });
});
