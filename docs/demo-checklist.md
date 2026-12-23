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

Tick each line on your own machine. Do it once in light mode and once in dark mode.

| # | Step | Expected |
|---|---|---|
| 1 | Open `/` | Hero facts show numbers, latest battles list is filled (warm start), names hidden on battles you did not vote on |
| 2 | `/arena`: pick a task, 2 agents, Start battle | Moves to `/battle/<id>`, two columns stream steps live |
| 3 | `/arena` again with 4 agents | Four columns; on a phone width, lane tabs switch between them |
| 4 | Refresh the battle page mid-battle | The battle replays from the start and continues, nothing shown twice |
| 5 | Open the same battle in a second tab | Both tabs stream the same events |
| 6 | Vote with the mouse, then on another battle with the keyboard (`1` to `4`, `0` or `T` for a tie) | Names revealed, the judge agreement line appears |
| 7 | Open the same battle in a second browser (or a private window) | Still blind there; that browser can vote too |
| 8 | `/leaderboard` | Rows and the chart changed after the votes; category tabs and sorting work |
| 9 | Stop the server (`Ctrl+C`), start it again, open `/leaderboard` and the battle | Votes and battles are still there |
| 10 | `flask --app run demo-reset`, restart | Back to the warm-start leaderboard and latest list |
| 11 | Theme button in the navbar | Switches mode, choice survives a reload, no light flash on load |
| 12 | `/about` | Readable in both modes |
| 13 | Every page at 390 px (DevTools device toolbar) | No horizontal scroll, every button reachable |
| 14 | Restart with `BATTLES_PER_SESSION_PER_HOUR=10` and start 11 battles in one browser | The 11th shows a "try again" message (`429`); the default limit is 100 |

## 4. Run log

### 2026-12-13, ALP (Linux, Python 3.13, fresh clone of `main` at `395b486`)

- Section 1: install, `python -m pytest` (379 passed), `ruff check .` and `python run.py` all fine.
- Section 2: the smoke script passed 20 of 20 checks against `python run.py` with the default `STREAM_TIME_SCALE`.
- Section 3: steps 9, 10 and 14 were run with `curl` instead of a browser: battles and votes survive a restart, `demo-reset` prints `reset` and the next start is back at 12 battles and 11 votes, and the 11th battle in an hour answers `429` with `Retry-After: 3600`. The browser-only steps (1 to 8 and 11 to 13) are for each teammate's own run.

Problems found, each with an issue and a plan line:

| Issue | Task | Problem |
|---|---|---|
| #118 | T-307 | `GET /api/battles/<id>` shows final answers and scores while the battle is still `pending` |
| #119 | T-308 | `PORT` and `STREAM_TIME_SCALE` are not read through `Config`, and `.env.example` does not list them |

Already planned, not filed again: API errors that are still HTML (`405` on a wrong method) and no request size limit are T-502.
