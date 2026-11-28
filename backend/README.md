# ConnectiNTT — backend

A data pipeline and FastAPI service that builds teams of Data Engineers and Business Analysts for project
`PRJ-MAD-INS-01` (Madrid, insurance analytics) from a Parquet of profiles. The web app in `../frontend` calls this API.

## Reproduce (from the project root, Windows / Git Bash)

```bash
py -3.13 -m venv .venv
.venv/Scripts/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv/Scripts/python -m pip install -r backend/requirements.txt
.venv/Scripts/python backend/prepare_data.py                    # ./profiles.parquet if present, else invented samples
.venv/Scripts/python -m pytest backend/test_pipeline.py -v      # end-to-end tests on throwaway sample data
.venv/Scripts/python -m uvicorn backend.main:app --port 8000    # ANONYMIZE=1 replaces names with ids
```

On Linux or macOS, use `.venv/bin/python` instead of `.venv/Scripts/python`. The first run downloads the embedding model
`paraphrase-multilingual-MiniLM-L12-v2` (~470 MB) from Hugging Face.

## Files

| File | Git | What |
|---|---|---|
| `project_brief.json` | yes | Project config: mandatory filters, availability scenarios, capability catalog and weights |
| `make_sample_data.py` | yes | Invented profiles; also documents the expected Parquet columns |
| `prepare_data.py` | yes | Parquet (read-only) → DuckDB + FAISS. Prints the schema and the filter funnel |
| `main.py` | yes | FastAPI, 6 operations, matching engine |
| `test_pipeline.py` | yes | E2E tests |
| `sample_profiles.parquet`, `talent_matcher.duckdb`, `pool.index`, `index_map.json` | **no** | Generated, local only |

## Data rules

- **Pools come from filters only** and are chosen **per request**. `prepare_data.py` stores, once, the union of every scenario
  (the Madrid BA/DE profiles). The API then applies the sector rule and the availability window from `project_brief.json`:

  | `scenario` | `sector_rule` | `availability_scenario` | BA / DE / pairs (sample data) |
  |---|---|---|---|
  | A (default) | `principal`: `sector_principal='Seguros'` | `en_banca` | 6 / 7 / 42 |
  | B | `principal_o_proyecto`: also ≥1 `proyectos[].cliente_sector='Seguros'` (counted once per employee) | `en_banca` | 9 / 10 / 90 |
  | C | `principal` | `en_banca_o_rolloff`: also `'Roll-off próximo (<3 meses)'` | 11 / 12 / 132 |

  `sector_rule` and `availability_scenario` can be sent explicitly instead of `scenario`; any other combination is labelled `custom`.
  Nothing is truncated. For a roll-off, the exact start date inside the 3-month window is unknown, so `available_from` stays `null`
  and the API raises an unresolved question.
- **Evidence** is stored one row per source element in `evidence` (`field_path` such as `skills[3]` or `proyectos[1]`, plus the original `value`).
  Every claim the API returns carries `source` + `field_path`.
- **Sources stay separate**: `Parquet CV`, `Tracker - Simulado` (`available_from='Next Monday'` for En banca, `allocation_pct=100`) and
  `Entrevista Confirmada` (only after `/api/interview/confirm`).
- **Shared projects**: the same project title, year and sector on two CVs is stored in `shared_peers` with a note. It is
  *not* scored, because it does not prove the two people worked together. It becomes an unresolved question when both are in the team.
- **Leadership** is `null` until a confirmed interview gives a level. The CV soft skill "Liderazgo" is never used as evidence.
- **Overlap alert** fires only when both members have *confirmed* a preferred responsibility that maps to the same critical
  responsibility (`critical_responsibilities` in the brief).
- **Re-running `prepare_data.py`** rebuilds `employees` / `evidence` / `projects`. It never drops `interviews` or `approvals`,
  and it re-applies confirmed interviews onto `employees`.
- **IDs**: `emp_<ba|de>_NN`, numbered per role: first the profiles whose `sector_principal` matches, then those admitted only through a project, each group in source `employee_id` order. IDs are the same in every scenario.

## Scoring (version `coverage-v1`, reproducible)

A person *holds* a capability when the CV has qualifying evidence: a listed skill with `nivel >= min_level`, a listed certification or
methodology, or a project with `cliente_sector='Seguros'` (and a name containing `siniestros` for the claims capability). A confirmed interview
can also add evidence: leadership ≥ 3 counts as `confirmed_coordination`, and an interview quote that names a catalog skill counts for that skill.

A pair is evaluated for each eligible (DE, BA) combination:

1. **coverage**: sum of the weights of the capabilities held by at least one member (max 24).
2. **depth**: sum over covered capabilities of the best evidence strength (skill `nivel`; certification 4; project/methodology 3; interview = level).
3. **semantic**: sum over members of the best FAISS cosine between the query and that member's evidence.
4. **Tie-break**: (DE id, BA id) ascending.

Each team is sorted by `(-coverage, -depth, -semantic, ids)`. A covered capability is assigned to its only holder; if several members hold it,
it goes to the role named as `owner` in the catalog. That assignment becomes `assigned_responsibility`. `why_this_person` quotes the best-matching evidence
(by semantic score) for each assigned capability. The alternative for each seat is the best-ranked team that keeps every other member and replaces only that seat.

