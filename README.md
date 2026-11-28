# ConnectiNTT · AI Talent Matcher

**English** · [Español](README.es.md)

## The context

**CDTM VLC Hacks 2026**, team T1, **NTT DATA** challenge: *AI Talent Matcher*.

A project manager has to staff a project with internal people. The information exists, scattered
across CVs, but it is hard to tell who actually fits, why, and what the team loses if one person is
swapped for another. The CV also says little about what someone really did in their last project or
what they want to do next.

## Team

- [Alejandro Amigó Cursá](https://www.linkedin.com/in/alejandroamigocursa/)
- [Javier Gañán Velasco](https://www.linkedin.com/in/javier-ganan-velasco/)
- [Ashot Ghazaryan Shahgeldyan](https://www.linkedin.com/in/ashotghazaryan/)
- [Alejandro Puig Porrino](https://www.linkedin.com/in/alejandro-puig-porrino-9936bb322/)
- [Leire Sánchez García](https://www.linkedin.com/in/leire-s%C3%A1nchez-garc%C3%ADa/)

## Our solution

ConnectiNTT builds **teams, not rankings of individuals**. The manager says how many people of each
role they need and gets a proposed team where every claim points to evidence in a CV, with the open
questions stated. Before changing anyone they see what the whole team gains, keeps and loses. When
the project ends, the employee tells **Enrique**, a voice assistant, what they did and what they want
next. The manager always decides.

## How it works

1. **Brief.** The manager describes the project in their own words. The app drafts roles, headcount,
   skills, location and dates, and the manager confirms them.
2. **Eligibility.** Hard filters (city, role, sector, availability) decide who can be considered. The
   manager chooses what "insurance experience" means: main sector only, or also a project for an
   insurer.
3. **Evidence.** Each CV is split into one item per skill, project, certification or methodology,
   keeping the path of the original field. A multilingual embedding model finds the most relevant
   items.
4. **Team scoring.** Every possible team is compared by weighted capability coverage, then by depth of
   evidence, then by semantic similarity. Semantic search ranks evidence; it never creates a skill.
5. **Proposal.** Each member comes with a responsibility, the evidence for it, pending questions and an
   alternative for their seat.
6. **What-if.** Swapping a member shows the effect on the full team, without saving anything.
7. **Approval.** The manager approves; the team and a kickoff summary are stored.
8. **Interview.** After the project the employee answers by voice or text and reviews it before it is
   saved. Confirmed answers become evidence, labelled separately from the CV, and can change the next
   proposal.

```
profiles.parquet ──► prepare_data.py ──► DuckDB + FAISS ──► FastAPI engine ◄──► web app ◄──► Enrique (ElevenLabs, optional)
```

| Part | Stack | Code |
|---|---|---|
| Web app | React 19, TypeScript, TanStack Start, Vite, Tailwind | [`frontend/`](frontend/src) |
| Matching engine | Python, FastAPI, DuckDB, FAISS, sentence-transformers | [`backend/`](backend/README.md) |
| Voice | ElevenLabs conversational agent with client tools | [Setup guide](docs/voice-setup.md) |

## Run it

No accounts or keys are needed for the first two levels. Data stays on your machine.

### 1. Web app only

Needs Node.js 22.12 or later.

```bash
cd frontend
npm install
npm run dev
```

Open the address Vite prints. Without the engine, proposals use a simpler rule-based matcher on a few
sample employees, and projects are saved in your browser.

### 2. Add the matching engine

Needs Python 3.13. From the repository root, in a second terminal (Windows PowerShell):

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe backend/prepare_data.py
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --port 8000
```

On Linux or macOS use `python3.13 -m venv .venv` and `.venv/bin/python`.

The first run downloads the embedding model (about 470 MB). The hackathon dataset belongs to the
challenge and is **not included**: `prepare_data.py` generates invented profiles instead. To use your
own, put a `profiles.parquet` with the [same columns](backend/make_sample_data.py) in the repository
root.

### 3. Add voice

Create your own ElevenLabs agent and set its ID: [docs/voice-setup.md](docs/voice-setup.md).

### Tests

```bash
cd frontend && npm test
```

```powershell
.\.venv\Scripts\python.exe -m pytest backend/test_pipeline.py -q
```

## Limits

This is a hackathon prototype.

- **No authentication, and the engine accepts requests from any origin.** Run it locally; do not expose
  it to the internet with real data.
- The engine knows one preloaded brief (insurance analytics in Madrid) and two roles, Data Engineer
  and Business Analyst. Other roles use the in-browser matcher.
- Availability dates and allocation are simulated.
- The interview interpreter uses rules, not a language model.
- The capability catalogue and weights are a judgement call; edit
  [`backend/project_brief.json`](backend/project_brief.json).
- Any use for real staffing decisions must meet data protection and AI regulation obligations.

## License

[Apache License 2.0](LICENSE). Third-party notices in [NOTICE](NOTICE).

Built with the help of Lovable, ElevenLabs, Claude Code, Codex and Gemini.
