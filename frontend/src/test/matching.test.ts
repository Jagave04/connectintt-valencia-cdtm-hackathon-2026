import { describe, expect, it } from "vitest";
import {
  buildProposal,
  extractSkills,
  rankForRole,
  type Brief,
  type Employee,
  type Evidence,
} from "@/lib/workspace/matching";
import { composition, slotKeys, statedTeamSize } from "@/lib/workspace/engine";

const emp = (
  id: string,
  role: string,
  skills: string[],
  extra: Partial<Employee> = {},
): Employee => ({
  id,
  name: id,
  initials: id.slice(0, 2),
  role,
  location: "Madrid",
  work_mode: "Hybrid",
  skills,
  years_experience: 5,
  leadership: 3,
  available_from: "2026-01-01",
  available_to: "2026-12-31",
  preference: "",
  ...extra,
});
const people = [
  emp("lucia", "Business Analyst", ["Insurance", "Requirements"]),
  emp("marta", "Business Analyst", ["Requirements", "Delivery leadership"]),
];
const brief = (skills: string[]): Brief => ({
  roles: [{ role: "Business Analyst", skills }],
  location: "Madrid",
  start_date: "2026-02-01",
  end_date: "2026-06-30",
});

describe("rule-based matching", () => {
  it("picks the analyst with insurance experience when insurance is essential", () => {
    expect(
      buildProposal(brief(["Insurance", "Requirements"]), people, [])["Business Analyst"],
    ).toBe("lucia");
  });
  it("switches to Marta when delivery leadership becomes essential", () => {
    expect(buildProposal(brief(["Delivery leadership"]), people, [])["Business Analyst"]).toBe(
      "marta",
    );
  });
  it("leaves a visible gap when nobody has the skill", () => {
    const top = rankForRole(
      brief(["Actuarial science"]).roles[0]!,
      brief(["Actuarial science"]),
      people,
      [],
    );
    expect(top[0]?.missing).toEqual(["Actuarial science"]);
  });
  it("counts confirmed wrap-up evidence as meeting a requirement", () => {
    const ev: Evidence[] = [
      {
        id: "1",
        employee_id: "lucia",
        project_id: "p",
        skill: "Delivery leadership",
        quote: "I coordinated the sprint plan",
        source: "Wrap-up",
        created_at: "",
      },
    ];
    const r = rankForRole(
      brief(["Insurance", "Delivery leadership"]).roles[0]!,
      brief(["Insurance", "Delivery leadership"]),
      people,
      ev,
    );
    expect(r[0]?.employee.id).toBe("lucia");
    expect(r[0]?.missing).toEqual([]);
  });
  it("extracts delivery leadership from a wrap-up answer", () => {
    expect(extractSkills("I coordinated sprint planning with the client")).toContain(
      "Delivery leadership",
    );
  });
});

describe("team composition", () => {
  it("fills each seat of a repeated role with a different person and leaves a gap when the pool runs out", () => {
    const b: Brief = {
      roles: [{ role: "Business Analyst", skills: ["Requirements"], count: 3 }],
      location: "Madrid",
      start_date: null,
      end_date: null,
    };
    const p = buildProposal(b, people, []);
    expect(Object.keys(p)).toEqual([
      "Business Analyst #1",
      "Business Analyst #2",
      "Business Analyst #3",
    ]);
    expect(new Set([p["Business Analyst #1"], p["Business Analyst #2"]]).size).toBe(2);
    expect(p["Business Analyst #3"]).toBeNull();
  });
  it("merges repeated role rows into one count and keys slots like the engine", () => {
    const c = composition([
      { role: "Data Engineer", count: 1 },
      { role: "Business Analyst" },
      { role: "Data Engineer" },
    ]);
    expect(c).toEqual([
      { role: "Data Engineer", count: 2 },
      { role: "Business Analyst", count: 1 },
    ]);
    expect(slotKeys(c)).toEqual(["Data Engineer #1", "Data Engineer #2", "Business Analyst"]);
    expect(statedTeamSize("Necesito 3 personas en Madrid")).toBe(3);
  });
});
