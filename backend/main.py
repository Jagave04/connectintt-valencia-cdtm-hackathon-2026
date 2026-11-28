"""ConnectiNTT API (FastAPI + DuckDB + FAISS).

Run from the project root:
    .venv/Scripts/python -m uvicorn backend.main:app --port 8000

Env:
    TALENT_DB   DuckDB path (default backend/talent_matcher.duckdb)
    INDEX_DIR   folder with pool.index + index_map.json (default backend/)
    ANONYMIZE   "1" -> `name` is replaced by the anonymized id (for demos / shareable output)
"""
import json
import os
import re
from collections import Counter
from datetime import datetime, timezone
from functools import lru_cache
from itertools import combinations, product
from math import comb, prod
from pathlib import Path
from typing import Optional

import duckdb
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .prepare_data import eligible

BACKEND = Path(__file__).resolve().parent
DB_PATH = os.environ.get("TALENT_DB", str(BACKEND / "talent_matcher.duckdb"))
INDEX_DIR = Path(os.environ.get("INDEX_DIR", str(BACKEND)))
ANONYMIZE = os.environ.get("ANONYMIZE") == "1"
DEFAULT_PROJECT = "PRJ-MAD-INS-01"
CV, TRACKER, INTERVIEW = "Parquet CV", "Tracker - Simulado", "Entrevista Confirmada"
SCORING_VERSION = "coverage-v1"
MAX_TEAMS = 50_000  # above this, the weakest individuals are pruned before enumerating teams

