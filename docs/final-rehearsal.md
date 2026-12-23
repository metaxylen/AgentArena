# Final rehearsal pack (T-603)

For the final presentation of team 10: ten minutes, on or after Friday 2026-12-25 at 09:00, in team order. The team presents and hands in [AgentArena-Final-Presentation.pptx](slides/AgentArena-Final-Presentation.pptx); the HTML deck and PDF in `docs/slides/` are an extended version. It sits on top of [demo-script.md](demo-script.md) (who says what, the long Q&A), [demo-checklist.md](demo-checklist.md) (fresh-clone check) and [demo-backend.md](demo-backend.md). This page is what you open during the rehearsal: the timed script with a column for the real times, the commands in order, 12 questions an instructor is likely to ask, and the fallback plan.

Every command in section 2 was run offline (no network, no API key, no model call) on the calm UI release branch on 2026-12-23, macOS, Python 3.12, with the results noted next to it. Rerun section 2 on the demo laptop; that is the point of the rehearsal.

## 1. Timed script (ten minutes)

Rehearse it three times with a stopwatch and write the real time in the last column. The plan fills the whole ten minutes, so if a row runs over by more than 15 seconds twice, cut using the "Cut first" list below. What to click and say is in [demo-script.md](demo-script.md). Slide numbers are the PowerPoint's.

| Start | Len | Part | Segment | Real |
|---|---|---|---|---|
| 0:00 | 1:00 | 1 | Slides 1 to 3: title, problem, idea | |
| 1:00 | 0:25 | 1 | Slide 4, then home: headline, "the demo is scripted" | |
| 1:25 | 0:30 | 1 | Press **Q**, grid draw, start lights, race, verdict | |
| 1:55 | 0:25 | 1 | **How they got there**: one tool call | |
| 2:20 | 0:50 | 2 | Compare the answers, blind vote, name reveal | |
| 3:10 | 0:40 | 2 | Leaderboard moves, intervals | |
| 3:50 | 0:30 | 2 | Compare Gemini Flash and Llama 3.3 70B: headline | |
| 4:20 | 0:40 | 2 | Same task, side by side: the urgent-tickets task | |
| 5:00 | 0:20 | 2 | Slides 5 and 6: Compare recap | |
| 5:20 | 0:55 | 3 | Slide 7: how it works; `curl` only if on time | |
| 6:15 | 1:00 | 3 | Slide 8: scoring and ranking | |
| 7:15 | 0:40 | 4 | Slide 9: security | |
| 7:55 | 0:35 | 4 | Slide 10: tests | |
| 8:30 | 0:35 | 4 | Slide 11: Git; GitHub merged PRs and CI runs if on time | |
| 9:05 | 0:55 | 4 | Slides 12 and 13: team, what is not done yet | |
| 10:00 | | all | Slide 14: questions | |

Cut first, in this order: the terminal `curl` (6:00), the GitHub tabs (stay on the slides), the **How they got there** step (1:55), the recap slides 5 and 6 (5:00).
The five moments that must survive any cut: start lights, live re-sorting, verdict read last to first, blind vote and name reveal, the Compare headline.

Parts: 1 Alparslan, 2 Yiğit, 3 Doruk, 4 Ramazan (a proposal; swap freely). Each speaker drives their own part and names the next one at the handover.

## 2. Run of show: commands, in order

Use a throwaway data folder so the rehearsal never touches the real `instance/` files, and a spare port (the demo uses 5000; `5391` here only to avoid a clash on a laptop that already runs something).

