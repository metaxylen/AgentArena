# Final rehearsal pack (T-603)

For the final demo on 2027-01-08 (M6). It sits on top of [demo-script.md](demo-script.md) (who says what, the long Q&A), [demo-checklist.md](demo-checklist.md) (fresh-clone check) and [demo-backend.md](demo-backend.md). This page is what you open during the rehearsal: the timed script with a column for the real times, the commands in order, 12 questions an instructor is likely to ask, and the fallback plan.

Every command in section 2 was run offline (no network, no API key, no model call) on `main` at `8bb77b5`, macOS, Python 3.14, with the results noted next to it. The Windows lines were not run. Rerun section 2 on the demo laptop; that is the point of the rehearsal. On Windows, step 3 fails 7 tests on `main` (test-side only: Node output read as cp1254, a CRLF fixture, symlinks without admin rights, `os.fork`) until T-510 is merged.

## 1. Timed script (target 9:30, hard stop 10:00)

Rehearse it three times with a stopwatch and write the real time in the last column. If a row runs over by more than 15 seconds twice, cut it using the "Cut first" list below.

| Start | Len | Who | Segment | Real |
|---|---|---|---|---|
| 0:00 | 1:10 | A | Slides 1 to 3: problem, idea | |
| 1:10 | 0:15 | Y | Home: hero replay, ticker | |
| 1:25 | 0:10 | Y | Press **Q**, grid draw | |
| 1:35 | 0:55 | Y | Start lights, race, verdict (a four-agent race takes about 12 s at the default speed, measured) | |
| 2:30 | 0:30 | Y | Blind vote with keys 1 to 4, name reveal | |
| 3:00 | 0:20 | Y | Result poster | |
| 3:20 | 1:35 | Y | Leaderboard moves, whiskers, Bradley-Terry toggle, agent card | |
| 4:55 | 2:05 | D | Backend: architecture slide, `curl` health and leaderboard | |
| 7:00 | 0:40 | A | Real engine and security (slide 8) | |
| 7:40 | 0:30 | A | Numbers slide (slide 9) | |
| 8:10 | 0:40 | A | GitHub: closed PRs, contributors | |
| 8:50 | 0:40 | A | Team and next steps | |
| 9:30 | | all | Questions | |

Cut first, in this order: light theme switch (4:35, inside the 3:20 row), `/tasks/new` (4:45, inside the 3:20 row), agent card (4:15, inside the 3:20 row), terminal `curl` (6:00, inside the 4:55 row), GitHub tab (the 8:10 row; use slide 9).
The five moments that must survive any cut: start lights, live re-sorting, verdict read last to first, blind vote and name reveal, leaderboard moving.

Roles: A = Alparslan, D = Doruk, Y = Yiğit. Handovers: A to Y at 1:10 ("Yiğit will race them"), Y to D at 4:55 (Y presses the navbar to the architecture slide and says "Doruk will show what runs it"), D to A at 7:00.

## 2. Run of show: commands, in order

Use a throwaway data folder so the rehearsal never touches the real `instance/` files, and a spare port (the demo uses 5000; `5391` here only to avoid a clash on a laptop that already runs something).

