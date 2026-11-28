import { useSyncExternalStore } from "react";
import type { Project } from "./api";
import type { Evidence } from "./matching";

const titles = [
  "I need 2 people in Madrid for an insurance analytics project",
  "Cloud Migration & Core Banking Data · Madrid",
  "Claims Triage Automation · Seguros España",
  "Telecom Churn Predictive Model · Valencia",
];
export const SAMPLE_PROJECTS: Project[] = titles.map((name, i) => {
  const team = { "Business Analyst": "lucia", "Data Engineer": "javier" };
  const stage = i === 1 ? "completed" : i === 3 ? "proposal" : "approved";
  return {
    id: `sample-project-${i + 1}`,
    name,
    owner: "Elena Ortiz",
    description: name,
    stage,
    roles: [
      { role: "Business Analyst", skills: ["Requirements"], count: 1 },
      { role: "Data Engineer", skills: ["SQL"], count: 1 },
    ],
    location: i === 3 ? "Valencia, Spain" : "Madrid, Spain",
    start_date: ["2026-11-01", "2026-02-01", "2026-09-01", "2026-12-01"][i] ?? null,
    end_date: ["2027-03-31", "2026-08-31", "2027-01-31", "2027-04-30"][i] ?? null,
    proposal: team,
    previous_proposal: null,
    approved_team: stage === "proposal" ? null : team,
    approved_at: stage === "proposal" ? null : "2026-10-25T10:00:00Z",
    created_at: "2026-10-01T10:00:00Z",
  };
});
export const SAMPLE_EVIDENCE: Evidence[] = [
  {
    id: "sample-evidence-lucia",
    employee_id: "lucia",
    skill: "Requirements",
    quote: "I translated claims-team requirements into agreed dashboard acceptance criteria.",
    source: "Sample project feedback",
    project_id: null,
    created_at: "2026-10-25T10:00:00Z",
  },
  {
    id: "sample-evidence-javier",
    employee_id: "javier",
    skill: "SQL",
    quote: "I built SQL reconciliation checks before releasing the reporting pipeline.",
    source: "Sample project feedback",
    project_id: null,
    created_at: "2026-10-25T10:00:00Z",
  },
];
const key = "connectintt-projects";
function stored(): Project[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(rows)) return rows as Project[];
  } catch {
    /* no storage: start from the samples */
  }
  return SAMPLE_PROJECTS;
}
let projects: Project[] = stored();
const subscribers = new Set<() => void>();
export const getTrackerProjects = () => projects;
export const findTrackerProject = (id: string) => projects.find((p) => p.id === id);
function publish(next: Project[]) {
  projects = next;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* session state remains usable */
    }
  }
  subscribers.forEach((f) => f());
}
export function mergeTrackerProjects(incoming: Project[]) {
  if (!incoming.length) return;
  const ids = new Set(incoming.map((p) => p.id));
  publish([...incoming, ...projects.filter((p) => !ids.has(p.id))]);
}
export function updateTrackerProject(id: string, patch: Partial<Project>) {
  const previous = findTrackerProject(id);
  if (!previous) return null;
  const next = { ...previous, ...patch };
  publish(projects.map((p) => (p.id === id ? next : p)));
  return next;
}
export function useTrackerProjects() {
  return useSyncExternalStore(
    (f) => {
      subscribers.add(f);
      return () => subscribers.delete(f);
    },
    getTrackerProjects,
    () => SAMPLE_PROJECTS,
  );
}
export function addVoiceProject(
  params: Record<string, unknown>,
  data: {
    candidates?: Array<{ recommended?: boolean; rank?: number; role: string; employee_id: string }>;
    composition?: Array<{ role: string; count: number }>;
  },
) {
  const base = SAMPLE_PROJECTS[0];
  if (!base) return;
  const name = String(params["project_description"] || "New voice project");
  const team = Object.fromEntries(
    (data.candidates ?? [])
      .filter((c) => c.recommended || c.rank === 1)
      .map((c) => [c.role, c.employee_id]),
  );
  const project: Project = {
    ...base,
    id: `voice-project-${crypto.randomUUID()}`,
    name,
    description: name,
    location: String(params["location_filter"] ?? "Madrid"),
    start_date: typeof params["start_date"] === "string" ? params["start_date"] : null,
    end_date: typeof params["end_date"] === "string" ? params["end_date"] : null,
    roles: (data.composition ?? base.roles).map((r) => ({
      ...r,
      skills: Array.isArray(params["required_skills"]) ? params["required_skills"].map(String) : [],
    })),
    stage: "proposal",
    proposal: team,
    approved_team: null,
    approved_at: null,
    created_at: new Date().toISOString(),
  };
  mergeTrackerProjects([project]);
  return project;
}
