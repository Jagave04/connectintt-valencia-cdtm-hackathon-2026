"""Data pipeline: profiles.parquet -> DuckDB + FAISS evidence index.

Run from the project root:
    .venv/Scripts/python backend/prepare_data.py [--parquet profiles.parquet] [--db backend/talent_matcher.duckdb] [--out-dir backend]

Without --parquet it reads ./profiles.parquet if present, otherwise it generates invented sample profiles
(make_sample_data.py).

The Parquet is read read-only. Pools are derived from the project brief's
filters (never truncated). Re-running rebuilds employees/evidence but keeps the
`interviews` and `approvals` tables untouched.
"""
import argparse
import json
import sys
import unicodedata
from pathlib import Path

import duckdb

BACKEND = Path(__file__).resolve().parent
ROOT = BACKEND.parent
NO_CONSTA = "No consta en CV"
MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
ROLE_PREFIX = {"Business Analyst": "ba", "Data Engineer": "de"}


def clean(v):
    """NFC + trim for strings; recurse into lists/dicts. Nulls stay None (displayed as NO_CONSTA)."""
    if isinstance(v, str):
        return unicodedata.normalize("NFC", v).strip()
    if isinstance(v, list):
        return [clean(x) for x in v]
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    return v


def load_brief():
    return json.loads((BACKEND / "project_brief.json").read_text(encoding="utf-8"))


def eligible(brief, sector_rule, statuses, sector_principal, projects, disponibilidad):
    """Python twin of sector_sql + availability filter; used by the API at request time."""
    s = brief["mandatory_filters"]["sector_principal"]
    sector_ok = sector_principal == s or (brief["sector_rules"][sector_rule]["accept_project_sector"]
                                          and any((x.get("cliente_sector") or "").strip() == s for x in projects or []))
    return sector_ok and disponibilidad in statuses


def sector_sql(brief, rule):
    """SQL predicate for a sector rule. A project-based match counts the employee once (list_count > 0)."""
    s = brief["mandatory_filters"]["sector_principal"]
    pred = f"trim(sector_principal) = '{s}'"
    if brief["sector_rules"][rule]["accept_project_sector"]:
        pred = f"({pred} OR list_count(list_filter(proyectos, lambda p: trim(p.cliente_sector) = '{s}')) > 0)"
    return pred


def in_sql(values):
    return "(" + ", ".join(f"'{v}'" for v in values) + ")"


def superset_where(brief):
    """Union of every sector rule and availability window: what must be stored so any scenario can be served at request time."""
    f = brief["mandatory_filters"]
    sectors = " OR ".join(sector_sql(brief, r) for r in brief["sector_rules"])
    statuses = sorted({s for v in brief["availability_scenarios"].values() for s in v})
    return (f"trim(ciudad) = '{f['ciudad']}' AND trim(rol) IN {in_sql(f['roles'].values())} "
            f"AND ({sectors}) AND trim(disponibilidad) IN {in_sql(statuses)}")


def funnel(con, src, brief):
    """Each step's SQL + count, straight from the Parquet. Pools come only from these filters."""
    f = brief["mandatory_filters"]
    city = f["ciudad"]
    roles = list(f["roles"].values())
    base = f"FROM read_parquet('{src}')"
    mad = f"trim(ciudad) = '{city}'"
    steps = [
        ("total rows", f"SELECT count(*) {base}"),
        ("distinct employee_id", f"SELECT count(DISTINCT employee_id) {base}"),
        (f"ciudad = '{city}'", f"SELECT count(*) {base} WHERE {mad}"),
    ]
    for name, sc in brief["scenarios"].items():
        statuses = brief["availability_scenarios"][sc["availability_scenario"]]
        for r in roles:
            steps.append((f"[{name}] rol = '{r}' + sector rule '{sc['sector_rule']}' + disponibilidad IN {in_sql(statuses)}",
                          f"SELECT count(DISTINCT employee_id) {base} WHERE {mad} AND trim(rol) = '{r}' "
                          f"AND {sector_sql(brief, sc['sector_rule'])} AND trim(disponibilidad) IN {in_sql(statuses)}"))
    steps.append(("stored superset (all scenarios)", f"SELECT count(DISTINCT employee_id) {base} WHERE {superset_where(brief)}"))
    out = [{"step": s, "sql": q, "count": con.execute(q).fetchone()[0]} for s, q in steps]
    dist = con.execute(f"SELECT disponibilidad, count(*) {base} GROUP BY 1 ORDER BY 2 DESC").fetchall()
    return out, dist, roles


