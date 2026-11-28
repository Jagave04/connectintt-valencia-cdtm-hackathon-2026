// Client for the Python matching engine (backend/main.py). Every call returns null instead of throwing,
// so callers fall back to demo data when the engine is down or rejects the request.
export const API_BASE: string = import.meta.env["VITE_API_URL"] || "http://localhost:8000";
export const ENGINE_PROJECT = "PRJ-MAD-INS-01";

export type RoleCount = { role: string; count: number };
export type EngineMember = {
  id: string;
  name: string;
  role_category: string;
  slot: string;
  assigned_responsibility: string;
  why_this_person: string;
  pending_point: string | null;
  capabilities: string[];
  unresolved_questions: string[];
  availability: { status: string };
  evidence: { claim: string; source: string; field_path: string }[];
};
export type EngineAlternative = {
  id: string;
  name: string;
  slot: string;
  replaces: string;
  short_tag: string;
  role_category: string;
};

export async function post(path: string, body: unknown, timeoutMs = 4000): Promise<any | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Merge role rows into one count per role (first-seen order). Missing count = 1. */
export function composition(roles: { role: string; count?: number }[]): RoleCount[] {
  const out = new Map<string, number>();
  for (const r of roles) out.set(r.role, (out.get(r.role) ?? 0) + Math.max(1, r.count ?? 1));
  return [...out].map(([role, count]) => ({ role, count }));
}
export const teamSize = (c: RoleCount[]) => c.reduce((n, r) => n + r.count, 0);

/** One key per seat, same rule as the engine: the plain role when it has one seat, "Role #n" when it has several. */
export function slotKeys(c: RoleCount[]): string[] {
  return c.flatMap((r) =>
    r.count === 1 ? [r.role] : Array.from({ length: r.count }, (_, i) => `${r.role} #${i + 1}`),
  );
}
export const slotRole = (slot: string) => slot.replace(/ #\d+$/, "");

/** "a team of 3 people" / "3 personas" in free text, when the PM gave a size. */
export function statedTeamSize(text: string): number | null {
  const m = text
    .toLowerCase()
    .match(/\b(\d{1,2})\s*(people|persons|person|personas|persona|members|miembros)\b/);
  return m ? Number(m[1]) : null;
}

/** The single request both "Build team proposal" and Enrique send. Without roles, only the size goes,
 *  so the engine answers status "composition_required" and the UI asks the PM to confirm a split. */
export function evaluateTeam(
  c: RoleCount[] | null,
  extra: { team_size?: number; team_ids?: string[]; alternatives_per_slot?: number } = {},
) {
  return post(
    "/api/team/evaluate",
    { project_id: ENGINE_PROJECT, ...(c?.length ? { roles: c } : {}), ...extra },
    60000,
  );
}

export function substitute(team: string[], replaceId: string, newId: string, c: RoleCount[]) {
  return post(
    "/api/team/substitute",
    {
      project_id: ENGINE_PROJECT,
      current_team_ids: team,
      replace_id: replaceId,
      new_candidate_id: newId,
      roles: c,
    },
    60000,
  );
}

export function approveOnEngine(team: string[], c: RoleCount[]) {
  return post(
    "/api/project/approve",
    { project_id: ENGINE_PROJECT, team_ids: team, roles: c },
    60000,
  );
}

export const isEngineId = (id: string | null | undefined) => !!id && /^emp_(ba|de)_\d+$/.test(id);
