import { describe, expect, it } from "vitest";
import {
  addVoiceProject,
  findTrackerProject,
  getTrackerProjects,
  SAMPLE_PROJECTS,
  updateTrackerProject,
} from "@/lib/workspace/tracker";

describe("project store", () => {
  it("starts with four existing Madrid/Spain projects including an approved two-person insurance team", () => {
    expect(SAMPLE_PROJECTS).toHaveLength(4);
    const insurance = SAMPLE_PROJECTS.find(
      (p) => p.name === "I need 2 people in Madrid for an insurance analytics project",
    );
    expect(insurance?.stage).toBe("approved");
    expect(Object.values(insurance?.approved_team ?? {})).toEqual(["lucia", "javier"]);
    expect(SAMPLE_PROJECTS.map((p) => p.stage)).toEqual([
      "approved",
      "completed",
      "approved",
      "proposal",
    ]);
  });
  it("adds a dictated project first and keeps the team for detail and approval", () => {
    const project = addVoiceProject(
      { project_description: "Insurance analytics in Madrid", location_filter: "Madrid" },
      {
        composition: [{ role: "Data Engineer", count: 1 }],
        candidates: [{ employee_id: "javier", role: "Data Engineer", recommended: true }],
      },
    );
    expect(getTrackerProjects()[0]?.name).toBe("Insurance analytics in Madrid");
    expect(project?.proposal).toEqual({ "Data Engineer": "javier" });
    if (!project) throw new Error("Project was not created");
    updateTrackerProject(project.id, { stage: "approved", approved_team: project.proposal });
    expect(findTrackerProject(project.id)?.approved_team).toEqual({ "Data Engineer": "javier" });
  });
});
