import { toast } from "sonner";
import { employeesQuery, evidenceQuery } from "@/lib/workspace/api";
import {
  API_BASE,
  composition,
  post,
  slotKeys,
  type RoleCount,
  ENGINE_PROJECT,
} from "@/lib/workspace/engine";
import {
  availabilityFor,
  rankForRole,
  reasonFor,
  type Employee,
  type Evidence,
} from "@/lib/workspace/matching";
import { getVoice, saveVoiceProfile, setVoice, type VoiceProfile } from "./store";
import { addVoiceProject } from "@/lib/workspace/tracker";
import { interviewRanking, QUESTIONS } from "./interview";

type P = Record<string, any>;
const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? v.split(/,\s*/) : [];
// The agent says roles in its own words ("analista", "2 data engineers", "DE"); the engine only accepts the two canonical names.
export function canonicalRole(value: unknown): string {
  const v = String(value ?? "")
    .toLowerCase()
    .trim();
  if (/data|ingenier|engineer|^de$/.test(v)) return "Data Engineer";
  if (/business|analis|analyst|^ba$/.test(v)) return "Business Analyst";
  return String(value ?? "");
}
function voiceRole(r: any) {
  if (typeof r !== "string") return { role: canonicalRole(r?.role), count: Number(r?.count) || 1 };
  const m = r.match(/^\s*(\d+)\s*(.*)$/);
  return { role: canonicalRole(m ? m[2] : r), count: m ? Number(m[1]) || 1 : 1 };
}
export function voiceComposition(p: P): RoleCount[] | null {
  const raw = Array.isArray(p["roles"]) ? p["roles"] : asList(p["roles"]);
  const c = composition(raw.map(voiceRole));
  const size = Number(p["team_size"]) || null;
  if (!c.length)
    return size && size !== 2
      ? null
      : composition([{ role: "Data Engineer" }, { role: "Business Analyst" }]);
  return size && size !== c.reduce((n, r) => n + r.count, 0) ? null : c;
}

async function loadPool() {
  return {
    employees: await employeesQuery.queryFn!({} as never),
    evidence: await evidenceQuery.queryFn!({} as never),
  };
}

export function availabilityWindow(value: unknown) {
  const dates = String(value ?? "").match(/\d{4}-\d{2}(?:-\d{2})?/g) ?? [];
  const start = dates[0];
  const end = dates[1];
  return {
    start_date: start ? (start.length === 7 ? `${start}-01` : start) : null,
    end_date: end
      ? end.length === 7
        ? `${end}-${new Date(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0).getDate()}`
        : end
      : null,
  };
}
export function localMatch(p: P, employees: Employee[], evidence: Evidence[]) {
  const c = voiceComposition(p);
  if (!c) {
    const size = Number(p["team_size"]);
    const options =
      Number.isInteger(size) && size > 1 && size <= 20
        ? Array.from({ length: size - 1 }, (_, i) => [
            { role: "Data Engineer", count: i + 1 },
            { role: "Business Analyst", count: size - i - 1 },
          ])
        : [];
    return {
      status: "composition_required",
      team_size: size,
      message: "Confirm the role split before matching.",
      options,
      candidates: [],
    };
  }
  const skills = asList(p["required_skills"]);
  const desired = asList(p["desirable_skills"]);
  const window = availabilityWindow(p["required_availability"]);
  const brief = { roles: [], location: String(p["location_filter"] ?? ""), ...window };
  const hasWindow = Boolean(p["required_availability"]);
  const eligible = employees.filter((e) => {
    const vp = getVoice().profiles[e.id];
    return (
      e.years_experience >= (Number(p["min_years_experience"]) || 0) &&
      (!brief.location ||
        e.location.toLowerCase() === brief.location.toLowerCase() ||
        e.work_mode === "Remote") &&
      (!hasWindow ||
        (!!window.start_date && !!window.end_date && availabilityFor(e, brief) === "available")) &&
      (!vp || !["UNAVAILABLE", "BUSY", "ON_PROJECT"].includes(vp.status.toUpperCase()))
    );
  });
  const used = new Set<string>();
  const candidates: any[] = [];
  const role_gaps: string[] = [];
  for (const { role, count } of c) {
    const ranked = rankForRole({ role, skills }, brief, eligible, evidence).sort((a, b) => {
      const bonus = (e: Employee) =>
        desired.filter((s) => e.skills.some((k) => k.toLowerCase() === s.toLowerCase())).length;
      return b.score + bonus(b.employee) - a.score - bonus(a.employee);
    });
    for (const slot of slotKeys([{ role, count }])) {
      const enriched = interviewRanking(
        ranked
          .filter((a) => !used.has(a.employee.id))
          .map((a, i) => ({
            employee_id: a.employee.id,
            name: a.employee.name,
            role: slot,
            score: a.score,
            rank: i + 1,
            recommended: i === 0,
          })),
        p,
        getVoice().profiles,
        true,
      );
      const pick = ranked.find((a) => a.employee.id === enriched[0]?.employee_id);
      if (pick) used.add(pick.employee.id);
      else role_gaps.push(slot);
      const options = pick
        ? [
            pick,
            ...ranked
              .filter((a) => a.employee.id !== pick.employee.id && !used.has(a.employee.id))
              .slice(0, 2),
          ]
        : [];
      options.forEach((a, i) =>
        candidates.push({
          employee_id: a.employee.id,
          name: a.employee.name,
          role: slot,
          rank: i + 1,
          recommended: i === 0,
          score: a.score,
          strengths: a.met.map((m) => m.skill),
          official_cv: a.employee,
          why: reasonFor(a),
          availability: a.availability,
          evidence: evidence.filter((e) => e.employee_id === a.employee.id),
          semantic_bridges: a.employee.skills
            .filter((s) => !skills.includes(s))
            .map((s) => `${s}: adjacent experience; relevance needs validation`),
          gaps: a.missing,
          risks: a.unknowns,
        }),
      );
    }
  }
  return {
    match_id: `match_${Date.now()}`,
    project_description: p["project_description"] ?? "",
    composition: c,
    team_size: c.reduce((n, r) => n + r.count, 0),
    candidates,
    role_gaps,
    status: role_gaps.length ? "gap" : "ok",
    message: role_gaps.length
      ? `No eligible candidate for ${role_gaps.join(", ")}. Hard filters were not relaxed.`
      : "Local rule-based ranking",
  };
}
const LIST_KEYS = ["candidate_profiles", "candidates", "members", "results"] as const;
const arr = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map((x) => (typeof x === "string" ? x : (x?.skill ?? x?.name ?? JSON.stringify(x))))
    : typeof v === "string" && v.trim()
      ? v.split(/[,;·]\s*/)
      : [];
