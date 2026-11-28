import type { Assignment } from "./api";
import type { Evidence } from "./matching";

/** Group equal notes, retaining all skills and the best available project attribution. */
export function groupEvidence(rows: Evidence[]) {
  const grouped = new Map<
    string,
    { quote: string; source: string; project_id: string | null; skills: string[] }
  >();
  for (const row of rows) {
    const key = `${row.employee_id}|${row.source}|${row.quote.trim().toLowerCase()}`;
    const existing = grouped.get(key);
    if (existing) {
      if (!existing.skills.includes(row.skill)) existing.skills.push(row.skill);
      existing.project_id ||= row.project_id;
    } else
      grouped.set(key, {
        quote: row.quote,
        source: row.source,
        project_id: row.project_id,
        skills: [row.skill],
      });
  }
  return [...grouped.values()];
}

export function uniqueAssignments(rows: Assignment[]) {
  const grouped = new Map<string, Assignment>();
  for (const row of rows) {
    const key = `${row.employee_id}|${row.project_id}`;
    const previous = grouped.get(key);
    if (!previous || row.status === "completed") grouped.set(key, row);
  }
  return [...grouped.values()];
}
