# Demo checklist (T-306)

The full demo flow, run from a fresh clone before every release and before the rehearsal (T-603). Each teammate runs it on their own machine. Every problem becomes a GitHub issue labelled `bug` with steps to reproduce, and its fix gets a new `T-3xx` line in `docs/plan/PLAN.md`.

## 1. Fresh clone

```bash
git clone https://github.com/metaxylen/AgentArena.git agentarena-check
cd agentarena-check
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env                 # Windows: copy .env.example .env
python -m pytest -q
ruff check .
python run.py                        # http://127.0.0.1:5000
```

## 2. API smoke check (automatic)

With the server running, in a second terminal:

```bash
python scripts/smoke_demo.py
```

It plays two visitors (two cookie jars) and checks every page answers, a 2-agent and a 4-agent battle start, the stream ends with `battle_finished` and resumes after `Last-Event-ID`, a vote reveals the names and moves the leaderboard, a second vote is `409`, a second visitor still sees a blind battle and can vote, and `/api/stats` counts the new battles and votes. Every line must say `PASS`. Afterwards `flask --app run demo-reset` returns the demo to its warm-start data.

## 3. By hand in the browser

Tick each line on your own machine. Do it once in light mode and once in dark mode. Start from `flask --app run demo-reset` and then `python run.py`, and type `127.0.0.1`, not `localhost` (on macOS `localhost:5000` can reach AirPlay).

| # | Step | Expected |
|---|---|---|
| 1 | Open `/` | The headline, **Quick battle**, a finished battle replaying once, Standings and four latest battles (warm start); names hidden on battles you did not vote on; under Standings a line says the demo is scripted |
| 2 | Press **Q** | Grid card, start lights, four cars racing, a line saying these are recorded real runs and not a live API call, the verdict read from last place to first, then result cards, **How they worked** open with one column per agent, and the vote bar |
| 3 | `/arena`: pick a task and 2 agents (recorded models race only each other), Start battle | Moves to `/battle/<id>`, two lanes stream steps live; on a phone width, lane tabs switch between them |
| 4 | Refresh the battle page mid-race | The race continues where it was, nothing shown twice; **Watch again** restarts it |
| 5 | Open the same battle in a second tab | Both tabs show the same events |
| 6 | Vote with the mouse, then on another battle with the keyboard (`1` to `4`, `0` or `T` for a tie) | Names revealed with the Elo changes, a line says whether you and the judge agreed |
| 7 | Open the same battle in a second browser (or a private window) | Still blind there; that browser can vote too |
| 8 | **See the leaderboard** | After a vote on rated (scripted) agents the arrival banner says what moved; after a quick battle the table does not move and the four models sit under **Recorded real runs, not rated yet**. Category tabs, **Rank by** and sorting work |
| 9 | Tick two agents, **Compare 2 agents**; also open `/compare?agents=1,2` | For rated agents a headline with the margin, the scorecard, categories, head to head and the same task side by side; for recorded models under 10 votes, "Too few votes to compare ratings" |
| 10 | Open `/battle/7`, then an agent from the leaderboard | A finished side-by-side battle with its results at once; the agent card with Elo, categories and recent battles |
| 11 | Stop the server (`Ctrl+C`), start it again, open `/leaderboard` and the battle | Votes and battles are still there |
| 12 | Stop the server, `flask --app run demo-reset`, start it again | Back to the warm-start leaderboard: 13 battles, 11 votes |
| 13 | Theme button in the navbar | Switches mode, choice survives a reload, no light flash on load |
| 14 | `/about` and `/tv` | Readable in both modes; the TV loops by itself |
| 15 | Every page at 390 px (DevTools device toolbar) | No horizontal page scroll, every button reachable |
| 16 | Restart with `BATTLES_PER_SESSION_PER_HOUR=10` and start 11 battles in one browser | The 11th shows a "try again" message (`429`); the default limit is 100 |

## Before the talk

- Open [AgentArena-Final-Presentation.pptx](slides/AgentArena-Final-Presentation.pptx), the deck the team presents and hands in, on the demo laptop and check every slide. The HTML deck and its PDF are an extended version.
- The talk is ten minutes (team 10), Friday 25 December 2026 at 09:00.

## 4. Run log

### 2026-12-13, ALP (Linux, Python 3.13, fresh clone of `main` at `395b486`)

- Section 1: install, `python -m pytest` (379 passed), `ruff check .` and `python run.py` all fine.
- Section 2: the smoke script passed 20 of 20 checks against `python run.py` with the default `STREAM_TIME_SCALE`.
- Section 3: steps 9, 10 and 14 were run with `curl` instead of a browser: battles and votes survive a restart, `demo-reset` prints `reset` and the next start is back at 13 battles and 11 votes, and the 11th battle in an hour answers `429` with `Retry-After: 3600`. The browser-only steps (1 to 8 and 11 to 13) are for each teammate's own run.

Problems found, each with an issue and a plan line:

| Issue | Task | Problem |
|---|---|---|
| #118 | T-307 | `GET /api/battles/<id>` shows final answers and scores while the battle is still `pending` |
| #119 | T-308 | `PORT` and `STREAM_TIME_SCALE` are not read through `Config`, and `.env.example` does not list them |

Already planned, not filed again: API errors that are still HTML (`405` on a wrong method) and no request size limit are T-502.

### 2026-12-24, ALP (macOS, the final slides' app, branch `docs/readme-final`)

- `python -m pytest` 1213 passed, 1 skipped, 1 deselected; `scripts/smoke_demo.py` 21 of 21; the pages in step 10 of [final-rehearsal.md](final-rehearsal.md) answer 200.
- By hand, dark theme, desktop width: home, quick battle, race, verdict, How they worked, blind vote, leaderboard, Compare and `/battle/7`. Light theme and 390 px were not part of this run.