app = FastAPI(title="ConnectiNTT API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def db():
    return duckdb.connect(DB_PATH)


# ---------------------------------------------------------------- semantic search
@lru_cache(maxsize=1)
def _semantic():
    import faiss
    from sentence_transformers import SentenceTransformer
    imap = json.loads((INDEX_DIR / "index_map.json").read_text(encoding="utf-8"))
    return faiss.read_index(str(INDEX_DIR / "pool.index")), SentenceTransformer(imap["model"])


@lru_cache(maxsize=64)
def chunk_scores(query: str) -> dict:
    """FAISS search over every evidence chunk -> {chunk_id: cosine}."""
    index, model = _semantic()
    q = model.encode([query], normalize_embeddings=True)
    scores, ids = index.search(q, index.ntotal)
    return {int(i): float(s) for i, s in zip(ids[0], scores[0])}


@lru_cache(maxsize=256)
def text_score(query: str, text: str) -> float:
    """Cosine for evidence not in the index (confirmed interview quotes)."""
    _, model = _semantic()
    a, b = model.encode([query, text], normalize_embeddings=True)
    return float(a @ b)


# ---------------------------------------------------------------- loading
def load_brief(con, project_id):
    row = con.execute("SELECT brief FROM projects WHERE project_id = ?", [project_id]).fetchone()
    if not row:
        raise HTTPException(404, f"Unknown project_id {project_id}")
    return json.loads(row[0])


def resolve(brief, scenario=None, availability_scenario=None, sector_rule=None):
    """Pick sector rule + availability window at request time.
    `scenario` (A/B/C from the brief) is a preset; explicit `sector_rule` / `availability_scenario` override it.
    Nothing given -> the brief's default scenario."""
    if scenario and scenario not in brief["scenarios"]:
        raise HTTPException(422, f"scenario must be one of {list(brief['scenarios'])}")
    if not (scenario or availability_scenario or sector_rule):
        scenario = brief["default_scenario"]
    base = brief["scenarios"].get(scenario, {})
    avail = availability_scenario or base.get("availability_scenario") or brief["default_availability_scenario"]
    rule = sector_rule or base.get("sector_rule") or brief["default_sector_rule"]
    if avail not in brief["availability_scenarios"]:
        raise HTTPException(422, f"availability_scenario must be one of {list(brief['availability_scenarios'])}")
    if rule not in brief["sector_rules"]:
        raise HTTPException(422, f"sector_rule must be one of {list(brief['sector_rules'])}")
    label = next((k for k, v in brief["scenarios"].items()
                  if v == {"sector_rule": rule, "availability_scenario": avail}), "custom")
    return {"scenario": label, "sector_rule": rule, "availability_scenario": avail,
            "statuses": brief["availability_scenarios"][avail]}


def load_people(con, brief, sel, include_interviews=True):
    f = brief["mandatory_filters"]
    roles = list(f["roles"].values())
    cur = con.execute(f"""SELECT * FROM employees WHERE location = ?
        AND role_category IN ({','.join('?' * len(roles))}) ORDER BY id""", [f["ciudad"], *roles])
    cols = [d[0] for d in cur.description]
    people = {}
    for r in cur.fetchall():
        p = dict(zip(cols, r))
        if eligible(brief, sel["sector_rule"], sel["statuses"], p["sector"], json.loads(p["past_projects"]), p["disponibilidad"]):
            people[p["id"]] = p
    for p in people.values():
        p["shared_peers"] = json.loads(p["shared_peers"])
        p["evidence"] = []
        if not include_interviews:
            p.update(interview_confirmed=False, interview_quote=None, preferred_responsibility=None,
                     leadership_level=None, leadership_justification=None)
    if people:
        rows = con.execute(f"SELECT chunk_id, id, source, field_path, kind, level, value, text FROM evidence "
                           f"WHERE id IN ({','.join('?' * len(people))}) ORDER BY chunk_id", list(people)).fetchall()
        for cid, pid, src, path, kind, lvl, val, txt in rows:
            people[pid]["evidence"].append({"chunk_id": cid, "source": src, "field_path": path, "kind": kind,
                                            "level": lvl, "value": json.loads(val), "text": txt})
    return people


# ---------------------------------------------------------------- capabilities
def person_capabilities(p, brief):
    """{cap_id: [qualifying evidence]} from CV evidence and (only if confirmed) interview evidence."""
    out = {}
    quote = (p["interview_quote"] or "").lower() if p["interview_confirmed"] else ""
    for cap in brief["capabilities"]:
        hits = []
        for e in p["evidence"]:
            v = e["value"]
            if e["kind"] == "skill" and v["skill"] in cap.get("skills", []) and v["nivel"] >= cap["min_level"]:
                hits.append({**e, "strength": v["nivel"]})
            elif e["kind"] == "methodology" and v in cap.get("methodologies", []):
                hits.append({**e, "strength": 3})
            elif e["kind"] == "certification" and v["nombre"] in cap.get("certifications", []):
                hits.append({**e, "strength": 4})
            elif e["kind"] == "project" and "project_sector" in cap and v["cliente_sector"] == cap["project_sector"] \
                    and cap.get("project_name_contains", "").lower() in v["nombre"].lower():
                hits.append({**e, "strength": 3})
        if p["interview_confirmed"]:
            lvl = p["leadership_level"]
            if "interview_min_leadership" in cap and lvl and lvl >= cap["interview_min_leadership"]:
                hits.append({"chunk_id": None, "source": INTERVIEW, "field_path": "interviews.leadership_level",
                             "kind": "interview", "level": lvl, "value": lvl, "strength": lvl,
                             "text": f"{p['leadership_justification'] or f'Leadership level {lvl}'} Quote: \"{p['interview_quote']}\""})
            terms = cap.get("skills", []) + cap.get("certifications", []) + cap.get("methodologies", [])
            for t in terms:
                if quote and re.search(r"(?<!\w)" + re.escape(t.lower()) + r"(?!\w)", quote):
                    hits.append({"chunk_id": None, "source": INTERVIEW, "field_path": "interviews.interview_quote",
                                 "kind": "interview", "level": None, "value": p["interview_quote"], "strength": 3,
                                 "text": f"Interview quote mentions '{t}': \"{p['interview_quote']}\""})
                    break
        if hits:
            out[cap["id"]] = hits
    return out


def sem(e, query):
    return chunk_scores(query).get(e["chunk_id"], 0.0) if e["chunk_id"] is not None else text_score(query, e["text"])


def person_semantic(p, caps, query):
    """Best cosine between query and this person's evidence (CV chunks + confirmed interview)."""
    vals = [sem(e, query) for e in p["evidence"]] + [sem(e, query) for hs in caps.values() for e in hs if e["chunk_id"] is None]
    return max(vals, default=0.0)


def team_score(members, caps_by, sem_by, brief):
    """Reproducible ranking key. Higher is better; ties fall to ids ascending.
    1) coverage = sum of weights of capabilities covered by at least one member
    2) depth    = sum over covered capabilities of the best evidence strength (skill nivel; cert 4; project/method 3; interview = level)
    3) semantic = sum of each member's best evidence cosine to the query (rounded to 4 dp)
    """
    covered = {}
    for cap in brief["capabilities"]:
        best = max((e["strength"] for m in members for e in caps_by[m].get(cap["id"], [])), default=None)
        if best is not None:
            covered[cap["id"]] = best
    weights = {c["id"]: c["weight"] for c in brief["capabilities"]}
    coverage = sum(weights[c] for c in covered)
    depth = sum(covered.values())
    semantic = round(sum(sem_by[m] for m in members), 4)
    return {"coverage": coverage, "max_coverage": sum(weights.values()), "depth": depth, "semantic": semantic,
            "covered": sorted(covered)}


def rank_key(score, ids):
    return (-score["coverage"], -score["depth"], -score["semantic"], tuple(ids))


def composition(brief, roles=None, team_size=None):
    """{role: count} in the brief's role order, or None when only a size other than the default was given
    (the PM must confirm how to split it). No roles and no size (or the default size) -> 1 per required role."""
    allowed = list(brief["mandatory_filters"]["roles"])
    if roles:
        c = Counter()
        for r in roles:
            if r.role not in allowed:
                raise HTTPException(422, f"role must be one of {allowed}")
            c[r.role] += r.count
        comp = {r: c[r] for r in allowed if c[r]}
        if team_size is not None and team_size != sum(comp.values()):
            raise HTTPException(422, f"team_size {team_size} does not match the role counts (total {sum(comp.values())})")
        return comp
    if team_size in (None, len(brief["required_roles"])):
        return {r: 1 for r in brief["required_roles"]}
    return None


def composition_options(brief, n):
    """Every way to split n people across the engine's two roles, for the PM to confirm."""
    a, b = list(brief["mandatory_filters"]["roles"])
    return [[{"role": r, "count": k} for r, k in ((a, i), (b, n - i)) if k] for i in range(n, -1, -1)]


def slot_labels(ids, role_of):
    """id -> slot. A role held by one person keeps its plain name; repeated roles are numbered (#1, #2) in team order."""
    total, seen, out = Counter(role_of(i) for i in ids), Counter(), {}
    for i in ids:
        r = role_of(i)
        seen[r] += 1
        out[i] = f"{r} #{seen[r]}" if total[r] > 1 else r
    return out


class Ctx:
    """Everything needed to score teams for one project/scenario/query."""

    def __init__(self, con, project_id, sel=None, query_text=None, include_interviews=True, comp=None):
        self.brief = load_brief(con, project_id)
        self.sel = resolve(self.brief, **(sel or {}))
        self.scenario = self.sel["scenario"]
        self.query = (query_text or "").strip() or self.brief["default_query_text"]
        self.people = load_people(con, self.brief, self.sel, include_interviews)
        self.caps = {pid: person_capabilities(p, self.brief) for pid, p in self.people.items()}
        self.sem = {pid: person_semantic(p, self.caps[pid], self.query) for pid, p in self.people.items()}
        self.capdef = {c["id"]: c for c in self.brief["capabilities"]}
        self.roles = self.brief["required_roles"]
        self.comp = comp or composition(self.brief)

    def pool(self, role):
        return sorted(pid for pid, p in self.people.items() if p["role_category"] == role)

    def teams_possible(self):
        return prod(comb(len(self.pool(r)), k) for r, k in self.comp.items())

    def gaps(self):
        return [{"role": r, "requested": k, "available": len(self.pool(r)), "missing": k - len(self.pool(r))}
                for r, k in self.comp.items() if len(self.pool(r)) < k]

    def search_pools(self):
        """Per-role candidates to enumerate. Exhaustive up to MAX_TEAMS possible teams."""
        pools = {r: self.pool(r) for r in self.comp}
        # ponytail: drops the individually weakest candidate of the biggest pool until the team count fits;
        # a beam search over partial teams if pruned results ever look wrong.
        while prod(comb(len(pools[r]), k) for r, k in self.comp.items()) > MAX_TEAMS:
            r = max(pools, key=lambda r: len(pools[r]) - self.comp[r])
            pools[r] = sorted(sorted(pools[r], key=lambda m: rank_key(self.score([m]), [m]))[:-1])
        return pools

    def teams(self):
        """Every distinct team of the composition: combinations inside a role, so order never duplicates a team.
        ids are ordered by role (brief order) then id; for 1 DE + 1 BA this is the old (DE, BA) pair."""
        pools = self.search_pools()
        return [tuple(i for part in t for i in part)
                for t in product(*(combinations(pools[r], k) for r, k in self.comp.items()))]

    pairs = teams  # backwards-compatible name

    def score(self, ids):
        return team_score(ids, self.caps, self.sem, self.brief)

    def ranked(self):
        scored = [(ids, self.score(ids)) for ids in self.teams()]
        return sorted(scored, key=lambda x: rank_key(x[1], x[0]))

    def require(self, ids):
        missing = [i for i in ids if i not in self.people]
        if missing:
            raise HTTPException(422, f"Not in the eligible pool for scenario '{self.scenario}': {missing}")
        if len(set(ids)) != len(ids):
            raise HTTPException(422, "A person can hold only one slot in the team")
        if Counter(self.people[i]["role_category"] for i in ids) != Counter(self.comp):
            raise HTTPException(422, f"Team must match the composition {self.comp}")

    def slots(self, ids):
        return slot_labels(ids, lambda i: self.people[i]["role_category"])

    def alternatives(self, base_ids, ranked, per_slot=1):
        """Per slot: best-ranked teams that keep every other member and replace only that slot."""
        base, slots, out = set(base_ids), self.slots(base_ids), []
        for m in base_ids:
            for ids, s in [(i, s) for i, s in ranked if base - set(i) == {m}][:per_slot]:
                alt = next(iter(set(ids) - base))
                cmp = self.compare(list(base_ids), list(ids))
                tag = ("Adds " + ", ".join(g["label"] for g in cmp["gained"])) if cmp["gained"] else \
                      ("Loses " + ", ".join(l["label"] for l in cmp["lost"])) if cmp["lost"] else "Same capability coverage"
                out.append({"id": alt, "name": alt if ANONYMIZE else self.people[alt]["name"],
                            "role_category": self.people[m]["role_category"], "slot": slots[m],
                            "short_tag": tag, "replaces": m, "score": s, "team_ids": list(ids),
                            "capabilities_gained": [g["id"] for g in cmp["gained"]],
                            "capabilities_lost": [l["id"] for l in cmp["lost"]]})
        return out

    # ------------------------------------------------------------ views
    def ev_view(self, e):
        return {"claim": e["text"], "source": e["source"], "field_path": e["field_path"], "value": e["value"],
                "semantic_score": round(sem(e, self.query), 4)}

    def assignment(self, ids):
        """cap -> member: sole holder, else the capability's owner role."""
        out = {}
        for cid in self.score(ids)["covered"]:
            holders = [m for m in ids if cid in self.caps[m]]
            owner = [m for m in holders if self.people[m]["role_category"] == self.capdef[cid]["owner"]]
            out[cid] = (owner or holders)[0]
        return out

    def member_view(self, pid, ids):
        p, caps = self.people[pid], self.caps[pid]
        mine = [c for c, m in self.assignment(ids).items() if m == pid]
        mine.sort(key=lambda c: (-self.capdef[c]["weight"], c))
        # best-matching evidence per assigned capability first, then the rest; ordered by semantic score
        best = [max(caps[c], key=lambda e: sem(e, self.query)) for c in mine]
        ev = sorted(best, key=lambda e: -sem(e, self.query)) + sorted((e for c in mine for e in caps[c]), key=lambda e: -sem(e, self.query))
        seen, top = set(), []
        for e in ev:
            if e["field_path"] not in seen:
                seen.add(e["field_path"])
                top.append(e)
        badges = [CV, TRACKER] + ([INTERVIEW] if p["interview_confirmed"] else [])
        questions = self.questions(pid, ids)
        return {
            "id": pid,
            "name": pid if ANONYMIZE else p["name"],
            "role_category": p["role_category"],
            "slot": self.slots(ids)[pid],
            "raw_role": p["raw_role"],
            "source_badges": badges,
            "assigned_responsibility": "; ".join(self.capdef[c]["label"] for c in mine) or "No capability uniquely assigned",
            "why_this_person": " | ".join(f"\"{e['text']}\" [{e['source']} · {e['field_path']}]" for e in top[:3]) or "No qualifying evidence",
            "pending_point": questions[0] if questions else None,
            "leadership_level": p["leadership_level"] if p["interview_confirmed"] else None,
            "leadership_justification": p["leadership_justification"] if p["interview_confirmed"] else None,
            "preferred_responsibility": p["preferred_responsibility"] if p["interview_confirmed"] else None,
            "interview_confirmed": bool(p["interview_confirmed"]),
            # --- extensions
            "seniority": {"value": p["seniority"], "source": CV, "field_path": "nivel_seniority"},
            "availability": {"status": p["disponibilidad"], "source": CV, "field_path": "disponibilidad",
                             "available_from": p["available_from"], "allocation_pct": p["allocation_pct"],
                             "tracker_source": TRACKER},
            "capabilities": mine,
            "evidence": [self.ev_view(e) for e in top],
            "unresolved_questions": questions,
        }

    def questions(self, pid, ids):
        p, q = self.people[pid], []
        if not p["interview_confirmed"] or p["leadership_level"] is None:
            soft = [e["value"] for e in p["evidence"] if e["kind"] == "soft_skill"]
            q.append("Leadership level unknown: pending wrap-up interview"
                     + (" (CV soft skill 'Liderazgo' is self-declared, not evidence)" if "Liderazgo" in soft else ""))
        if not p["interview_confirmed"] or not p["preferred_responsibility"]:
            q.append("Preferred responsibility not confirmed by the employee")
        if p["disponibilidad"] != "En banca":
            q.append(f"Parquet says '{p['disponibilidad']}': exact start date inside the 3-month window is unknown; confirm in Tracker")
        else:
            q.append("Start date 'Next Monday' and 100% allocation are simulated Tracker values; confirm in Tracker")
        for other in ids:
            for sp in p["shared_peers"]:
                if other != pid and sp["peer_id"] == other:
                    q.append(f"Both CVs list {', '.join(sp['same_project_titles'])}; a matching title does not prove they worked together — confirm")
        return q

    def alignment(self, ids):
        crit = self.brief["critical_responsibilities"]

        def canon(text):
            t = (text or "").lower()
            return next((k for k, kws in crit.items() if any(w in t for w in kws)), None)

        conf = [m for m in ids if self.people[m]["interview_confirmed"] and self.people[m]["preferred_responsibility"]]
        keys = {m: canon(self.people[m]["preferred_responsibility"]) for m in conf}
        if len(conf) == len(ids) and len(set(keys.values())) == 1 and None not in keys.values():
            k = next(iter(keys.values()))
            return {"overlap": True, "responsibility": k,
                    "note": f"Align before kickoff: {' and '.join(ids)} both confirmed they want to own '{k.replace('_', ' ')}'. "
                            f"Agree a single owner with the insurance stakeholder."}
        pending = [m for m in ids if m not in conf]
        if pending:
            return {"overlap": False, "responsibility": None,
                    "note": f"No responsibility overlap flagged. Preferred responsibilities still unconfirmed for: {', '.join(pending)}."}
        return {"overlap": False, "responsibility": None,
                "note": "No overlap: confirmed preferences differ — " +
                        "; ".join(f"{m}: {self.people[m]['preferred_responsibility']}" for m in ids)}

    def compare(self, before, after):
        sb, sa = self.score(before), self.score(after)
        def caps_ev(cid, ids):
            return [{"id": cid, "label": self.capdef[cid]["label"],
                     "evidence": [{**self.ev_view(e), "employee_id": m} for m in ids for e in self.caps[m].get(cid, [])][:3]}]
        gained = [x for c in sa["covered"] if c not in sb["covered"] for x in caps_ev(c, after)]
        lost = [x for c in sb["covered"] if c not in sa["covered"] for x in caps_ev(c, before)]
        retained = [x for c in sa["covered"] if c in sb["covered"] for x in caps_ev(c, after)]
        return {"score_before": sb, "score_after": sa, "gained": gained, "retained": retained, "lost": lost}


def evaluate_payload(con, project_id, sel, query_text, comp=None, team_ids=None, per_slot=1):
    ctx = Ctx(con, project_id, sel, query_text, comp=comp)
    out = {
        "status": "ok",
        "team_size": sum(ctx.comp.values()),
        "composition": [{"role": r, "count": k} for r, k in ctx.comp.items()],
        "project_id": project_id,
        "scenario": ctx.sel["scenario"],
        "sector_rule": ctx.sel["sector_rule"],
        "availability_scenario": ctx.sel["availability_scenario"],
        "pool_counts": {r: len(ctx.pool(r)) for r in ctx.roles},
        "query_text": ctx.query,
        "role_gaps": ctx.gaps(),
    }
    if out["role_gaps"]:
        return {**out, "status": "gap", "teams_possible": 0, "pairs_eligible": 0, "combinations_evaluated": 0,
                "teams_evaluated": 0, "proposed_team": [], "alternatives": [], "top_pairs": [],
                "message": "; ".join(f"{g['role']}: {g['requested']} requested, {g['available']} eligible "
                                     f"({g['missing']} missing)" for g in out["role_gaps"])}
    ranked = ctx.ranked()
    best_ids, best = ranked[0]
    base_ids = list(best_ids)
    if team_ids:
        ctx.require(team_ids)
        base_ids = list(team_ids)
    al = ctx.alignment(best_ids)

    diff_summary, diff_detail = None, None
    if any(p["interview_confirmed"] for p in ctx.people.values()):
        base = Ctx(con, project_id, sel, query_text, include_interviews=False, comp=ctx.comp)
        b_ids, b_s = base.ranked()[0]
        added = {pid: sorted({c for c, hs in ctx.caps[pid].items() for e in hs if e["source"] == INTERVIEW})
                 for pid, p in ctx.people.items() if p["interview_confirmed"]}
        diff_detail = {"initial_team": list(b_ids), "initial_score": b_s, "current_team": list(best_ids),
                       "current_score": best, "interview_capabilities": added}
        diff_summary = (f"Initial CV-only proposal {' + '.join(b_ids)} (coverage {b_s['coverage']}). "
                        f"With confirmed interviews: {' + '.join(best_ids)} (coverage {best['coverage']}). "
                        "Interview evidence: " + "; ".join(f"{k}: {', '.join(v) or 'no new capability'}" for k, v in added.items()))
    possible = ctx.teams_possible()
    return {
        **out,
        "combinations_evaluated": len(ranked),
        "proposed_team": [ctx.member_view(m, best_ids) for m in best_ids],
        "alignment_note": al["note"],
        "alternatives": ctx.alternatives(base_ids, ranked, per_slot),
        "diff_summary": diff_summary,
        # --- extensions
        "teams_possible": possible,
        "teams_evaluated": len(ranked),
        "search": "exhaustive" if len(ranked) == possible else f"pruned to at most {MAX_TEAMS} teams by individual score",
        "pairs_eligible": possible,
        "score": best,
        "responsibility_overlap": al["overlap"],
        "uncovered_capabilities": [c for c in ctx.capdef if c not in best["covered"]],
        "top_pairs": [{"team_ids": list(i), "score": s} for i, s in ranked[:5]],
        "current_team": [ctx.member_view(m, base_ids) for m in base_ids] if team_ids else None,
        "current_score": ctx.score(base_ids) if team_ids else None,
        "scoring": {"version": SCORING_VERSION,
                    "rule": "rank by coverage desc, depth desc, semantic desc, then team ids (role order, id asc) asc"},
        "diff_detail": diff_detail,
    }


# ---------------------------------------------------------------- interview rubric
LEVEL_RULES = [  # (level, patterns) checked in order; first sentence hit wins
    (5, [r"varios equipos", r"distintos equipos", r"transversal", r"cross[- ]team", r"multiple teams"]),
    (4, [r"decid\w* (las )?prioridades", r"decid\w* el alcance", r"prioridades de todo el proyecto", r"defin\w* el alcance",
         r"lider\w* el proyecto", r"set (the )?priorities", r"decided (the )?(scope|priorities)", r"led the project"]),
    (3, [r"coordin\w*", r"organic\w* las pruebas", r"coordinated", r"organi[sz]ed the (tests|testing|release)"]),
    (2, [r"\bejecut\w*", r"\bdesarroll\w*", r"\bimplement\w*", r"\bconstru\w*", r"me encargaba de", r"\bI (built|implemented|developed|executed)\b"]),
]
PREF = r"(prefier\w*|preferir\w*|me gustar\w*|quiero|querr\w*|me encantar\w*|I(?:'d| would)? (?:prefer|like|want))"


def interpret(transcript):
    sentences = [s.strip() for s in re.split(r"(?<=[.!?¿¡])\s+|\n+", transcript) if s.strip()]
    level, quote, rule = None, None, None
    for lvl, pats in LEVEL_RULES:
        for s in sentences:
            low = s.lower()
            for pat in pats:
                m = re.search(pat, low)
                if m and not re.search(r"\bno\s+(\w+\s+)?$", low[:m.start()]):
                    level, quote, rule = lvl, s, pat
                    break
            if level:
                break
        if level:
            break
    pref_sentence = next((s for s in sentences if re.search(PREF, s, re.I)), None)
    preferred = None
    if pref_sentence:
        m = re.search(PREF + r"\s*(.*)", pref_sentence, re.I)
        preferred = m.group(2).strip(" .") or pref_sentence
    just = {5: "Level 5: Set priorities or scope across multiple teams/the whole programme.",
            4: "Level 4: Owned project-wide prioritization/scope decisions rather than isolated task coordination.",
            3: "Level 3: Bounded operational coordination (e.g. coordinating tests of a delivery).",
            2: "Level 2: Individual execution of assigned tasks without coordination."}
    return {"leadership_level": level, "extracted_quote": quote or pref_sentence,
            "leadership_justification": just.get(level), "preferred_responsibility": preferred, "matched_rule": rule,
            "follow_up_question": None if level else
            "¿Puedes darme un ejemplo concreto de una decisión que tomaste tú: ejecutabas tareas, coordinabas a otros o decidías prioridades/alcance?"}


# ---------------------------------------------------------------- API models
class RoleCount(BaseModel):
    role: str
    count: int = Field(..., ge=1, le=10)


class EvaluateIn(BaseModel):
    team_size: Optional[int] = Field(None, ge=1, le=20)
    roles: Optional[list[RoleCount]] = None
    team_ids: Optional[list[str]] = None  # current team: its member views and per-slot alternatives are returned
    alternatives_per_slot: int = Field(1, ge=1, le=5)
    query_text: Optional[str] = None
    project_id: str = DEFAULT_PROJECT
    availability_scenario: Optional[str] = None
    scenario: Optional[str] = None
    sector_rule: Optional[str] = None

    def sel(self):
        return {"scenario": self.scenario, "availability_scenario": self.availability_scenario, "sector_rule": self.sector_rule}


class SubstituteIn(BaseModel):
    current_team_ids: list[str] = Field(..., min_length=1)
    new_candidate_id: Optional[str] = None
    replace_id: Optional[str] = None  # which member leaves; required when the role has several people
    roles: Optional[list[RoleCount]] = None
    voice_instruction: Optional[str] = None
    project_id: str = DEFAULT_PROJECT
    availability_scenario: Optional[str] = None
    scenario: Optional[str] = None
    sector_rule: Optional[str] = None

    def sel(self):
        return {"scenario": self.scenario, "availability_scenario": self.availability_scenario, "sector_rule": self.sector_rule}
    query_text: Optional[str] = None


class InterpretIn(BaseModel):
    employee_id: str
    transcript: str = Field(..., min_length=1)


class ConfirmIn(BaseModel):
    employee_id: str
    interview_quote: str = Field(..., min_length=1)
    preferred_responsibility: Optional[str] = None
    leadership_level: Optional[int] = Field(None, ge=1, le=5)
    leadership_justification: Optional[str] = None


class ApproveIn(BaseModel):
    team_ids: list[str] = Field(..., min_length=1)
    roles: Optional[list[RoleCount]] = None
    alignment_agreed: str = ""
    project_id: str = DEFAULT_PROJECT
    availability_scenario: Optional[str] = None
    scenario: Optional[str] = None
    sector_rule: Optional[str] = None

    def sel(self):
        return {"scenario": self.scenario, "availability_scenario": self.availability_scenario, "sector_rule": self.sector_rule}


def team_ctx(con, body, ids, query_text=None):
    """Context whose composition is the request's roles; without roles, 1 per role for 2 people, else the team's own."""
    brief = load_brief(con, body.project_id)
    comp = composition(brief, body.roles, len(ids))
    ctx = Ctx(con, body.project_id, body.sel(), query_text, comp=comp)
    if comp is None:
        missing = [i for i in ids if i not in ctx.people]
        if missing:
            raise HTTPException(422, f"Not in the eligible pool for scenario '{ctx.scenario}': {missing}")
        c = Counter(ctx.people[i]["role_category"] for i in ids)
        ctx.comp = {r: c[r] for r in brief["mandatory_filters"]["roles"] if c[r]}
    ctx.require(ids)
    return ctx


def employee_exists(con, emp_id):
    if not con.execute("SELECT 1 FROM employees WHERE id = ?", [emp_id]).fetchone():
        raise HTTPException(404, f"Unknown employee_id {emp_id}")


def latest_approval(con, project_id):
    row = con.execute("SELECT availability_scenario, team_ids, alignment_agreed, kickoff_summary, approved_at, sector_rule FROM approvals "
                      "WHERE project_id = ? ORDER BY approved_at DESC LIMIT 1", [project_id]).fetchone()
    if not row:
        return None
    avail, ids, agreed, summary, at, rule = row
    ids = json.loads(ids)
    ctx = Ctx(con, project_id, {"availability_scenario": avail, "sector_rule": rule})
    roles = Counter(ctx.people[m]["role_category"] for m in ids if m in ctx.people)
    return {"team_ids": ids, "availability_scenario": avail, "sector_rule": ctx.sel["sector_rule"], "scenario": ctx.scenario, "alignment_agreed": agreed, "kickoff_summary": summary,
            "approved_at": at, "composition": [{"role": r, "count": k} for r, k in roles.items()],
            "members": [ctx.member_view(m, ids) for m in ids if m in ctx.people]}


# ---------------------------------------------------------------- endpoints
@app.get("/api/project/current")
def project_current(project_id: str = DEFAULT_PROJECT, availability_scenario: Optional[str] = None,
                    scenario: Optional[str] = None, sector_rule: Optional[str] = None):
    with db() as con:
        brief = load_brief(con, project_id)
        sel = resolve(brief, scenario, availability_scenario, sector_rule)
        people = load_people(con, brief, sel)
        counts = {r: sum(1 for p in people.values() if p["role_category"] == r) for r in ("Data Engineer", "Business Analyst")}
        return {
            "project_id": project_id, "title": brief["title"], "location": brief["location"],
            "start_date": brief["start_date"], "allocation": brief["allocation"], "required_roles": brief["required_roles"],
            "total_combinations": counts["Data Engineer"] * counts["Business Analyst"], "pool_counts": counts,
            "tracker_notice": brief["tracker_notice"],
            # --- extensions
            "scenario": sel["scenario"], "sector_rule": sel["sector_rule"], "availability_scenario": sel["availability_scenario"],
            "scenarios": brief["scenarios"], "sector_rules": brief["sector_rules"],
            "available_scenarios": brief["availability_scenarios"],
            "approved_team": latest_approval(con, project_id),
            "role_options": list(brief["mandatory_filters"]["roles"]),
        }


@app.post("/api/team/evaluate")
def team_evaluate(body: EvaluateIn):
    """roles=[{role, count}] sets the composition (team_size is their sum). Only a team_size other than 2 -> the PM confirms a split."""
    with db() as con:
        brief = load_brief(con, body.project_id)
        comp = composition(brief, body.roles, body.team_size)
        if comp is None:
            return {"status": "composition_required", "team_size": body.team_size,
                    "message": f"How should the {body.team_size} people be split across roles? Confirm one option and send it as roles.",
                    "options": composition_options(brief, body.team_size)}
        return evaluate_payload(con, body.project_id, body.sel(), body.query_text, comp, body.team_ids, body.alternatives_per_slot)


@app.post("/api/team/substitute")
def team_substitute(body: SubstituteIn):
    """Preview only: never writes to the DB, so an approved team is untouched."""
    team = body.current_team_ids
    new_id, old_id = body.new_candidate_id, body.replace_id
    if body.voice_instruction:
        named = re.findall(r"emp_(?:ba|de)_\d+", body.voice_instruction.lower())
        new_id = new_id or next((i for i in named if i not in team), None)
        old_id = old_id or next((i for i in named if i in team), None)
    if not new_id:
        raise HTTPException(422, "Provide new_candidate_id (or a voice_instruction naming one, e.g. 'swap in emp_ba_03')")
    with db() as con:
        ctx = team_ctx(con, body, team, body.query_text)
        if new_id not in ctx.people:
            raise HTTPException(422, f"{new_id} is not in the eligible pool for scenario '{ctx.scenario}'")
        if new_id in team:
            raise HTTPException(422, f"{new_id} is already in the team")
        role = ctx.people[new_id]["role_category"]
        same = [m for m in team if ctx.people[m]["role_category"] == role]
        if old_id is None:
            if len(same) != 1:
                raise HTTPException(422, f"The team has {len(same)} {role}s: send replace_id, one of {same}" if same
                                    else f"The team has no {role} to replace")
            old_id = same[0]
        if old_id not in same:
            raise HTTPException(422, f"replace_id must be a {role} in the team: {same}")
        after = [new_id if m == old_id else m for m in body.current_team_ids]
        cmp = ctx.compare(body.current_team_ids, after)
        name = (lambda i: i) if ANONYMIZE else (lambda i: ctx.people[i]["name"])
        fmt = lambda xs: "; ".join(f"{x['label']} — " + " / ".join(f"\"{e['claim']}\" [{e['source']} · {e['employee_id']}.{e['field_path']}]"
                                                              for e in x["evidence"][:1]) for x in xs) or "None"
        return {
            "updated_team": [ctx.member_view(m, after) for m in after],
            "swap_impact": {
                "replaced_name": name(old_id), "new_name": name(new_id),
                "capability_gained": fmt(cmp["gained"]),
                "capability_lost": fmt(cmp["lost"]),
                "new_alignment_note": ctx.alignment(after)["note"],
                # --- extensions
                "replaced_id": old_id, "new_id": new_id, "replaced_slot": ctx.slots(team)[old_id],
                "capability_retained": [x["label"] for x in cmp["retained"]],
                "comparison": cmp,
                "team_before": [ctx.member_view(m, body.current_team_ids) for m in body.current_team_ids],
            },
            "preview_only": True,
        }


@app.post("/api/interview/interpret")
def interview_interpret(body: InterpretIn):
    """Returns a DRAFT. Nothing is stored until /api/interview/confirm."""
    with db() as con:
        employee_exists(con, body.employee_id)
    r = interpret(body.transcript)
    return {"employee_id": body.employee_id, "extracted_quote": r["extracted_quote"],
            "preferred_responsibility": r["preferred_responsibility"], "leadership_level": r["leadership_level"],
            "leadership_justification": r["leadership_justification"], "follow_up_question": r["follow_up_question"],
            "status": "draft", "requires_employee_confirmation": True, "matched_rule": r["matched_rule"]}


@app.post("/api/interview/confirm")
def interview_confirm(body: ConfirmIn):
    with db() as con:
        employee_exists(con, body.employee_id)
        vals = [body.interview_quote, body.preferred_responsibility, body.leadership_level, body.leadership_justification]
        con.execute("INSERT OR REPLACE INTO interviews VALUES (?, ?, ?, ?, ?, now())", [body.employee_id, *vals])
        con.execute("UPDATE employees SET interview_quote = ?, preferred_responsibility = ?, leadership_level = ?, "
                    "leadership_justification = ?, interview_confirmed = TRUE WHERE id = ?", [*vals, body.employee_id])
    return {"status": "confirmed", "employee_id": body.employee_id}


@app.post("/api/project/approve")
def project_approve(body: ApproveIn):
    with db() as con:
        ctx = team_ctx(con, body, body.team_ids)
        at = datetime.now(timezone.utc).isoformat()
        members = [ctx.member_view(m, body.team_ids) for m in body.team_ids]
        open_q = sum(len(m["unresolved_questions"]) for m in members)
        summary = (f"{ctx.brief['title']} ({body.project_id}): "
                   + "; ".join(f"{m['id']} ({m['role_category']}) owns {m['assigned_responsibility']}" for m in members)
                   + f". Agreed: {body.alignment_agreed or 'nothing recorded'}. Open questions to close at kickoff: {open_q}.")
        con.execute("INSERT INTO approvals (project_id, availability_scenario, sector_rule, team_ids, alignment_agreed, "
                    "kickoff_summary, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    [body.project_id, ctx.sel["availability_scenario"], ctx.sel["sector_rule"], json.dumps(body.team_ids),
                     body.alignment_agreed, summary, at])
    return {"status": "approved", "approved_at": at, "kickoff_summary": summary,
            "project_id": body.project_id, "team_ids": body.team_ids, "scenario": ctx.scenario,
            "slots": ctx.slots(body.team_ids),
            "sector_rule": ctx.sel["sector_rule"], "availability_scenario": ctx.sel["availability_scenario"]}


