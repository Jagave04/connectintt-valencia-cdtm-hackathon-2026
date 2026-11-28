import { describe, expect, it } from "vitest";
import { candidateName, candidateSkills, normalizeCandidates } from "@/lib/voice/tools";

describe("selected person card data", () => {
  it("reads the real full name from name or nombre", () => {
    expect(candidateName({ nombre: "Lucía Fernández" })).toBe("Lucía Fernández");
    expect(candidateName({ full_name: "Javier Ruiz" })).toBe("Javier Ruiz");
    expect(candidateName({ name: "Marta Sánchez" })).toBe("Marta Sánchez");
  });

  it("never treats a generated label as a name", () => {
    expect(candidateName({ name: "Person 1" })).toBe("");
    expect(candidateName({ name: "Candidate" })).toBe("");
    expect(candidateName({ name: "Miembro 2" })).toBe("");
  });

  it("finds the name inside the official CV when the card has none", () => {
    expect(candidateName({ employee_id: "lucia", official_cv: { name: "Lucía Fernández" } })).toBe(
      "Lucía Fernández",
    );
  });

  it("lists real skills from the CV and the post-project voice fields", () => {
    const skills = candidateSkills({
      from_base_cv: ["SQL", "Insurance"],
      from_post_project_voice: "Requirements, Delivery leadership",
      skills_verificadas: [{ skill: "SQL" }],
    });
    expect(skills).toEqual(["SQL", "Insurance", "Requirements", "Delivery leadership"]);
  });

  it("falls back to the official CV skills and invents nothing", () => {
    expect(candidateSkills({ official_cv: { skills: ["Python", "ETL"] } })).toEqual([
      "Python",
      "ETL",
    ]);
    expect(candidateSkills({ strengths: ["Great communicator"], gaps: ["Kafka"] })).toEqual([]);
  });

  it("keeps the real name when the backend sends nombre", () => {
    const out = normalizeCandidates({
      candidates: [{ nombre: "Lucía Fernández", slot: "BA", skills: ["Insurance"] }],
    });
    expect(out?.[0]).toMatchObject({ name: "Lucía Fernández", role: "BA" });
    expect(candidateSkills(out?.[0])).toEqual(["Insurance"]);
  });

  it("does not turn a placeholder label into the displayed name", () => {
    const out = normalizeCandidates({
      members: [{ name: "Person 1", official_cv: { name: "Javier Ruiz" } }],
    });
    expect(out?.[0].name).toBe("Javier Ruiz");
  });
});