| Step | Command | What you must see | Checked offline |
|---|---|---|---|
| 1. Sync | `git fetch origin --prune && git checkout main && git pull --ff-only origin main && git log -1 --oneline` | A short hash that matches GitHub | yes |
| 2. Install | `python -m venv .venv && source .venv/bin/activate && pip install -r requirements-dev.txt`<br>Windows (PowerShell): `python -m venv .venv; .venv\Scripts\Activate.ps1; pip install -r requirements-dev.txt` | No errors | yes (macOS) |
| 3. Tests | `python -m pytest -q --cov=src` | `981 passed, 1 skipped, 1 deselected`, total coverage 99% (CI fails under 90) | yes, 33 s |
| 4. Frontend rule | `python scripts/check_frontend.py` | `check_frontend: ok` | yes |
| 5. Reset data | `BATTLES_FILE=/tmp/ar-b.json USERS_FILE=/tmp/ar-u.json flask --app run demo-reset`<br>Windows (PowerShell): `$env:BATTLES_FILE="$env:TEMP\ar-b.json"; $env:USERS_FILE="$env:TEMP\ar-u.json"; flask --app run demo-reset` | prints `reset` | yes (macOS) |
| 6. Start | `BATTLES_FILE=/tmp/ar-b.json USERS_FILE=/tmp/ar-u.json PORT=5391 python run.py`<br>Windows (PowerShell, same window as step 5): `$env:PORT="5391"; python run.py` | Flask serving on `127.0.0.1:5391` | yes (macOS) |
| 7. Health | `curl -s localhost:5391/api/health` | `{"status":"ok"}` | yes |
| 8. Warm start | `curl -s localhost:5391/api/stats` | 7 agents, 12 battles, 11 votes, 22 tasks, 3 tools, 5 categories | yes |
| 9. Leaderboard | `curl -s localhost:5391/api/leaderboard \| head -c 400` | rows with `elo`, `elo_ci_low`, `elo_ci_high`, `bt_rating` | yes |
| 10. All pages | open `/`, `/arena`, `/leaderboard`, `/history`, `/about`, `/tasks/new`, `/battle/1`, `/battle/1/replay`, `/agents/1`, `/tv` | each answers 200 (checked with `curl`; `/tv` is the kiosk view and was not checked) | yes, except `/tv` |
| 11. Smoke | `python scripts/smoke_demo.py --base http://127.0.0.1:5391` | `21 passed, 0 failed` | yes |
| 12. A live battle | In the browser press **Q** on the home page. By terminal: `curl -s -c jar -X POST localhost:5391/api/battles -H 'Content-Type: application/json' -d '{"task_id":2,"agent_ids":[1,2,3,4]}'` then `curl -s -b jar localhost:5391/api/battles/<id>/stream` | `{"battle_id": n}`, then 28 SSE events ending in `battle_finished`; the stream lasted 12 s | yes |
| 13. Vote | `curl -s -b jar -X POST localhost:5391/api/battles/<id>/vote -H 'Content-Type: application/json' -d '{"participant_id": <id from GET /api/battles/<id>>}'` | a `reveal` list with `label`, `display_name`, `model` and `provider` for each of the four lanes, plus `elo_before`, `elo_after` and `elo_change` (merged in #179) | yes |
| 14. Real engine | stop the app, then `ENGINE=real AGENTARENA_MODE=mock BATTLES_FILE= USERS_FILE= PORT=5391 python run.py`, create a 2-agent battle as in step 12<br>Windows (PowerShell): `$env:ENGINE="real"; $env:AGENTARENA_MODE="mock"; $env:BATTLES_FILE=""; $env:USERS_FILE=""; $env:PORT="5391"; python run.py` | events `model_call`, `tool_call`, `tool_result`, `agent_finished`, `judge_result`, `battle_finished` (mock models, no key) | yes |
| 15. Reset | stop the app; `flask --app run demo-reset` with the same two file variables, then start `python run.py` | home shows 12 battles and 11 votes again | yes (step 5) |

Notes from the check run:
- Step 8 reads 14 battles and 13 votes after step 11, because the smoke script plays two battles and two votes. That is why step 15 exists: reset before the class, not during it.
- If `curl` returns HTML errors on every page except `/`, another program already holds the port. `python run.py` then prints "Port ... is in use" in its own window and your `curl` hits the other program. Check the first terminal window before blaming the app.
- With `ENGINE=real` on macOS the app logs one line that the 512 MB memory cap of the Python tool is not applied (macOS rejects `RLIMIT_AS`). Say it before an instructor finds it.
- The real engine needs `BATTLES_FILE=` empty (battles are not saved) only for this check. For the class run the demo engine (`python run.py`), which is what the run sheet in [demo-script.md](demo-script.md) assumes.

The night before: run steps 1 to 4, then `python run.py` (default files), play three battles, vote on two, and note one finished, voted, four-agent battle id. That id is the fallback battle in section 4. Copy `docs/screenshots/demo/walkthrough.gif`, `docs/slides/agentarena-demo.pdf` and a fresh screen recording to the laptop desktop.

## 3. Twelve likely questions, with answers from this repo

Short answers; the long forms are in [demo-script.md](demo-script.md) (Q&A) and the files named in brackets.

1. **Are these real AI models? Did you spend money?** No money, no network. The default `ENGINE=demo` plays scripted, deterministic battles; scoring, voting, ranking and streaming are real code. `ENGINE=real` runs a real agent loop, tools and judge with offline mock models (`AGENTARENA_MODE=mock`, the default), and we ran it above with no key. Free-tier providers (Gemini, Groq, OpenRouter, Ollama) are wired for `AGENTARENA_MODE=live` but were not part of the demo, and we never used paid APIs. [README, `src/agents/`]
2. **Then how is the leaderboard meaningful?** It starts from a seeded record (`data/leaderboard_seed.json`) so a fresh install has ratings and intervals; every human vote after that is a real Elo step (K = 16). The Elo chart shades the seeded part. We say plainly that the ratings are demo data, and the point of the product is the method: blind votes, intervals, a second ranking. [`docs/api.md`]
3. **Why Elo, and why also Bradley-Terry?** Elo is order-dependent but cheap and easy to animate on a vote. Bradley-Terry fits all games at once, so the order does not matter; when both rankings agree, the order is solid. [demo-script.md Q&A]
4. **What do the whiskers mean?** A 95 percent bootstrap interval: 200 resamples of the games with a fixed seed, Elo replayed on each, 2.5th and 97.5th percentile. Overlapping whiskers mean the data cannot separate two agents, so they share a rank range.
5. **How does blind voting work, and can it be cheated?** Lanes are A to D until you vote; the API hides names until that visitor voted (checked per visitor, two cookie jars in `scripts/smoke_demo.py`); history, agent cards and the home list hide them too. One vote per visitor per battle (second vote is 409). Seeded "showcase" battles whose result the home page shows take no vote (the #179 fix), so a revealed result cannot be voted blind. It is not account-proof: a visitor is a browser session, so a user with a second browser can vote twice on different battles. Votes are rate limited (10 battles per session per hour).
6. **Is the judge biased? Why trust it?** 70 of the 100 points come from a deterministic check (exact, numeric, contains, regex) where the task has one; the judge model's rubric only decides judge-only tasks. We also show judge agreement per agent, and Elo follows human votes, not the judge.
7. **How is the score computed?** `70 x correctness + 15 x speed + 15 x cost`; speed and cost are relative to the best correct answer, so a fast wrong answer gets no speed points. [`src/api/services/scoring.py`, `docs/demo-backend.md`]
8. **Is it safe to run code a model wrote?** Three places were reviewed ([security.md](security.md)): the Python tool runs in a separate process with no environment variables (no keys), a fresh temp folder, a timeout and CPU, file-size and (Linux) memory limits, plus a PEP 578 audit hook that refuses files outside its folder, sockets, new processes, signals and `ctypes`. The review found it could read `.env` and kill the server; both fixed and tested. Honest limit: not an OS sandbox, so run `ENGINE=real` only locally. On macOS the memory cap is not applied.
9. **Why Server-Sent Events, not WebSockets?** The stream is one-way, SSE is plain HTTP, reconnects by itself and resumes from `Last-Event-ID` (the smoke test checks that). A reload continues the race where it was.
10. **What happens if two people use it at once, or it restarts?** Flask threaded, one store behind one lock; battles, votes and visitor tasks are saved with a temp file and `os.replace` to `instance/battles.json`, so a restart keeps them (checklist step 9). It is a single-process classroom app, not built to scale horizontally.
11. **How did you split the work and prove who did what?** One plan (`docs/plan/PLAN.md`) with a task id, owner, deps and verify command per task; frozen contracts (`docs/contracts.md`); GitHub Flow with short branches, PRs, 1 approval and a CI gate (lint, format, tests with a 90 percent coverage floor, frontend rule check, commit-message check). The contributors graph and closed PR list are the evidence.
12. **What would you do next, and what did not work?** Next: run the real engine on free-tier models and let votes decide, a real sandbox (container) for the Python tool, and a login-bound vote so one person cannot vote with two browsers. Did not make it: no paid-model evaluation, and the demo's battles are scripted. Known inconsistency to mention only if asked: until #182 is merged the About page says Elo "start 1000" while the seeded board sits around 1500.

Questions you should not be surprised by but cannot answer from the repo: cost of running at scale, a user study, comparison with LMArena numbers. Say "we did not measure that" instead of guessing.

## 4. Failure fallback plan

Decide the order now, not on stage. Anyone can call "fallback" and the speaker switches without apologising.

| Level | Trigger | Switch to | Where it is |
|---|---|---|---|
| 0 | Nothing wrong | Live run | `python run.py` |
| 1 | A battle does not start or stream | The prepared finished battle: tab 3 `/battle/<id>`, or tab 4 `/battle/<id>/replay` at 2x. The poster and leaderboard still work | opened before the class |
| 2 | Animations stutter | Reduced motion (OS setting): every moment shows its end state at once | OS setting |
| 3 | The app will not start in 60 seconds | Stop trying. Play the screen recording or `docs/screenshots/demo/walkthrough.gif`; talk over it | desktop |
| 4 | Laptop or projector fails | Slides PDF `docs/slides/agentarena-demo.pdf` (also `docs/slides/previews/`) from a second device, plus the screenshots below | USB stick and phone |
| 5 | No network | Nothing changes except the GitHub tab: show slide 9 (testing and process) | slides |

Screenshots already in the repo, usable as stills if everything else fails: `docs/screenshots/demo/01-home-dark.jpg` to `12-history-light.jpg` follow the five moments in order (`03-start-lights`, `04-race`, `05-verdict`, `07-reveal`, `09-leaderboard-arrival`, `08-poster`). Attach them (and the GIF) to the v1.0.0 release assets so they survive a broken laptop: a release on GitHub can be opened from any machine.

Time rescue: at 7:00, if over time, skip the terminal and the engine slide and go to the numbers slide. If the room's questions start early, answer them live and drop the GitHub tab.

## 5. Rehearsal checklist

- [ ] Section 2 run on the demo laptop, every row matches.
- [ ] Three timed runs; real times written in section 1; total at or under 10:00.
- [ ] One run with the Wi-Fi off.
- [ ] One run using fallback level 1 and one using level 3, so the switch is not new on the day.
- [ ] Each of the three says the 12 answers in section 3 out loud once; the owner of each answer is the one who built it (Y: 1 to 5, D: 6 to 10, A: 11 and 12).
- [ ] Fallback files copied to the laptop desktop and to a second device.
- [ ] Branch presented is `main` at the tagged `v1.0.0` commit (or the release candidate); `git log -1 --oneline` read out loud to the team.