# ---------------------------------------------------------------- Enrique voice endpoints
# The ElevenLabs client tools in src/lib/voice/tools.ts call these. Events, PM feedback and voice profiles are kept
# as JSON in one table so they survive reloads and are shared by everyone viewing the published app.
EVENT_DEFAULTS = {"title": "Claims dashboard · Team validation",
                  "challenge": "Turn a messy claims extract into a trustworthy KPI and present the result together.",
                  "criteria": ["Responsibility split", "Data checks", "Conflict resolution", "Clear communication"]}


def voice_db():
    con = db()
    con.execute("CREATE TABLE IF NOT EXISTS voice_records (kind VARCHAR, key VARCHAR, data VARCHAR, updated_at TIMESTAMP, "
                "PRIMARY KEY (kind, key))")
    return con


def voice_put(con, kind, key, data):
    con.execute("INSERT OR REPLACE INTO voice_records VALUES (?, ?, ?, now())", [kind, key, json.dumps(data, ensure_ascii=False)])


def voice_get(con, kind, key):
    row = con.execute("SELECT data FROM voice_records WHERE kind = ? AND key = ?", [kind, key]).fetchone()
    return json.loads(row[0]) if row else None


def engine_id(con, emp_id, name=None):
    """The engine id for a voice employee_id: an emp_* id as is, otherwise a case-insensitive name match, else None."""
    if con.execute("SELECT 1 FROM employees WHERE id = ?", [emp_id]).fetchone():
        return emp_id
    for value in (name, emp_id):
        if value:
            row = con.execute("SELECT id FROM employees WHERE lower(name) = lower(?)", [str(value).strip()]).fetchone()
            if row:
                return row[0]
    return None


