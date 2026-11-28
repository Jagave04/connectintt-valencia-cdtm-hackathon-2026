import { composition, slotKeys } from "./engine";

export type RoleNeed = { role: string; skills: string[]; count?: number };
export type Employee = {
  id: string;
  name: string;
  initials: string;
  role: string;
  location: string;
  work_mode: string;
  skills: string[];
  years_experience: number;
  leadership: number | null;
  available_from: string | null;
  available_to: string | null;
  preference: string;
};
export type Evidence = {
  id: string;
  employee_id: string;
  project_id: string | null;
  skill: string;
  quote: string;
  source: string;
  created_at: string;
};
export type Brief = {
  roles: RoleNeed[];
  location: string;
  start_date: string | null;
  end_date: string | null;
};

export type Availability = "available" | "partial" | "unknown";
export type Assessment = {
  employee: Employee;
  met: { skill: string; evidence: Evidence[] }[];
  missing: string[];
  availability: Availability;
  sameLocation: boolean;
  score: number;
  unknowns: string[];
};

export const SKILL_VOCABULARY: Record<string, string[]> = {
  "Delivery leadership": [
    "led the team",
    "coordinat",
    "sprint",
    "delivery",
    "owned priorities",
    "planning",
  ],
  "Stakeholder management": ["stakeholder", "steering", "client director", "workshop"],
  Requirements: ["requirement", "user stor", "backlog"],
  Insurance: ["insurance", "claims", "policy", "policies", "underwriting"],
  SQL: ["sql", "query"],
  Python: ["python"],
  "Data quality": ["data quality", "validation check"],
  "Machine learning": ["model", "machine learning"],
  Azure: ["azure"],
  ETL: ["etl", "pipeline"],
};

export function extractSkills(text: string): string[] {
  const t = text.toLowerCase();
  return Object.entries(SKILL_VOCABULARY)
    .filter(([, kws]) => kws.some((k) => t.includes(k)))
    .map(([s]) => s);
}

const norm = (s: string) => s.trim().toLowerCase();

export function availabilityFor(e: Employee, b: Brief): Availability {
  if (!e.available_from || !e.available_to) return "unknown";
  if (!b.start_date || !b.end_date) return "available";
  return e.available_from <= b.start_date && e.available_to >= b.end_date ? "available" : "partial";
}

export function assess(
  e: Employee,
  need: RoleNeed,
  brief: Brief,
  evidence: Evidence[],
): Assessment {
  const mine = evidence.filter((ev) => ev.employee_id === e.id);
  const met: Assessment["met"] = [];
  const missing: string[] = [];
  for (const skill of need.skills) {
    const ev = mine.filter((x) => norm(x.skill) === norm(skill));
    if (ev.length || e.skills.some((s) => norm(s) === norm(skill)))
      met.push({ skill, evidence: ev });
    else missing.push(skill);
  }
  const availability = availabilityFor(e, brief);
  const sameLocation =
    !brief.location || norm(e.location) === norm(brief.location) || e.work_mode === "Remote";
  const unknowns: string[] = [];
  if (availability === "unknown") unknowns.push("Availability not recorded");
  if (e.leadership === null) unknowns.push("Leadership level not yet assessed");
  for (const m of met)
    if (!m.evidence.length) unknowns.push(`${m.skill}: listed on profile, no work evidence`);
  const score =
    met.length * 10 +
    (availability === "available" ? 5 : availability === "partial" ? 1 : 0) +
    (sameLocation ? 2 : 0) +
    (e.leadership ?? 0) * 0.1;
  return { employee: e, met, missing, availability, sameLocation, score, unknowns };
}

export function rankForRole(
  need: RoleNeed,
  brief: Brief,
  employees: Employee[],
  evidence: Evidence[],
): Assessment[] {
  return employees
    .filter((e) => norm(e.role) === norm(need.role))
    .map((e) => assess(e, need, brief, evidence))
    .sort((a, b) => b.score - a.score);
}

/** Local fallback: one seat per slot ("Data Engineer #1", "#2"…), best-ranked distinct people, null when the pool runs out. */
export function buildProposal(
  brief: Brief,
  employees: Employee[],
  evidence: Evidence[],
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const c of composition(brief.roles)) {
    const need = brief.roles.find((r) => r.role === c.role)!;
    const ranked = rankForRole(need, brief, employees, evidence);
    slotKeys([c]).forEach((slot, i) => {
      out[slot] = ranked[i]?.employee.id ?? null;
    });
  }
  return out;
}

export function reasonFor(a: Assessment): string {
  const best = a.met.find((m) => m.evidence.length) ?? a.met[0];
  if (!best)
    return `${a.employee.name.split(" ")[0]} is the closest ${a.employee.role} available, but meets none of the essential skills.`;
  const q = best.evidence[0]?.quote;
  return q ? `${best.skill}: ${q}` : `Has ${best.skill} on their profile.`;
}

export function compare(current: Assessment, alt: Assessment): { gain: string[]; lose: string[] } {
  const cur = new Set(current.met.map((m) => m.skill));
  const nxt = new Set(alt.met.map((m) => m.skill));
  const gain = [...nxt].filter((s) => !cur.has(s));
  const lose = [...cur].filter((s) => !nxt.has(s));
  const curStrong = current.employee.skills.filter((s) => !alt.employee.skills.includes(s));
  const altStrong = alt.employee.skills.filter((s) => !current.employee.skills.includes(s));
  for (const s of altStrong) if (!gain.includes(s)) gain.push(s);
  for (const s of curStrong) if (!lose.includes(s)) lose.push(s);
  if ((alt.employee.leadership ?? 0) > (current.employee.leadership ?? 0))
    gain.push(`Leadership ${alt.employee.leadership}/5`);
  if (current.availability === "available" && alt.availability !== "available")
    lose.push("Confirmed availability");
  if (alt.availability === "available" && current.availability !== "available")
    gain.push("Confirmed availability");
  return { gain, lose };
}
