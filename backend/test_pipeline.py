"""End-to-end tests. Run from the project root:
    .venv/Scripts/python -m pytest backend/test_pipeline.py -v

They build their own database from the invented sample profiles in a temporary folder, so they neither need
nor touch your data.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

import duckdb
import httpx
import pytest

BACKEND = Path(__file__).resolve().parent
ROOT = BACKEND.parent
os.environ["ANONYMIZE"] = "1"
sys.path.insert(0, str(ROOT))
from backend import main  # noqa: E402
from backend import make_sample_data  # noqa: E402
from backend import prepare_data  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

WIDE = "en_banca_o_rolloff"


@pytest.fixture(scope="session")
def built(tmp_path_factory):
    out = tmp_path_factory.mktemp("sample")
    parquet = make_sample_data.build(out / "profiles.parquet")
    db = out / "sample.duckdb"
    prepare_data.build(parquet, db, out)
    main.INDEX_DIR = out
    os.environ["INDEX_DIR"] = str(out)
    return {"db": db, "parquet": parquet}


@pytest.fixture
def client(built, tmp_path):
    db = tmp_path / "test.duckdb"
    shutil.copy(built["db"], db)
    main.DB_PATH = str(db)
    yield TestClient(main.app)


def evaluate(c, **kw):
    r = c.post("/api/team/evaluate", json={"team_size": 2, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_pool_counts(client):
    d = client.get("/api/project/current").json()
    assert d["pool_counts"] == {"Data Engineer": 7, "Business Analyst": 6} and d["total_combinations"] == 42
    d = client.get("/api/project/current", params={"availability_scenario": WIDE}).json()
    assert d["pool_counts"] == {"Data Engineer": 12, "Business Analyst": 11} and d["total_combinations"] == 132


def test_evaluate_default_distinct_pairs(client):
    d = evaluate(client)
    assert d["combinations_evaluated"] == 42
    with duckdb.connect(main.DB_PATH) as con:
        assert len(set(main.Ctx(con, main.DEFAULT_PROJECT).pairs())) == 42
    team = d["proposed_team"]
    assert sorted(m["role_category"] for m in team) == ["Business Analyst", "Data Engineer"]
    for m in team:
        assert m["evidence"] and all(e["source"] == "Parquet CV" and e["field_path"] for e in m["evidence"])
        assert m["leadership_level"] is None and m["interview_confirmed"] is False  # no interview -> unknown
        assert m["unresolved_questions"] and m["pending_point"]
    assert {a["role_category"] for a in d["alternatives"]} == {"Business Analyst", "Data Engineer"}
    assert d["responsibility_overlap"] is False
    assert evaluate(client) == d  # reproducible


def test_evaluate_widened(client):
    d = evaluate(client, availability_scenario=WIDE)
    assert d["combinations_evaluated"] == 132
    with duckdb.connect(main.DB_PATH) as con:
        assert len(set(main.Ctx(con, main.DEFAULT_PROJECT, {"availability_scenario": WIDE}).pairs())) == 132
    rolloff = [m for m in d["proposed_team"] if m["availability"]["status"] != "En banca"]
    for m in rolloff:  # roll-off: start date unknown, never simulated
        assert m["availability"]["available_from"] is None
        assert any("exact start date" in q for q in m["unresolved_questions"])


def test_substitution_preview_keeps_approved_team(client):
    d = evaluate(client)
    team = [m["id"] for m in d["proposed_team"]]
    assert client.post("/api/project/approve", json={"team_ids": team, "alignment_agreed": "BA owns client priorities"}).status_code == 200
    alt = next(a for a in d["alternatives"] if a["role_category"] == "Business Analyst")
    r = client.post("/api/team/substitute", json={"current_team_ids": team, "new_candidate_id": alt["id"]})
    assert r.status_code == 200, r.text
    s = r.json()
    imp = s["swap_impact"]
    assert imp["replaced_id"] == alt["replaces"] and imp["new_id"] == alt["id"]
    cmp = imp["comparison"]
    before, after = set(cmp["score_before"]["covered"]), set(cmp["score_after"]["covered"])
    assert {g["id"] for g in cmp["gained"]} == after - before
    assert {l["id"] for l in cmp["lost"]} == before - after
    assert {x["id"] for x in cmp["retained"]} == before & after
    for x in cmp["gained"] + cmp["lost"] + cmp["retained"]:
        assert x["evidence"] and all(e["field_path"] for e in x["evidence"])
    assert alt["id"] in [m["id"] for m in s["updated_team"]]
    # preview must not touch the approval
    assert client.get("/api/project/current").json()["approved_team"]["team_ids"] == team
    # voice instruction variant
    v = client.post("/api/team/substitute", json={"current_team_ids": team, "voice_instruction": f"Cambia al BA por {alt['id']}"})
    assert v.json()["swap_impact"]["new_id"] == alt["id"]
    # cross-role / unknown candidate rejected
    assert client.post("/api/team/substitute", json={"current_team_ids": team, "new_candidate_id": "emp_ba_99"}).status_code == 422


def test_interview_rubric():
    f = main.interpret
    assert f("Yo decidía las prioridades de todo el proyecto con el cliente.")["leadership_level"] == 4
    assert f("Coordiné las pruebas de una entrega.")["leadership_level"] == 3
    assert f("Desarrollé los informes que me pedían.")["leadership_level"] == 2
    assert f("Decidía prioridades para varios equipos del programa.")["leadership_level"] == 5
    amb = f("Estuve en el proyecto de siniestros.")
    assert amb["leadership_level"] is None and amb["follow_up_question"]
    assert f("No decidía prioridades, pero coordiné las pruebas.")["leadership_level"] == 3
    p = f("Coordiné las pruebas de una entrega. Prefiero priorizar incidencias con el cliente.")
    assert p["preferred_responsibility"] == "priorizar incidencias con el cliente"


def test_unconfirmed_interview_has_no_effect_confirmed_adds_evidence(client):
    d0 = evaluate(client)
    ba = next(m for m in d0["proposed_team"] if m["role_category"] == "Business Analyst")["id"]
    text = "Coordiné las pruebas de aceptación de una entrega de siniestros. Prefiero priorizar incidencias con el cliente."
    draft = client.post("/api/interview/interpret", json={"employee_id": ba, "transcript": text}).json()
    assert draft["status"] == "draft" and draft["leadership_level"] == 3
    assert evaluate(client) == d0  # draft stored nothing
    with duckdb.connect(main.DB_PATH) as con:
        assert con.execute("SELECT count(*) FROM interviews").fetchone()[0] == 0

    r = client.post("/api/interview/confirm", json={
        "employee_id": ba, "interview_quote": draft["extracted_quote"],
        "preferred_responsibility": draft["preferred_responsibility"],
        "leadership_level": draft["leadership_level"], "leadership_justification": draft["leadership_justification"]})
    assert r.json() == {"status": "confirmed", "employee_id": ba}
    d1 = evaluate(client)
    assert d1["diff_summary"] and "confirmed_coordination" in d1["diff_detail"]["interview_capabilities"][ba]
    member = next((m for m in d1["proposed_team"] if m["id"] == ba), None)
    if member:  # still proposed -> interview evidence is visible and labelled
        assert "Entrevista Confirmada" in member["source_badges"] and member["leadership_level"] == 3
        assert any(e["source"] == "Entrevista Confirmada" for e in member["evidence"])
    assert d1["responsibility_overlap"] is False  # only one side confirmed


def test_overlap_only_when_both_confirm_same_critical_responsibility(client):
    d = evaluate(client)
    ids = [m["id"] for m in d["proposed_team"]]
    for i in ids:
        client.post("/api/interview/confirm", json={"employee_id": i, "interview_quote": "Desarrollé informes.",
                                                    "preferred_responsibility": "priorizar incidencias con el cliente"})
    with duckdb.connect(main.DB_PATH) as con:
        ctx = main.Ctx(con, main.DEFAULT_PROJECT)
        al = ctx.alignment(ids)
        assert al["overlap"] and al["responsibility"] == "incident_prioritization"
        for m in ids:  # confirmed but no leadership level -> stays unknown
            assert ctx.member_view(m, ids)["leadership_level"] is None


def test_rerun_preserves_interviews_and_approvals(client, built, tmp_path):
    d = evaluate(client)
    ids = [m["id"] for m in d["proposed_team"]]
    client.post("/api/interview/confirm", json={"employee_id": ids[0], "interview_quote": "Coordiné las pruebas.", "leadership_level": 3})
    client.post("/api/project/approve", json={"team_ids": ids})
    prepare_data.build(built["parquet"], Path(main.DB_PATH), tmp_path, with_index=False)
    with duckdb.connect(main.DB_PATH) as con:
        assert con.execute("SELECT interview_confirmed, leadership_level FROM employees WHERE id = ?", [ids[0]]).fetchone() == (True, 3)
        assert con.execute("SELECT count(*) FROM approvals").fetchone()[0] == 1


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _start(db, port):
    env = {**os.environ, "TALENT_DB": str(db), "ANONYMIZE": "1"}
    p = subprocess.Popen([sys.executable, "-m", "uvicorn", "backend.main:app", "--port", str(port)], cwd=ROOT, env=env,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(120):
        try:
            httpx.get(f"http://127.0.0.1:{port}/api/project/current", timeout=60)
            return p
        except httpx.HTTPError:
            time.sleep(0.5)
    p.kill()
    raise RuntimeError("uvicorn did not start")


def test_approved_team_survives_api_restart(built, tmp_path):
    db = tmp_path / "restart.duckdb"
    shutil.copy(built["db"], db)
    port = _free_port()
    url = f"http://127.0.0.1:{port}"
    p = _start(db, port)
    try:
        team = [m["id"] for m in httpx.post(f"{url}/api/team/evaluate", json={"team_size": 2}, timeout=120).json()["proposed_team"]]
        assert httpx.post(f"{url}/api/project/approve", json={"team_ids": team, "project_id": "PRJ-MAD-INS-01"}, timeout=60).status_code == 200
    finally:
        p.terminate(); p.wait()
    p = _start(db, port)
    try:
        got = httpx.get(f"{url}/api/project/current", params={"project_id": "PRJ-MAD-INS-01"}, timeout=60).json()["approved_team"]
        assert got["team_ids"] == team and len(got["members"]) == 2
    finally:
        p.terminate(); p.wait()


EXPECTED = {"A": (6, 7, 42), "B": (9, 10, 90), "C": (11, 12, 132)}


def test_scenarios_abc_from_one_build(client):
    """All three scenarios served from the same DB, chosen per request."""
    for sc, (ba, de, pairs) in EXPECTED.items():
        g = client.get("/api/project/current", params={"scenario": sc}).json()
        assert g["pool_counts"] == {"Data Engineer": de, "Business Analyst": ba} and g["total_combinations"] == pairs
        d = evaluate(client, scenario=sc)
        assert d["scenario"] == sc and d["pool_counts"] == {"Data Engineer": de, "Business Analyst": ba}
        assert d["pairs_eligible"] == d["combinations_evaluated"] == pairs
        with duckdb.connect(main.DB_PATH) as con:
            ctx = main.Ctx(con, main.DEFAULT_PROJECT, {"scenario": sc})
            assert len(set(ctx.pairs())) == len(ctx.pairs()) == pairs  # no employee counted twice
    with duckdb.connect(main.DB_PATH) as con:
        a = main.Ctx(con, main.DEFAULT_PROJECT, {"scenario": "A"}).people
        b = main.Ctx(con, main.DEFAULT_PROJECT, {"scenario": "B"}).people
        extra = set(b) - set(a)
        assert set(a) <= set(b) and len(extra) == 6
        for i in extra:  # admitted only through a Seguros project, not the principal sector
            assert b[i]["sector"] != "Seguros" and any(x["cliente_sector"] == "Seguros" for x in json.loads(b[i]["past_projects"]))
    assert client.post("/api/team/evaluate", json={"team_size": 2, "scenario": "Z"}).status_code == 422


DE2_BA1 = [{"role": "Data Engineer", "count": 2}, {"role": "Business Analyst", "count": 1}]


def test_roles_composition_counts_and_legacy_equivalence(client):
    legacy = evaluate(client)
    explicit = client.post("/api/team/evaluate", json={"roles": [{"role": "Business Analyst", "count": 1},
                                                                 {"role": "Data Engineer", "count": 1}]}).json()
    assert explicit["proposed_team"] == legacy["proposed_team"] and explicit["teams_possible"] == 42
    d = client.post("/api/team/evaluate", json={"roles": DE2_BA1}).json()
    assert d["team_size"] == 3 and d["teams_possible"] == d["teams_evaluated"] == 126 and d["search"] == "exhaustive"
    with duckdb.connect(main.DB_PATH) as con:
        teams = main.Ctx(con, main.DEFAULT_PROJECT, comp={"Data Engineer": 2, "Business Analyst": 1}).teams()
    assert len(teams) == len({frozenset(t) for t in teams}) == 126 and all(len(set(t)) == 3 for t in teams)
    slots = [m["slot"] for m in d["proposed_team"]]
    assert slots == ["Data Engineer #1", "Data Engineer #2", "Business Analyst"]
    assert {a["slot"] for a in d["alternatives"]} == set(slots)
    for m in d["proposed_team"]:
        assert m["evidence"] and all(e["field_path"] for e in m["evidence"])
    assert client.post("/api/team/evaluate", json={"team_size": 4, "roles": DE2_BA1}).status_code == 422


def test_size_only_asks_for_split_and_gap_is_explicit(client):
    d = client.post("/api/team/evaluate", json={"team_size": 3}).json()
    assert d["status"] == "composition_required" and {"role": "Data Engineer", "count": 2} in d["options"][1]
    g = client.post("/api/team/evaluate", json={"roles": [{"role": "Business Analyst", "count": 7}]}).json()
    assert g["status"] == "gap" and g["role_gaps"] == [{"role": "Business Analyst", "requested": 7, "available": 6, "missing": 1}]
    assert g["proposed_team"] == [] and g["teams_possible"] == 0


def test_two_engineers_choose_who_is_replaced_and_approve(client):
    d = client.post("/api/team/evaluate", json={"roles": DE2_BA1}).json()
    team = [m["id"] for m in d["proposed_team"]]
    de1, de2 = team[0], team[1]
    other = next(a["id"] for a in d["alternatives"] if a["role_category"] == "Data Engineer")
    body = {"current_team_ids": team, "new_candidate_id": other, "roles": DE2_BA1}
    assert client.post("/api/team/substitute", json=body).status_code == 422  # ambiguous: which engineer?
    for leaving in (de1, de2):
        s = client.post("/api/team/substitute", json={**body, "replace_id": leaving}).json()
        imp = s["swap_impact"]
        assert imp["replaced_id"] == leaving and len(s["updated_team"]) == 3 and other in [m["id"] for m in s["updated_team"]]
        cmp = imp["comparison"]
        assert set(cmp["score_before"]["covered"]) == {x["id"] for x in cmp["retained"] + cmp["lost"]}
    v = client.post("/api/team/substitute", json={"current_team_ids": team, "roles": DE2_BA1,
                                                  "voice_instruction": f"Cambia a {de2} por {other}"}).json()
    assert v["swap_impact"]["replaced_id"] == de2
    # current team view: alternatives are computed against it, per slot
    cur = client.post("/api/team/evaluate", json={"roles": DE2_BA1, "team_ids": [de1, other, team[2]], "alternatives_per_slot": 2}).json()
    assert [m["id"] for m in cur["current_team"]] == [de1, other, team[2]]
    assert all(set(a["team_ids"]) - {a["id"]} == {de1, other, team[2]} - {a["replaces"]} for a in cur["alternatives"])
    r = client.post("/api/project/approve", json={"team_ids": team, "roles": DE2_BA1})
    assert r.status_code == 200 and r.json()["slots"][de2] == "Data Engineer #2"
    got = client.get("/api/project/current").json()["approved_team"]
    assert got["team_ids"] == team and len(got["members"]) == 3
    assert client.post("/api/project/approve", json={"team_ids": [de1, de1, team[2]], "roles": DE2_BA1}).status_code == 422


def test_large_team_reports_possible_and_evaluated_separately(client):
    d = client.post("/api/team/evaluate", json={"scenario": "C", "roles": [{"role": "Data Engineer", "count": 4},
                                                                         {"role": "Business Analyst", "count": 3}]}).json()
    assert d["teams_possible"] == 495 * 165 and d["teams_evaluated"] <= main.MAX_TEAMS < d["teams_possible"]
    assert d["search"].startswith("pruned")
    ids = [m["id"] for m in d["proposed_team"]]
    assert ids == sorted(ids[:4]) + sorted(ids[4:]) and len(set(ids)) == 7


def test_voice_interview_changes_the_team_and_feedback_needs_approval(client):
    roles = {"roles": [{"role": "Data Engineer", "count": 2}, {"role": "Business Analyst", "count": 1}],
             "query_text": "Insurance claims dashboard. SQL. Delivery leadership"}
    before = client.post("/api/team/evaluate", json=roles).json()
    p = client.post("/api/employees/emp_ba_02/profile-voice-update", json={
        "voice_transcript": "Lideré el proyecto de siniestros y decidí las prioridades de todo el proyecto. Prefiero coordinar la entrega con negocio."}).json()
    assert p["interview"]["leadership_level"] == 4 and p["engine_employee_id"] == "emp_ba_02"
    after = client.post("/api/team/evaluate", json=roles).json()
    assert after["diff_summary"] and "emp_ba_02" in [m["id"] for m in after["proposed_team"]]
    assert "emp_ba_02" not in [m["id"] for m in before["proposed_team"]]
    fb = {"event_id": "e1", "member_adjustments": [{"employee_id": "emp_ba_02", "change": "Leadership 4/5"}]}
    assert client.post("/api/feedback/adjust", json=fb).status_code == 403
    assert client.post("/api/feedback/preview", json=fb).json()["member_adjustments"][0]["before"] == "No validated feedback recorded"
    assert client.post("/api/feedback/adjust", json={**fb, "human_approved": True}).json()["updated"] == ["emp_ba_02"]
    state = client.get("/api/voice/state").json()
    assert state["feedback"]["emp_ba_02"]["validated_feedback"] == "Leadership 4/5" and "emp_ba_02" in state["profiles"]
