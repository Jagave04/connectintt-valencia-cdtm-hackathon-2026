import { queryOptions } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { EMPLOYEES, insert, read } from "./db";
import { approveOnEngine, composition, isEngineId, slotRole } from "./engine";
import type { Employee, Evidence, RoleNeed } from "./matching";
import { getTrackerProjects, mergeTrackerProjects, updateTrackerProject } from "./tracker";

export type Stage = "brief" | "proposal" | "approved" | "completed";
export type Project = {
  id: string;
  name: string;
  owner: string;
  description: string;
  stage: Stage;
  roles: RoleNeed[];
  location: string;
  start_date: string | null;
  end_date: string | null;
  proposal: Record<string, string | null> | null;
  previous_proposal: Record<string, string | null> | null;
  approved_team: Record<string, string | null> | null;
  approved_at: string | null;
  created_at: string;
};
export type Assignment = {
  id: string;
  project_id: string;
  employee_id: string;
  role: string;
  status: string;
};
export type WrapUp = {
  id: string;
  assignment_id: string;
  employee_id: string;
  contribution: string;
  do_again: string;
  created_at: string;
};

export const employeesQuery = queryOptions({
  queryKey: ["employees"],
  queryFn: () => EMPLOYEES,
});
export const evidenceQuery = queryOptions({
  queryKey: ["evidence"],
  queryFn: () => read("evidence"),
});
export const projectsQuery = queryOptions({
  queryKey: ["projects"],
  queryFn: () => getTrackerProjects(),
});
export const assignmentsQuery = queryOptions({
  queryKey: ["assignments"],
  queryFn: () => read("assignments"),
});
export const wrapUpsQuery = queryOptions({
  queryKey: ["wrap_ups"],
  queryFn: () => read("wrap_ups"),
});

type NewProject = Pick<
  Project,
  "name" | "owner" | "description" | "stage" | "roles" | "location" | "start_date" | "end_date"
>;
export function createProject(draft: NewProject): Project {
  const project: Project = {
    ...draft,
    id: crypto.randomUUID(),
    proposal: null,
    previous_proposal: null,
    approved_team: null,
    approved_at: null,
    created_at: new Date().toISOString(),
  };
  mergeTrackerProjects([project]);
  return project;
}
export function updateProject(id: string, patch: Partial<Project>): Project {
  const next = updateTrackerProject(id, patch);
  if (!next) throw new Error("Project not found");
  return next;
}
/** Saves the team per seat. Only demo employees get assignments; an engine team (emp_de_NN…) is also
 *  approved on the engine, which validates the composition. */
export async function approveProject(p: Project) {
  const team = p.proposal ?? {};
  const ids = Object.values(team).filter((id): id is string => !!id);
  if (ids.length && ids.every(isEngineId)) await approveOnEngine(ids, composition(p.roles));
  updateProject(p.id, {
    stage: "approved",
    approved_team: team,
    approved_at: new Date().toISOString(),
  });
  const known = new Set(EMPLOYEES.map((e) => e.id));
  const taken = new Set(
    read("assignments")
      .filter((a) => a.project_id === p.id)
      .map((a) => a.employee_id),
  );
  insert(
    "assignments",
    Object.entries(team).flatMap(([slot, employee_id]) =>
      employee_id && known.has(employee_id) && !taken.has(employee_id)
        ? [
            {
              id: crypto.randomUUID(),
              project_id: p.id,
              role: slotRole(slot),
              employee_id,
              status: "active",
            },
          ]
        : [],
    ),
  );
}
export function saveWrapUp(
  a: Assignment,
  contribution: string,
  doAgain: string,
  skills: string[],
  quote: string,
) {
  const created_at = new Date().toISOString();
  insert("wrap_ups", [
    {
      id: crypto.randomUUID(),
      assignment_id: a.id,
      employee_id: a.employee_id,
      contribution,
      do_again: doAgain,
      created_at,
    },
  ]);
  insert(
    "evidence",
    skills.map((skill) => ({
      id: crypto.randomUUID(),
      employee_id: a.employee_id,
      project_id: a.project_id,
      skill,
      quote,
      source: "Wrap-up",
      created_at,
    })),
  );
}

// Demo persona switch (hackathon only — not authentication)
export type Persona = "manager" | "employee";
const KEY = "talent-persona";
const subs = new Set<() => void>();
export function setPersona(p: Persona) {
  localStorage.setItem(KEY, p);
  subs.forEach((f) => f());
}
export function usePersona(): Persona {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => (localStorage.getItem(KEY) as Persona) || "manager",
    () => "manager",
  );
}
export const PERSONAS = {
  manager: { name: "Elena Ortiz", title: "Project manager", initials: "EO" },
  employee: { name: "Lucía Fernández", title: "Business Analyst", initials: "LF", id: "lucia" },
} as const;
