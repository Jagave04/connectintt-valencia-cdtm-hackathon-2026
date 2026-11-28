import { extractSkills, type RoleNeed } from "./matching";

const ROLE_WORDS: Record<string, string[]> = {
  "Business Analyst": ["business analyst", "analyst", "requirements"],
  "Data Engineer": ["data engineer", "pipeline", "etl"],
  "Data Scientist": ["data scientist", "model", "machine learning"],
  "QA / Data Quality": ["qa", "data quality", "testing"],
};
const ROLE_SKILLS: Record<string, string[]> = {
  "Business Analyst": [
    "Insurance",
    "Requirements",
    "Delivery leadership",
    "Stakeholder management",
  ],
  "Data Engineer": ["Python", "SQL", "ETL", "Azure"],
  "Data Scientist": ["Machine learning", "Python", "Insurance"],
  "QA / Data Quality": ["Data quality", "SQL", "Regulatory reporting"],
};
export const ROLE_OPTIONS = Object.keys(ROLE_SKILLS);
export const SKILL_OPTIONS = [...new Set(Object.values(ROLE_SKILLS).flat())];
const CITIES = ["Madrid", "Barcelona", "Valencia", "Sevilla"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** Rule-based draft of a brief from free text; the manager confirms every field afterwards. */
export function draftBrief(text: string) {
  const t = text.toLowerCase();
  const skills = extractSkills(text);
  let roleNames = ROLE_OPTIONS.filter((r) => ROLE_WORDS[r]!.some((w) => t.includes(w)));
  if (!roleNames.length) roleNames = ["Business Analyst", "Data Engineer"];
  const roles: RoleNeed[] = roleNames.map((role) => {
    const s = skills.filter((k) => ROLE_SKILLS[role]!.includes(k));
    return { role, skills: s.length ? s : ROLE_SKILLS[role]!.slice(0, 2) };
  });
  const location = CITIES.find((c) => t.includes(c.toLowerCase())) ?? "";
  const year = t.match(/20\d\d/)?.[0] ?? "2026";
  const months = MONTHS.map((m, i) => (t.includes(m) ? i : -1)).filter((i) => i >= 0);
  const pad = (n: number) => String(n + 1).padStart(2, "0");
  const start_date = months.length ? `${year}-${pad(months[0]!)}-01` : null;
  const last = months.at(-1);
  const end_date =
    last !== undefined && months.length > 1
      ? `${year}-${pad(last)}-${new Date(Number(year), last + 1, 0).getDate()}`
      : null;
  const name = text
    .trim()
    .replace(/^(we need to deliver|we need|build|deliver)\s+/i, "")
    .split(/[.,]/)[0]!
    .replace(/^(an?|the)\s+/i, "")
    .slice(0, 60);
  return {
    name: name.charAt(0).toUpperCase() + name.slice(1),
    roles,
    location,
    start_date,
    end_date,
  };
}