def extract_evidence(p):
    """One evidence item per source element; keeps the original value and its field path."""
    ev = []

    def add(field_path, value, text, kind, level=None):
        ev.append({"source": "Parquet CV", "field_path": field_path, "value": value,
                   "text": text, "kind": kind, "level": level})

    add("puesto_actual", p["puesto_actual"], f"Puesto actual: {p['puesto_actual']}", "role")
    add("resumen", p["resumen"], p["resumen"] or NO_CONSTA, "summary")
    for i, s in enumerate(p["skills"] or []):
        add(f"skills[{i}]", s, f"Skill {s['skill']} (nivel {s['nivel']}/5, {s['anios']} años)", "skill", s["nivel"])
    for i, c in enumerate(p["certificaciones"] or []):
        add(f"certificaciones[{i}]", c, f"Certificación {c['nombre']} ({c['anio']})", "certification")
    for i, m in enumerate(p["metodologias"] or []):
        add(f"metodologias[{i}]", m, f"Metodología {m}", "methodology")
    for i, h in enumerate(p["habilidades_blandas"] or []):
        add(f"habilidades_blandas[{i}]", h, f"Habilidad blanda (autodeclarada): {h}", "soft_skill")
    for i, pr in enumerate(p["proyectos"] or []):
        add(f"proyectos[{i}]", pr,
            f"Proyecto '{pr['nombre']}' · sector {pr['cliente_sector']} · {pr['anio']} · rol {pr['rol']} · tecnologías {', '.join(pr['tecnologias'] or [])}",
            "project")
    for i, x in enumerate(p["experiencia"] or []):
        add(f"experiencia[{i}]", x,
            f"Experiencia: {x['puesto']} en {x['empresa']} ({x['inicio']} – {x['fin']}) · tecnologías {', '.join(x['tecnologias'] or [])}",
            "experience")
    return ev


def shared_project_titles(a, b):
    """Same project title+year+sector on both CVs. NOT proof of working together."""
    ka = {(x["nombre"], x["anio"], x["cliente_sector"]) for x in a["proyectos"] or []}
    return sorted({f"{n} ({y}, {s})" for n, y, s in ka
                   & {(x["nombre"], x["anio"], x["cliente_sector"]) for x in b["proyectos"] or []}})


