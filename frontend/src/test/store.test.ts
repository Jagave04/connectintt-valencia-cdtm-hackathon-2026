import { describe, expect, it } from "vitest";
import { approveProject, createProject, saveWrapUp, updateProject } from "@/lib/workspace/api";
import { read } from "@/lib/workspace/db";
import { findTrackerProject } from "@/lib/workspace/tracker";

describe("browser store", () => {
  it("keeps a project, its approved team and the wrap-up evidence without any server", async () => {
    const draft = createProject({
      name: "Claims",
      owner: "Elena Ortiz",
      description: "Claims",
      stage: "brief",
      roles: [{ role: "Business Analyst", skills: [] }],
      location: "Madrid",
      start_date: null,
      end_date: null,
    });
    const proposed = updateProject(draft.id, {
      stage: "proposal",
      proposal: { "Business Analyst": "marta" },
    });
    await approveProject(proposed);
    await approveProject(proposed);

    expect(findTrackerProject(draft.id)?.stage).toBe("approved");
    expect(localStorage.getItem("connectintt-projects")).toContain(draft.id);
    const mine = read("assignments").filter((a) => a.project_id === draft.id);
    expect(mine.map((a) => a.employee_id)).toEqual(["marta"]);

    saveWrapUp(mine[0]!, "Led the workshops", "Lead again", ["Requirements"], "Led the workshops");
    expect(read("wrap_ups").some((w) => w.assignment_id === mine[0]!.id)).toBe(true);
    expect(read("evidence").some((e) => e.project_id === draft.id)).toBe(true);
  });
});
