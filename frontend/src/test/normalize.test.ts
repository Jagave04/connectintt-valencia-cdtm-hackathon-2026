import { describe, expect, it } from "vitest";
import { normalizeCandidates } from "@/lib/voice/tools";
describe("normalizeCandidates", () => {
  for (const key of ["candidate_profiles", "candidates", "members", "results"]) {
    it(`reads ${key}`, () => {
      const out = normalizeCandidates({
        [key]: [{ name: "Lucía Fernández", slot: "BA", fit: 0.8, skills: "SQL, Insurance" }],
      });
      expect(out?.[0]).toMatchObject({
        name: "Lucía Fernández",
        role: "BA",
        score: 0.8,
        strengths: ["SQL", "Insurance"],
      });
    });
  }
  it("returns null when no people are present", () =>
    expect(normalizeCandidates({ team_size: 2 })).toBeNull());
});