@app.post("/api/employees/{emp_id}/profile-voice-update")
def profile_voice_update(emp_id: str, body: dict):
    """Saves the voice profile. For an engine employee the transcript also becomes a confirmed interview, so the next
    /api/team/evaluate uses it (the agent reads the summary back and gets the employee's OK before calling the tool)."""
    transcript = str(body.get("voice_transcript") or "").strip()
    with voice_db() as con:
        eid = engine_id(con, emp_id, body.get("name"))
        interview = None
        if eid and transcript:
            r = interpret(transcript)
            preferred = r["preferred_responsibility"] or (str(body.get("career_preferences") or "").strip() or None)
            vals = [r["extracted_quote"] or transcript, preferred, r["leadership_level"], r["leadership_justification"]]
            con.execute("INSERT OR REPLACE INTO interviews VALUES (?, ?, ?, ?, ?, now())", [eid, *vals])
            con.execute("UPDATE employees SET interview_quote = ?, preferred_responsibility = ?, leadership_level = ?, "
                        "leadership_justification = ?, interview_confirmed = TRUE WHERE id = ?", [*vals, eid])
            interview = {**r, "preferred_responsibility": preferred, "status": "confirmed"}
        key = eid or emp_id
        previous = voice_get(con, "profile", key) or {}
        fields = ("name", "career_preferences", "work_style_and_constraints", "differentiator_notes", "voice_transcript")
        profile = {**previous, **{f: body[f] for f in fields if body.get(f) is not None},
                   "employee_id": key, "status": str(body.get("new_status") or previous.get("status") or "AVAILABLE"),
                   "interviewed": True, "engine_employee_id": eid, "interview": interview or previous.get("interview"),
                   "updated_at": datetime.now(timezone.utc).isoformat()}
        voice_put(con, "profile", key, profile)
    return profile