// The engine and the agent name people differently (name / nombre / full_name). A generated label is never a name.
const NAME_KEYS = [
  "name",
  "nombre",
  "full_name",
  "fullName",
  "nombre_completo",
  "full_name_es",
  "employee_name",
  "worker_name",
  "person_name",
  "candidate_name",
];
const PLACEHOLDER_NAME =
  /^(person|persona|profile|candidate|candidato|member|miembro|employee|empleado|user|usuario|profile)\s*[-_#]?\s*\d*$/i;
export function candidateName(c: any): string {
  if (typeof c === "string") return c.trim() && !PLACEHOLDER_NAME.test(c.trim()) ? c.trim() : "";
  if (!c || typeof c !== "object") return "";
  for (const k of NAME_KEYS) {
    const v = c[k];
    if (typeof v === "string" && v.trim() && !PLACEHOLDER_NAME.test(v.trim())) return v.trim();
  }
  for (const k of ["official_cv", "profile", "employee", "candidate", "base_cv", "cv"]) {
    const n = candidateName(c[k]);
    if (n) return n;
  }
  return "";
}
// Skills come only from the profile's own fields; nothing is inferred from strengths or gaps.
const SKILL_KEYS = [
  "skills",
  "habilidades",
  "skills_verificadas",
  "from_base_cv",
  "from_post_project_voice",
];
export function candidateSkills(c: any): string[] {
  const out: string[] = [];
  const collect = (o: any) => {
    if (!o || typeof o !== "object") return;
    for (const k of SKILL_KEYS)
      for (const s of arr(o[k])) {
        const t = String(s).trim();
        if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
      }
  };
  collect(c);
  for (const k of ["official_cv", "profile", "employee", "base_cv", "cv"]) collect(c?.[k]);
  return out;
}
// Accepts whatever shape Enrique or the engine sends and returns uniform candidate cards.
export function normalizeCandidates(d: any): any[] | null {
  if (!d || typeof d !== "object") return null;
  const key = LIST_KEYS.find((k) => Array.isArray(d[k]) && d[k].length);
  if (!key) return null;
  return d[key].map((c: any, i: number) => {
    const o = typeof c === "string" ? { name: c } : (c ?? {});
    const realName = candidateName(o);
    const id =
      o.employee_id ??
      o.id ??
      (realName ? realName.toLowerCase().split(/\s+/)[0] : `candidate_${i}`);
    return {
      ...o,
      employee_id: id,
      name: realName || o.name || id,
      role: o.role ?? o.slot ?? o.title ?? "Team member",
      availability: o.availability ?? o.available_from ?? o.status,
      score: o.score ?? o.fit ?? o.fit_score ?? o.match_score,
      strengths: arr(o.strengths ?? o.skills ?? o.capabilities),
      gaps: arr(o.gaps ?? o.capabilities_lost),
      risks: arr(o.risks ?? o.unresolved_questions),
      semantic_bridges: o.semantic_bridges ?? [],
      why: o.why ?? o.why_this_person ?? o.short_tag,
      rank: o.rank ?? i + 1,
      recommended: o.recommended ?? true,
    };
  });
}
function fromEngine(d: any, p: P) {
  const norm = !Array.isArray(d.proposed_team) ? normalizeCandidates(d) : null;
  if (norm)
    return {
      ...d,
      match_id: d.match_id ?? `match_${Date.now()}`,
      project_description: d.project_description ?? p["project_description"],
      candidates: norm,
    };
  return {
    ...d,
    match_id: d.match_id ?? `match_${Date.now()}`,
    project_description: p["project_description"],
    candidates: [
      ...(d.proposed_team ?? []).map((m: any) => ({
        ...m,
        employee_id: m.employee_id ?? m.id,
        name: candidateName(m) || m.name,
        role: m.slot ?? m.role,
        rank: 1,
        recommended: true,
        strengths: m.capabilities,
        why: m.why_this_person,
        gaps: m.gaps ?? [],
        risks: m.unresolved_questions,
        semantic_bridges: m.semantic_bridges ?? [],
      })),
      ...(d.alternatives ?? []).map((a: any, i: number) => ({
        ...a,
        employee_id: a.employee_id ?? a.id,
        name: candidateName(a) || a.name,
        role: a.slot ?? a.role,
        rank: i + 2,
        recommended: false,
        strengths: a.capabilities_gained,
        why: a.short_tag,
        gaps: a.capabilities_lost,
        risks: a.risks ?? [],
        semantic_bridges: a.semantic_bridges ?? [],
      })),
    ],
  };
}
function finish(tool: string, mock: boolean) {
  setVoice({ activity: `${tool} · Screen updated`, updatedAt: new Date().toISOString() });
  toast(`Enrique · ${tool}`, {
    description: mock ? "Server unavailable · local results" : "Screen updated from the server",
  });
}
async function safePost(path: string, body: unknown) {
  try {
    return await post(path, body);
  } catch {
    return null;
  }
}
export async function render_match_results(params: P) {
  setVoice({ activity: "Enrique is searching for profiles…" });
  // When Enrique already delivers the team, paint it immediately; the engine result refines it afterwards.
  const spoken = normalizeCandidates(params);
  if (spoken)
    setVoice({
      mode: "staff",
      view: "match",
      match: {
        params,
        data: {
          match_id: `match_${Date.now()}`,
          project_description: params["project_description"],
          candidates: spoken,
        },
        mock: true,
      },
      updatedAt: new Date().toISOString(),
    });
  const c = voiceComposition(params);
  // The engine ranks on query_text; build it from what the PM said so the voice request actually changes the ranking.
  const query_text =
    params["query_text"] ||
    [
      params["project_description"],
      ...asList(params["required_skills"]),
      ...asList(params["desirable_skills"]),
    ]
      .filter(Boolean)
      .join(". ") ||
    undefined;
  // Raw voice roles (plain names) never reach the engine: either the confirmed composition or none, so a size-only request gets "composition_required".
  const size = Number(params["team_size"]);
  const live = spoken
    ? null
    : await safePost("/api/team/evaluate", {
        project_id: ENGINE_PROJECT,
        ...params,
        query_text,
        roles: c ?? undefined,
        team_size: !c && Number.isInteger(size) && size >= 1 ? size : undefined,
      });
  const pool = await loadPool();
  const data = spoken
    ? {
        match_id: `match_${Date.now()}`,
        project_description: params["project_description"],
        candidates: spoken,
      }
    : live
      ? fromEngine(live, params)
      : localMatch(params, pool.employees, pool.evidence);
  data.candidates = (data.candidates ?? []).map((candidate: any) => ({
    ...candidate,
    employee_id: candidate.employee_id ?? candidate.id,
    official_cv:
      candidate.official_cv ??
      pool.employees.find((e) => e.id === (candidate.employee_id ?? candidate.id)) ??
      null,
  }));
  data.candidates = interviewRanking(data.candidates, params, getVoice().profiles, !live);
  setVoice({ mode: "staff", view: "match", match: { params, data, mock: !live } });
  if (getVoice().creatingProject)
    addVoiceProject({ ...params, ...availabilityWindow(params["required_availability"]) }, data);
  finish("render_match_results", !live);
  // The agent gets a short summary it can read aloud; the full payload stays on screen.
  const pick = (x: any) => ({
    employee_id: x.employee_id,
    name: x.name,
    role: x.role,
    score: x.score,
    why: x.why,
    interview: getVoice().profiles[x.employee_id],
    tie_break: x.tie_break,
  });
  return JSON.stringify({
    status: data.status,
    message: data.message,
    match_id: data.match_id,
    options: data.options,
    source: live ? "engine" : "local_demo",
    proposed_team: (data.candidates ?? []).filter((x: any) => x.recommended).map(pick),
    alternatives: (data.candidates ?? [])
      .filter((x: any) => !x.recommended)
      .slice(0, 4)
      .map(pick),
  });
}
export async function open_team_event(params: P) {
  setVoice({ activity: "Enrique is preparing the validation…" });
  const live = await safePost("/api/events/team-functioning", params);
  const data = live ?? {
    event_id: `evt_${Date.now()}`,
    match_id: params["match_id"],
    selected_employee_ids: asList(params["selected_employee_ids"]),
    title: "Claims dashboard · Team validation",
    challenge:
      "Turn a messy claims extract into a trustworthy KPI and present the result together.",
    criteria: ["Responsibility split", "Data checks", "Conflict resolution", "Clear communication"],
  };
  setVoice({ mode: "staff", view: "event", event: { params, data, mock: !live } });
  finish("open_team_event", !live);
  return JSON.stringify(data);
}
export async function populate_pm_feedback(params: P) {
  setVoice({ activity: "Enrique is preparing the feedback…" });
  const live = await safePost("/api/feedback/preview", { ...params, human_approved: false });
  const adjustments = (
    Array.isArray(params["member_adjustments"]) ? params["member_adjustments"] : []
  ).map((a: any) => ({
    ...a,
    before:
      a.before ??
      getVoice().profiles[a.employee_id]?.validated_feedback ??
      "No validated feedback recorded",
  }));
  setVoice({
    mode: "staff",
    view: "feedback",
    feedback: {
      params: { ...params, member_adjustments: adjustments },
      approved: false,
      result: live,
    },
  });
  finish("populate_pm_feedback", !live);
  return JSON.stringify({
    status: "PREVIEW_READY",
    message: "Awaiting explicit human approval; no profiles changed.",
  });
}
export async function approveFeedback(params: P) {
  const live = await safePost("/api/feedback/adjust", { ...params, human_approved: true });
  for (const a of Array.isArray(params["member_adjustments"]) ? params["member_adjustments"] : []) {
    const id = String(a.employee_id ?? "");
    if (!id) continue;
    const previous = getVoice().profiles[id];
    saveVoiceProfile({
      ...(previous ?? emptyProfile(id)),
      validated_feedback: String(a.change ?? a.after ?? params["pm_feedback_text"] ?? ""),
      updated_at: new Date().toISOString(),
    });
  }
  const result = live ?? { status: "UPDATED", mock: true };
  setVoice({
    feedback: { params, approved: true, result },
    activity: "Feedback approved · Profiles updated",
    updatedAt: new Date().toISOString(),
  });
  toast.success("Profiles updated", {
    description: live
      ? "Saved on the server"
      : "Human confirmation saved in this session · local mode",
  });
}
function emptyProfile(id: string): VoiceProfile {
  return {
    employee_id: id,
    name: id,
    status: "AVAILABLE",
    official_cv: null,
    career_preferences: "",
    work_style_and_constraints: "",
    differentiator_notes: "",
    voice_transcript: "",
    interviewed: false,
    updated_at: new Date().toISOString(),
  };
}
export async function show_updated_employee_profile(params: P) {
  setVoice({ activity: "Enrique is updating the employee context…" });
  const asked = String(params["employee_id"] || getVoice().activeEmployeeId || "lucia");
  const live = await safePost(
    `/api/employees/${encodeURIComponent(asked)}/profile-voice-update`,
    params,
  );
  const id = String(live?.employee_id || asked);
  const { employees } = await loadPool();
  const previous = getVoice().profiles[id];
  const cv =
    previous?.official_cv ?? employees.find((e) => e.id === id) ?? live?.official_cv ?? null;
  const data: VoiceProfile = {
    ...(previous ?? emptyProfile(id)),
    employee_id: id,
    name: cv?.name ?? live?.name ?? String(params["name"] ?? id),
    official_cv: cv,
    status: String(live?.status ?? params["new_status"] ?? previous?.status ?? "AVAILABLE"),
    interviewed: Boolean(
      previous?.interviewed ||
      params["voice_transcript"] ||
      live?.voice_transcript ||
      QUESTIONS.some((q) => params[q.key] || live?.[q.key]),
    ),
    career_preferences: String(
      params["career_preferences"] ??
        live?.career_preferences ??
        previous?.career_preferences ??
        "",
    ),
    work_style_and_constraints: String(
      params["work_style_and_constraints"] ??
        live?.work_style_and_constraints ??
        previous?.work_style_and_constraints ??
        "",
    ),
    differentiator_notes: String(
      params["differentiator_notes"] ??
        live?.differentiator_notes ??
        previous?.differentiator_notes ??
        "",
    ),
    voice_transcript: String(
      params["voice_transcript"] ?? live?.voice_transcript ?? previous?.voice_transcript ?? "",
    ),
    updated_at: new Date().toISOString(),
  };
  data.answers = { ...previous?.answers };
  for (const q of QUESTIONS) {
    const supplied = params[q.key] ?? live?.[q.key];
    if (supplied != null && String(supplied).trim())
      data.answers[q.key] = {
        question: q.question,
        answer: String(supplied),
        source: live ? "backend" : "voice",
        updated_at: data.updated_at,
      };
  }
  const known = new Set([
    "employee_id",
    "name",
    "new_status",
    "status",
    "official_cv",
    "career_preferences",
    "work_style_and_constraints",
    "differentiator_notes",
    "voice_transcript",
    "answers",
    "interviewed",
    "updated_at",
    "validated_feedback",
  ]);
  data.additional_details = {
    ...previous?.additional_details,
    ...Object.fromEntries(
      Object.entries({ ...live, ...params }).filter(([key]) => !known.has(key)),
    ),
  };
  saveVoiceProfile(data);
  setVoice({
    mode: "employee",
    activeEmployeeId: id,
    view: "profile",
    profile: { params, data, mock: !live },
  });
  finish("show_updated_employee_profile", !live);
  return JSON.stringify(data);
}
// Loads what the engine has stored (voice profiles, approved PM feedback) so it survives reloads and other devices.
export async function hydrateVoice() {
  try {
    const res = await fetch(`${API_BASE}/api/voice/state`);
    if (!res.ok) return;
    const state = await res.json();
    const profiles = { ...getVoice().profiles };
    for (const [id, p] of Object.entries<any>(state.profiles ?? {}))
      profiles[id] = {
        ...emptyProfile(id),
        ...profiles[id],
        ...p,
        official_cv: profiles[id]?.official_cv ?? null,
      };
    for (const [id, f] of Object.entries<any>(state.feedback ?? {}))
      profiles[id] = {
        ...(profiles[id] ?? emptyProfile(id)),
        validated_feedback: f.validated_feedback,
      };
    setVoice({ profiles });
  } catch {
    /* engine down: keep the in-memory state */
  }
}
export const SAMPLES: Record<string, P> = {
  render_match_results: {
    project_description: "Insurance claims dashboard in Madrid",
    roles: [
      { role: "Data Engineer", count: 1 },
      { role: "Business Analyst", count: 1 },
    ],
    required_skills: ["Insurance", "SQL"],
    desirable_skills: ["Delivery leadership"],
    team_size: 2,
    required_availability: "2026-02 to 2026-06",
    min_years_experience: 3,
    location_filter: "Madrid",
  },
  open_team_event: { match_id: "match_demo", selected_employee_ids: ["lucia", "javier"] },
  populate_pm_feedback: {
    event_id: "evt_demo",
    pm_feedback_text:
      "Lucía structured the session well; Javier needs to explain data checks more simply.",
    member_adjustments: [
      { employee_id: "lucia", change: "Leadership 3/5" },
      { employee_id: "javier", change: "Communication: needs coaching" },
    ],
  },
  show_updated_employee_profile: {
    employee_id: "lucia",
    voice_transcript: "I led requirements and coordinated sprint delivery for an insurance client.",
    new_status: "AVAILABLE",
    career_preferences: "Own delivery with the client",
    work_style_and_constraints: "Hybrid · Madrid · no travel on Fridays",
    differentiator_notes: "Calms tense stakeholder meetings",
  },
};
export const TOOLS = {
  render_match_results,
  open_team_event,
  populate_pm_feedback,
  show_updated_employee_profile,
};