**Team composition.** The PM sets it with `roles=[{"role":"Data Engineer","count":2},{"role":"Business Analyst","count":1}]`; `team_size` is their sum. Without `roles`, `team_size` 2 (or nothing) keeps the old 1 DE + 1 BA; any other size returns `status:"composition_required"` with every split in `options`, for the UI to confirm. Teams are combinations inside each role, so the same people in another order are never counted twice. Each member has a `slot` (`Data Engineer #1`, `#2`; a role with one seat keeps its plain name). A role with fewer eligible people than requested returns `status:"gap"` and `role_gaps`. `teams_possible` and `teams_evaluated` are reported separately: above 50,000 possible teams the weakest individuals (by their own score) are pruned first and `search` says so. A (DE, BA) pair is still listed as DE id then BA id, so the 1 + 1 results are unchanged.

Semantic search ranks and selects evidence. It never creates a capability.

## API (all JSON; CORS `*`)

Response fields from the brief are kept. Extensions are marked "ext".

| Operation | Input (ext = optional extension) | Notes |
|---|---|---|
| `GET /api/project/current?project_id=&scenario=` | — | ext: `scenario`, `sector_rule`, `availability_scenario`, `scenarios`, `sector_rules`, `approved_team` (latest approval with member views, or `null`) |
| `POST /api/team/evaluate` | `roles?` [{role, count}], `team_size?`, `team_ids?` (current team: returns `current_team` and alternatives against it), `alternatives_per_slot?`, `query_text?`, ext `project_id`, `scenario`, `sector_rule`, `availability_scenario` | ext: `status`, `composition`, `teams_possible`, `teams_evaluated`, `search`, `role_gaps`, `scenario`, `sector_rule`, `pairs_eligible` (= `teams_possible`), `score`, `top_pairs`, `uncovered_capabilities`, `responsibility_overlap`, `diff_detail`, `scoring`, `pool_counts`; each member also has `evidence[]`, `capabilities`, `unresolved_questions`, `availability`, `seniority` |
| `POST /api/team/substitute` | `current_team_ids`, `new_candidate_id` or `voice_instruction` (any `emp_xx_NN` in the text; a named team member is the one replaced), `replace_id` (required when the role has several people), `roles?`, ext `project_id`, `scenario`, `sector_rule`, `availability_scenario` | **Preview only, never writes.** ext: `swap_impact.comparison` {score_before, score_after, gained, retained, lost} with evidence, `team_before`, `capability_retained`, `replaced_slot`; the comparison covers the whole team |
| `POST /api/interview/interpret` | `employee_id`, `transcript` (plain text, so no ElevenLabs needed) | Rule-based rubric 1–5; returns `status:"draft"` and stores nothing |
| `POST /api/interview/confirm` | `employee_id`, `interview_quote`, `preferred_responsibility?`, `leadership_level?` (1–5 or null), `leadership_justification?` | Persists to `interviews` + `employees` |
| `POST /api/project/approve` | `team_ids`, `roles?`, `alignment_agreed`, ext `project_id`, `scenario`, `sector_rule`, `availability_scenario` | Persists to `approvals`; validates the composition (distinct people, counts per role) from the eligible pool; returns `slots` |

### Example calls (anonymized)

```bash
curl "localhost:8000/api/project/current?project_id=PRJ-MAD-INS-01"
curl -X POST localhost:8000/api/team/evaluate -H "Content-Type: application/json" \
  -d '{"team_size":2,"project_id":"PRJ-MAD-INS-01"}'
curl -X POST localhost:8000/api/team/evaluate -H "Content-Type: application/json" \
  -d '{"team_size":2,"scenario":"C"}'
curl -X POST localhost:8000/api/team/substitute -H "Content-Type: application/json" \
  -d '{"current_team_ids":["emp_de_03","emp_ba_06"],"new_candidate_id":"emp_ba_02"}'
curl -X POST localhost:8000/api/interview/interpret -H "Content-Type: application/json" \
  -d '{"employee_id":"emp_ba_06","transcript":"Coordiné las pruebas de aceptación de una entrega de siniestros. Prefiero priorizar incidencias con el cliente."}'
curl -X POST localhost:8000/api/interview/confirm -H "Content-Type: application/json" \
  -d '{"employee_id":"emp_ba_06","interview_quote":"Coordiné las pruebas de aceptación de una entrega de siniestros.","preferred_responsibility":"priorizar incidencias con el cliente","leadership_level":3,"leadership_justification":"Level 3: Bounded operational coordination."}'
curl -X POST localhost:8000/api/project/approve -H "Content-Type: application/json" \
  -d '{"team_ids":["emp_de_03","emp_ba_06"],"alignment_agreed":"BA owns incident prioritization with the client","project_id":"PRJ-MAD-INS-01"}'
```

The web app uses `VITE_API_URL`, or `http://localhost:8000` when it is not set.

The example ids depend on the data: take real ones from `/api/team/evaluate`.

## Known limits

- The interview interpreter uses regex rules (Spanish and English), not an LLM. Ambiguous text returns `leadership_level: null` plus a `follow_up_question`.
- Only one project is seeded. Add more by inserting into the `projects` table (the brief JSON).
- The capability catalog and weights are a judgement call. They live in `project_brief.json`, so they can be changed without touching code.