@app.post("/api/events/team-functioning")
def team_event(body: dict):
    ids = body.get("selected_employee_ids") or []
    ids = [ids] if isinstance(ids, str) else [str(i) for i in ids]
    event = {**EVENT_DEFAULTS, **{k: v for k, v in body.items() if v not in (None, "", [])},
             "event_id": f"evt_{int(datetime.now().timestamp() * 1000)}", "selected_employee_ids": ids,
             "created_at": datetime.now(timezone.utc).isoformat()}
    with voice_db() as con:
        voice_put(con, "event", event["event_id"], event)
    return event


def feedback_rows(con, body):
    rows = []
    for a in body.get("member_adjustments") or []:
        if isinstance(a, dict) and a.get("employee_id"):
            prev = voice_get(con, "feedback", str(a["employee_id"])) or {}
            rows.append({**a, "employee_id": str(a["employee_id"]), "before": prev.get("validated_feedback") or "No validated feedback recorded",
                         "after": a.get("change") or a.get("after") or body.get("pm_feedback_text") or ""})
    return rows


@app.post("/api/feedback/preview")
def feedback_preview(body: dict):
    """Preview only: nothing is stored until /api/feedback/adjust with human_approved=true."""
    with voice_db() as con:
        return {"status": "PREVIEW_READY", "event_id": body.get("event_id"), "member_adjustments": feedback_rows(con, body),
                "requires_human_approval": True}


@app.post("/api/feedback/adjust")
def feedback_adjust(body: dict):
    if body.get("human_approved") is not True:
        raise HTTPException(403, "PM feedback is stored only after explicit human approval (human_approved=true)")
    with voice_db() as con:
        rows = feedback_rows(con, body)
        at = datetime.now(timezone.utc).isoformat()
        for r in rows:
            prev = voice_get(con, "feedback", r["employee_id"]) or {}
            history = prev.get("history", []) + [{"event_id": body.get("event_id"), "change": r["after"], "at": at}]
            voice_put(con, "feedback", r["employee_id"], {"validated_feedback": r["after"], "history": history, "updated_at": at})
    return {"status": "UPDATED", "updated": [r["employee_id"] for r in rows], "member_adjustments": rows, "approved_at": at}


@app.get("/api/voice/state")
def voice_state():
    """Everything Enrique has stored, so the app shows it again after a reload or on another device."""
    with voice_db() as con:
        rows = con.execute("SELECT kind, key, data FROM voice_records").fetchall()
    out = {"profiles": {}, "feedback": {}, "events": {}}
    for kind, key, data in rows:
        out[{"profile": "profiles", "feedback": "feedback", "event": "events"}[kind]][key] = json.loads(data)
    return out