def build(parquet, db_path, out_dir, with_index=True):
    brief = load_brief()
    src = Path(parquet).resolve().as_posix()
    ro = duckdb.connect(":memory:")  # Parquet only read; never written
    schema = ro.execute(f"DESCRIBE SELECT * FROM read_parquet('{src}')").fetchall()
    print("== Parquet schema ==")
    for col, typ, *_ in schema:
        print(f"  {col}: {typ}")

    steps, dist, roles = funnel(ro, src, brief)
    print("\n== Candidate funnel ==")
    for s in steps:
        print(f"  {s['count']:>7}  {s['step']}")
    total, distinct = steps[0]["count"], steps[1]["count"]
    if total != distinct:
        print(f"  WARNING: {total - distinct} duplicate employee_id rows; keeping first occurrence")

    # Store the union of all scenarios once; scenarios are applied at request time (main.py).
    sector = brief["mandatory_filters"]["sector_principal"]
    cur = ro.execute(f"""
        SELECT * FROM read_parquet('{src}') WHERE {superset_where(brief)}
        QUALIFY row_number() OVER (PARTITION BY employee_id ORDER BY employee_id) = 1
        ORDER BY trim(rol), trim(sector_principal) <> '{sector}', employee_id""")
    cols = [d[0] for d in cur.description]
    profiles = [clean(dict(zip(cols, r))) for r in cur.fetchall()]

    # Stable anonymized IDs: per role, sector_principal matches first (keeps the ids of earlier builds), then by source employee_id.
    counters = {}
    for p in profiles:
        pre = ROLE_PREFIX[p["rol"]]
        counters[pre] = counters.get(pre, 0) + 1
        p["anon_id"] = f"emp_{pre}_{counters[pre]:02d}"

    for p in profiles:
        p["shared_peers"] = [
            {"peer_id": q["anon_id"], "same_project_titles": t,
             "note": "Same project title/year/sector on both CVs; does not prove they worked together"}
            for q in profiles if q is not p and (t := shared_project_titles(p, q))]

    # ---------- DuckDB ----------
    con = duckdb.connect(str(db_path))
    con.execute("""CREATE TABLE IF NOT EXISTS interviews (
        id VARCHAR PRIMARY KEY, interview_quote VARCHAR, preferred_responsibility VARCHAR,
        leadership_level INTEGER CHECK (leadership_level BETWEEN 1 AND 5), leadership_justification VARCHAR,
        confirmed_at TIMESTAMP)""")
    con.execute("""CREATE TABLE IF NOT EXISTS approvals (
        project_id VARCHAR, availability_scenario VARCHAR, team_ids VARCHAR, alignment_agreed VARCHAR,
        kickoff_summary VARCHAR, approved_at VARCHAR)""")
    con.execute("ALTER TABLE approvals ADD COLUMN IF NOT EXISTS sector_rule VARCHAR")
    con.execute("CREATE OR REPLACE TABLE projects (project_id VARCHAR PRIMARY KEY, brief JSON)")
    con.execute("INSERT INTO projects VALUES (?, ?)", [brief["project_id"], json.dumps(brief, ensure_ascii=False)])
    con.execute("""CREATE OR REPLACE TABLE employees (
        id VARCHAR PRIMARY KEY, source_employee_id VARCHAR, name VARCHAR, role_category VARCHAR, raw_role VARCHAR,
        location VARCHAR, sector VARCHAR, seniority VARCHAR, years_experience INTEGER, disponibilidad VARCHAR,
        skills JSON, past_projects JSON, certifications JSON, methodologies JSON, shared_peers JSON,
        available_from VARCHAR, allocation_pct INTEGER,
        interview_quote VARCHAR, preferred_responsibility VARCHAR, leadership_level INTEGER,
        leadership_justification VARCHAR, interview_confirmed BOOLEAN DEFAULT FALSE)""")
    con.execute("""CREATE OR REPLACE TABLE evidence (
        chunk_id INTEGER, id VARCHAR, source VARCHAR, field_path VARCHAR, kind VARCHAR, level INTEGER,
        value JSON, text VARCHAR)""")

    chunks = []
    for p in profiles:
        rolloff = p["disponibilidad"] != "En banca"
        con.execute("INSERT INTO employees (id, source_employee_id, name, role_category, raw_role, location, sector, seniority, "
                    "years_experience, disponibilidad, skills, past_projects, certifications, methodologies, shared_peers, "
                    "available_from, allocation_pct) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
            p["anon_id"], p["employee_id"], p["nombre_completo"] or NO_CONSTA, p["rol"], p["puesto_actual"] or NO_CONSTA,
            p["ciudad"], p["sector_principal"], p["nivel_seniority"] or NO_CONSTA, p["anios_experiencia"], p["disponibilidad"],
            json.dumps(p["skills"] or [], ensure_ascii=False), json.dumps(p["proyectos"] or [], ensure_ascii=False),
            json.dumps(p["certificaciones"] or [], ensure_ascii=False), json.dumps(p["metodologias"] or [], ensure_ascii=False),
            json.dumps(p["shared_peers"], ensure_ascii=False),
            # Tracker - Simulado. Roll-off start date is unknown (window < 3 months), so no simulated date.
            None if rolloff else "Next Monday", 100])
        for e in extract_evidence(p):
            e["chunk_id"] = len(chunks)
            e["id"] = p["anon_id"]
            chunks.append(e)
            con.execute("INSERT INTO evidence VALUES (?,?,?,?,?,?,?,?)", [
                e["chunk_id"], e["id"], e["source"], e["field_path"], e["kind"], e["level"],
                json.dumps(e["value"], ensure_ascii=False, default=str), e["text"]])

    # Restore confirmed interviews onto the rebuilt employees table.
    con.execute("""UPDATE employees e SET interview_quote = i.interview_quote,
        preferred_responsibility = i.preferred_responsibility, leadership_level = i.leadership_level,
        leadership_justification = i.leadership_justification, interview_confirmed = TRUE
        FROM interviews i WHERE i.id = e.id""")
    kept_i = con.execute("SELECT count(*) FROM interviews").fetchone()[0]
    kept_a = con.execute("SELECT count(*) FROM approvals").fetchone()[0]
    con.close()

    # ---------- FAISS ----------
    if with_index:
        import faiss
        import numpy as np
        from sentence_transformers import SentenceTransformer
        model = SentenceTransformer(MODEL_NAME)
        vecs = model.encode([c["text"] for c in chunks], normalize_embeddings=True, batch_size=64).astype(np.float32)
        index = faiss.IndexFlatIP(vecs.shape[1])
        index.add(vecs)
        faiss.write_index(index, str(out_dir / "pool.index"))
        (out_dir / "index_map.json").write_text(json.dumps(
            {"model": MODEL_NAME, "chunks": [{k: c[k] for k in ("chunk_id", "id", "source", "field_path", "kind", "text")} for c in chunks]},
            ensure_ascii=False, indent=1), encoding="utf-8")

    # ---------- summary ----------
    pool_counts = {}
    for name, sc in brief["scenarios"].items():
        statuses = brief["availability_scenarios"][sc["availability_scenario"]]
        cnt = {r: sum(1 for p in profiles if p["rol"] == r and eligible(brief, sc["sector_rule"], statuses,
                                                                         p["sector_principal"], p["proyectos"], p["disponibilidad"]))
               for r in roles}
        pool_counts[name] = {**sc, "counts": cnt, "pairs": cnt["Business Analyst"] * cnt["Data Engineer"]}

    print("\n== Pools ==")
    for name, v in pool_counts.items():
        print(f"  {name}: {v['counts']} -> {v['pairs']} BA-DE pairs")
    print(f"\nDB: {db_path}  | evidence chunks: {len(chunks)} | preserved interviews: {kept_i}, approvals: {kept_a}")
    return pool_counts


def default_parquet():
    own = ROOT / "profiles.parquet"
    if own.exists():
        return own
    sys.path.insert(0, str(BACKEND))
    import make_sample_data
    print("No profiles.parquet found: using invented sample profiles.")
    return make_sample_data.build()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--parquet")
    ap.add_argument("--db", default=str(BACKEND / "talent_matcher.duckdb"))
    ap.add_argument("--out-dir", default=str(BACKEND))
    ap.add_argument("--skip-index", action="store_true", help="skip FAISS rebuild (DB only)")
    a = ap.parse_args()
    out = Path(a.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    build(a.parquet or default_parquet(), Path(a.db), out, with_index=not a.skip_index)
