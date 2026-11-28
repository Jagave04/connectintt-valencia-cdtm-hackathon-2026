// Demo data. Everything lives in this browser (localStorage); nothing is sent to a hosted database.
import type { Assignment, WrapUp } from "./api";
import type { Employee, Evidence } from "./matching";

type Seed = [
  id: string,
  name: string,
  role: string,
  location: string,
  mode: string,
  skills: string[],
  years: number,
  leadership: number | null,
  from: string | null,
  to: string | null,
  preference: string,
];
// prettier-ignore
const people: Seed[] = [
  ["lucia", "Lucía Fernández", "Business Analyst", "Madrid", "Hybrid", ["Insurance", "Requirements", "SQL"], 6, 3, "2026-01-01", "2027-12-31", "Client-facing delivery"],
  ["marta", "Marta Soler", "Business Analyst", "Madrid", "On-site", ["Requirements", "Delivery leadership", "Stakeholder management"], 9, 5, "2026-01-01", "2027-12-31", "Prefers leading delivery"],
  ["javier", "Javier Ruiz", "Data Engineer", "Madrid", "Hybrid", ["Python", "SQL", "ETL", "Data quality"], 5, 2, "2026-01-01", "2027-12-31", "Reliable data pipelines"],
  ["diego", "Diego Navarro", "Data Engineer", "Barcelona", "Remote", ["Python", "Azure", "ETL"], 8, 4, null, null, "Remote only"],
  ["carmen", "Carmen López", "Data Scientist", "Madrid", "Hybrid", ["Python", "Machine learning", "Insurance"], 4, 2, "2026-03-01", "2027-12-31", "Wants modelling projects"],
  ["pablo", "Pablo Moreno", "QA / Data Quality", "Valencia", "Remote", ["Data quality", "SQL", "Regulatory reporting"], 7, 3, "2026-01-01", "2027-06-30", "Interested in compliance"],
];
export const EMPLOYEES: Employee[] = people.map(
  ([
    id,
    name,
    role,
    location,
    work_mode,
    skills,
    years_experience,
    leadership,
    from,
    to,
    pref,
  ]) => ({
    id,
    name,
    initials: name
      .split(" ")
      .map((w) => w[0])
      .join(""),
    role,
    location,
    work_mode,
    skills,
    years_experience,
    leadership,
    available_from: from,
    available_to: to,
    preference: pref,
  }),
);

// prettier-ignore
const cv: [employee: string, skill: string, quote: string][] = [
  ["lucia", "Insurance", "Led requirements workshops for a motor-claims dashboard."],
  ["lucia", "Requirements", "Wrote the requirements backlog for a claims reporting tool."],
  ["lucia", "SQL", "Validated claims data extracts with SQL before every release."],
  ["marta", "Delivery leadership", "Coordinated a 6-person team delivering a health-insurance KPI portal."],
  ["marta", "Requirements", "Ran discovery with 4 business units for a reporting rebuild."],
  ["marta", "Stakeholder management", "Weekly steering with client directors on a 9-month programme."],
  ["javier", "Python", "Built the ETL pipeline for a pricing model migration in Python and SQL."],
  ["javier", "ETL", "Scheduled nightly loads for 40 source tables."],
  ["diego", "Azure", "Migrated on-prem claims data to Azure Data Factory."],
  ["diego", "Python", "Wrote Python data-validation jobs for a cloud migration."],
  ["carmen", "Machine learning", "Trained a churn model on life-insurance policies."],
  ["carmen", "Insurance", "Analysed life-insurance lapse patterns for an actuarial team."],
  ["pablo", "Data quality", "Set up automated data-quality checks for a regulatory reporting feed."],
  ["pablo", "Regulatory reporting", "Prepared Solvency II reporting extracts."],
];

const SEED = {
  evidence: cv.map(([employee_id, skill, quote], i): Evidence => ({
    id: `cv-${i}`,
    employee_id,
    skill,
    quote,
    source: "CV",
    project_id: null,
    created_at: "2026-01-01T00:00:00Z",
  })),
  assignments: [
    {
      id: "sample-assignment-1",
      project_id: "sample-project-2",
      employee_id: "lucia",
      role: "Business Analyst",
      status: "completed",
    },
  ] as Assignment[],
  wrap_ups: [] as WrapUp[],
};
type Tables = typeof SEED;

const key = (table: keyof Tables) => `connectintt-${table}`;
const memory: Partial<Tables> = {};

export function read<K extends keyof Tables>(table: K): Tables[K] {
  try {
    const stored = localStorage.getItem(key(table));
    if (stored) return JSON.parse(stored) as Tables[K];
  } catch {
    /* no storage: keep the session copy */
  }
  return memory[table] ?? SEED[table];
}

export function insert<K extends keyof Tables>(table: K, rows: Tables[K]) {
  const next = [...read(table), ...rows] as Tables[K];
  memory[table] = next;
  try {
    localStorage.setItem(key(table), JSON.stringify(next));
  } catch {
    /* session copy only */
  }
}