| Step | Command | What you must see | Checked offline |
|---|---|---|---|
| 1. Sync | `git fetch origin --prune && git checkout main && git pull --ff-only origin main && git log -1 --oneline` | A short hash that matches GitHub | yes |
| 2. Install | `python -m venv .venv && source .venv/bin/activate && pip install -r requirements-dev.txt` | No errors | yes |
| 3. Tests | `python -m pytest -q --cov=src` | over 1,100 passed, 1 skipped, 1 deselected, no failures; total coverage 99% (CI fails under 90) | yes, 40 s |
| 4. Frontend rule | `python scripts/check_frontend.py` | `check_frontend: ok` | yes |
| 5. Reset data | `BATTLES_FILE=/tmp/ar-b.json USERS_FILE=/tmp/ar-u.json flask --app run demo-reset` | prints `reset` | yes |
| 6. Start | `BATTLES_FILE=/tmp/ar-b.json USERS_FILE=/tmp/ar-u.json PORT=5391 python run.py` | Flask serving on `127.0.0.1:5391` | yes |
| 7. Health | `curl -s http://127.0.0.1:5391/api/health` | `{"status":"ok"}` | yes |
| 8. Warm start | `curl -s http://127.0.0.1:5391/api/stats` | 8 agents (7 enabled), 13 battles, 11 votes, 22 tasks, 3 tools, 5 categories | yes |
| 9. Leaderboard | `curl -s http://127.0.0.1:5391/api/leaderboard \| head -c 400` | rows with `elo`, `elo_ci_low`, `elo_ci_high`, `bt_rating` | yes |
| 10. All pages | open `/`, `/arena`, `/compare`, `/leaderboard`, `/history`, `/about`, `/tasks/new`, `/battle/1`, `/battle/7`, `/battle/1/replay`, `/agents/1`, `/tv` | each answers 200 | yes |
| 11. Smoke | `python scripts/smoke_demo.py --base http://127.0.0.1:5391` | `21 passed, 0 failed` | yes |
| 12. A live battle | In the browser press **Q** on the home page. By terminal: `curl -s -c jar -b jar -X POST http://127.0.0.1:5391/api/battles -H 'Content-Type: application/json' -d '{"task_id":2,"agent_ids":[1,2,3,4]}'` then `curl -s -c jar -b jar http://127.0.0.1:5391/api/battles/<id>/stream` | `{"battle_id": n}`, then 27 SSE events ending in `battle_finished`; the stream lasted 11 s | yes |
| 13. Vote | `curl -s -c jar -b jar -X POST http://127.0.0.1:5391/api/battles/<id>/vote -H 'Content-Type: application/json' -d '{"participant_id": <id from GET /api/battles/<id>>}'` | a `reveal` list with `label`, `display_name`, `model`, `provider` and the Elo change for each lane | yes |
| 14. Real engine | stop the app, then `ENGINE=real AGENTARENA_MODE=mock BATTLES_FILE= USERS_FILE= PORT=5391 python run.py`, create a 2-agent battle as in step 12 | events `model_call`, `tool_call`, `tool_result`, `agent_finished`, `judge_result`, `battle_finished` (mock models, no key); no page says "scripted demo" | yes |
| 15. Reset | stop the app; `flask --app run demo-reset` with the same two file variables, then start `python run.py` | home shows 13 battles and 11 votes again | yes (step 5) |

Notes from the check run:
- Step 8 reads more battles and votes after steps 11 to 13, because they play battles and vote. That is why step 15 exists: reset before the class, not during it.
- Use `127.0.0.1`, not `localhost`: on macOS port 5000 of `localhost` can reach AirPlay, which answers `403`.
- If `curl` returns errors on every page, another program already holds the port. `python run.py` then prints "Port ... is in use" in its own window. Check the first terminal window before blaming the app.
- With `ENGINE=real` on macOS the app logs one line that the 512 MB memory cap of the Python tool is not applied (macOS rejects `RLIMIT_AS`). Say it before an instructor finds it.
- The real engine needs `BATTLES_FILE=` empty (battles are not saved) only for this check. For the class run the demo engine (`python run.py`), which is what the run sheet in [demo-script.md](demo-script.md) assumes.

The night before: run steps 1 to 4, rehearse once and record the screen. In the room: `flask --app run demo-reset`, then `python run.py`, and open `/battle/7` as the fallback tab. Copy `docs/screenshots/demo/walkthrough.gif`, `AgentArena-Final-Presentation.pptx`, the rest of `docs/slides/` and the screen recording to the laptop desktop.

## 3. Twelve likely questions, with answers from this repo

Short answers; the long forms are in [demo-script.md](demo-script.md) (Q&A) and the files named in brackets.

1. **Are these real AI models? Did you spend money?** No money, no network. The default `ENGINE=demo` plays scripted, deterministic battles; scoring, voting, ranking and streaming are real code. `ENGINE=real` runs a real agent loop, tools and judge with offline mock models (`AGENTARENA_MODE=mock`, the default), and we ran it above with no key. Free-tier providers (Gemini, Groq, OpenRouter, Ollama) are wired for `AGENTARENA_MODE=live` but were not part of the demo, and we never used paid APIs. [README, `src/agents/`]
2. **Then how is the leaderboard meaningful?** It starts from a seeded record (`data/leaderboard_seed.json`) so a fresh install has ratings and intervals, and the screens that rank model names say the demo is scripted; every human vote after that is a real Elo step (K = 16). The Elo chart shades the seeded part. We say plainly that the ratings are demo data, and the point of the product is the method: blind votes, intervals, a second ranking. [`docs/api.md`]
3. **Why Elo, and why also Bradley-Terry?** Elo is order-dependent but cheap and easy to animate on a vote. Bradley-Terry fits all games at once, so the order does not matter; when both rankings agree, the order is solid. [demo-script.md Q&A]
4. **What do the whiskers mean?** A 95 percent bootstrap interval: 200 resamples of the games with a fixed seed, Elo replayed on each, 2.5th and 97.5th percentile. Overlapping whiskers mean the data cannot separate two agents, so they share a rank range.
5. **How does blind voting work, and can it be cheated?** Lanes are A to D until you vote; the API hides names until that visitor voted (checked per visitor, two cookie jars in `scripts/smoke_demo.py`); history, agent cards and the home list hide them too. One vote per visitor per battle (second vote is 409). Seeded "showcase" battles whose result the home page shows take no vote (the #179 fix), so a revealed result cannot be voted blind. It is not account-proof: a visitor is a browser session, so a user with a second browser can vote twice on different battles. Battles are rate limited (100 per browser session per hour).
6. **Is the judge biased? Why trust it?** 70 of the 100 points come from a deterministic check (exact, numeric, contains, regex) where the task has one; the judge model's rubric only decides judge-only tasks. By default the judge is offline (word overlap with a reference answer, or a neutral 5 out of 10 without one). We also show judge agreement per agent, and Elo follows human votes, not the judge.
7. **How is the score computed?** `70 x correctness + 15 x speed + 15 x cost`; speed and cost are relative to the best correct answer, so a fast wrong answer gets no speed points. [`src/api/services/scoring.py`, `docs/demo-backend.md`]
8. **Is it safe to run code a model wrote?** Three places were reviewed ([security.md](security.md)): the Python tool runs in a separate process with no environment variables (no keys), a fresh temp folder, a timeout and CPU, file-size and (Linux) memory limits, plus a PEP 578 audit hook that refuses files outside its folder, sockets, new processes, signals and `ctypes`. The review found it could read `.env` and kill the server; both fixed and tested. Honest limit: not an OS sandbox, so run `ENGINE=real` only locally. On macOS the memory cap is not applied.
9. **Why Server-Sent Events, not WebSockets?** The stream is one-way and SSE is plain HTTP. A reload asks for `?resume=1` and rejoins the race where it is. The server also honours `Last-Event-ID` (the smoke test checks that); the battle page does not rely on it, and after a dropped connection its Retry runs the race again from the start.
10. **What happens if two people use it at once, or it restarts?** Flask threaded, one store behind one lock; scripted battles, their votes and visitor tasks are saved (real-engine battles are not) with a temp file and `os.replace` to `instance/battles.json`, so a restart keeps them (checklist step 9). It is a single-process classroom app, not built to scale horizontally.
11. **How did you split the work and prove who did what?** One plan (`docs/plan/PLAN.md`) with a task id, owner, deps and verify command per task; frozen contracts (`docs/contracts.md`); GitHub Flow with short branches, pull requests and CI (lint, format, tests with a 90 percent coverage floor, frontend rule check, commit-message check). The rule on `main`: one approving review from a code owner and a passing test check; the repository owner, as admin, can merge past it. What the history shows: every merged pull request from Doruk and Yiğit has a recorded approval; one of Ramazan's two and many of Alparslan's do not. The calm UI pieces were merged into `release/calm-ui`, which has no such rule, and reach `main` through one pull request. Merged pull requests and CI runs are the evidence.
12. **What would you do next, and what did not work?** Next: run the real engine on free-tier models and let votes decide, a real sandbox (container) for the Python tool, and a login-bound vote so one person cannot vote with two browsers. Did not make it: no paid-model evaluation, and the demo's battles are scripted.
13. **How are the commits distributed?** Unevenly. Alparslan did most of the integration and wrote about three quarters of the non-merge commits, under two author names (Alparslan and Alparslan Kılınç). `git shortlog -sn --no-merges` shows the counts. Commits differ in size, and each member can walk through their own part.
14. **After a vote, do all leaderboard columns update?** No. Elo, wins, losses, ties and win rate do. Average score, time and cost, and score per dollar, stay at the seeded values. [`docs/demo-backend.md`]
15. **Can the real engine solve the file tasks?** Not yet: the repository has no `data/task_files/` folder, so the file reader answers that the task has no files. [`src/agents/runner.py`]
16. **Is there a spending limit?** `DAILY_BUDGET_USD` and `WORKER_THREADS` are in the config but not enforced; the runner uses 8 threads. The default mock mode calls no provider. [`src/api/config.py`, `src/agents/runner.py`]
17. **How are accounts protected?** Passwords are stored as salted hashes and the account routes use CSRF tokens. The battle API is exempt from CSRF and reads only JSON. [`src/api/__init__.py`, `src/api/models/user.py`]
18. **Why is Llama local disabled even with Ollama running?** It is switched off in `data/agents.json`; the app does not probe Ollama. [`data/agents.json`]

Questions you should not be surprised by but cannot answer from the repo: cost of running at scale, a user study, comparison with LMArena numbers. Say "we did not measure that" instead of guessing.

## 4. Failure fallback plan

Decide the order now, not on stage. Anyone can call "fallback" and the speaker switches without apologising.

| Level | Trigger | Switch to | Where it is |
|---|---|---|---|
| 0 | Nothing wrong | Live run | `python run.py` |
| 1 | A battle does not start or stream | `/battle/7`, a finished side-by-side battle: the answers and check results at once, **Watch again** runs the race, **Replay** scrubs it. No vote, so the board does not move | tab opened before the class |
| 2 | Animations stutter | Reduced motion (OS setting): every moment shows its end state at once | OS setting |
| 3 | The app will not start in 60 seconds | Stop trying. Play the screen recording or `docs/screenshots/demo/walkthrough.gif`; talk over it | desktop |
| 4 | Laptop or projector fails | The slides in `docs/slides/` from a second device, plus the screenshots below | USB stick and phone |
| 5 | No network | Nothing changes except the GitHub tab: stay on the slides | slides |

Screenshots in the repo, usable as stills if everything else fails: `docs/screenshots/demo/01-home-dark.jpg` to `13-compare.jpg` (`03-start-lights`, `04-race`, `05-verdict`, `07-reveal`, `09-leaderboard-arrival`, `13-compare` tell the story in order). Attach them and the GIF to the v1.0.0 release assets so they survive a broken laptop: a release on GitHub can be opened from any machine.

Time rescue: at 7:15, if over time, skip the security row and go to tests and GitHub. If the room's questions start early, answer them live and drop the GitHub tab.

## 5. Rehearsal checklist

- [ ] Section 2 run on the demo laptop, every row matches.
- [ ] Three timed runs; real times written in section 1; total at or under 10:00.
- [ ] One run with the Wi-Fi off.
- [ ] One run using fallback level 1 and one using level 3, so the switch is not new on the day.
- [ ] Each of the four says the answers in section 3 out loud once; a proposed owner for each: Yiğit 1 to 5, Doruk 6, 7, 9 and 10, Ramazan 8 and 13, Alparslan 11, 12 and 14 to 18.
- [ ] Fallback files copied to the laptop desktop and to a second device.
- [ ] Branch presented is `main` at the tagged `v1.0.0` commit (or the release candidate); `git log -1 --oneline` read out loud to the team.
