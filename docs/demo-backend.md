# Demo: the backend section

The backend part of the demo script and the numbers for the slides (T-605). T-602 pastes the talk into `docs/demo-script.md` and the numbers into the numbers slide.

## Numbers

Measured on 2026-12-23. The counts change as work lands; each command gives the current value.

| Number | Value | Command |
|---|---|---|
| Routes | 39 (24 under `/api/`, 14 pages, 1 static) | `python -c "from src.api import create_app; print(len(list(create_app().url_map.iter_rules())))"` |
| Tests | Over 1,100 pass, 1 skipped, 1 deselected (`live`), in over 60 test files | `python -m pytest --cov=src -q` |
| Coverage of `src` | 99 percent; CI fails under 90 | `python -m pytest --cov=src -q --cov-report=term` |
| Tasks in the catalog | 22 | `python -c "import json; print(len(json.load(open('data/tasks.json'))))"` |
| Agents | 12 (11 enabled): 8 scripted and 4 that replay recorded real runs | `curl -s http://127.0.0.1:5000/api/stats` |
| Pull requests | Over 100 merged | `gh api "search/issues?q=repo:metaxylen/AgentArena+is:pr" --jq .total_count` (then `+is:merged`, `+is:open`) |
| Issues | Over 90 closed | `gh api "search/issues?q=repo:metaxylen/AgentArena+is:issue+is:closed" --jq .total_count` |
| Releases | 4 (latest `v1.0.0`) | `gh release list` |

## Routes

Printed from `app.url_map`:

| Route | Purpose |
|---|---|
| `GET /` | Home page: quick battle, standings and the latest battles |
| `GET /about` | About page: architecture and a scoring example |
| `GET /agents/<int:agent_id>` | Agent card: ratings with intervals, categories, opponents, last battles |
| `GET /arena` | Pick a task and 2 to 4 agents |
| `GET /battle/<int:battle_id>` | Watch a battle, then vote (blind) or just watch (side by side) |
| `GET /battle/<int:battle_id>/replay` | Replay a finished battle with a speed slider |
| `GET /compare` | Two to four agents side by side: who is better, at what and by how much |
| `GET /history` | Battle history with filters and pagination |
| `GET /leaderboard` | Rankings with intervals and a head-to-head matrix, with the Arena reference |
| `GET /tasks` | The task catalog |
| `GET /tasks/new` | Submit a judge-only task (S-03) |
| `GET /tv` | Arena TV: a self-running full-screen loop of battles, standings and head to head (S-11) |
| `GET /login` | Sign-in page (redirects to the arena when signed in) |
| `GET /register` | Sign-up page (redirects to the arena when signed in) |
| `GET /static/<path:filename>` | CSS, JS, images and vendored Bootstrap |
| `GET /api/health` | Liveness check |
| `GET /api/tasks` | Tasks, filtered by `?category=` |
| `GET /api/tasks/<int:task_id>` | One task |
| `POST /api/tasks` | Submit a judge-only task (rate limited per visitor) |
| `GET /api/agents` | The agents |
| `GET /api/agents/<int:agent_id>` | Agent card: ratings, record per opponent, recent battles |
| `POST /api/battles` | Start a battle (rate limited per visitor) |
| `GET /api/battles` | The latest battles, blind until voted |
| `GET /api/battles/history` | Battle history with filters and paging, blind until voted |
| `GET /api/battles/<int:battle_id>` | One battle; answers and scores only after the verdict |
| `GET /api/battles/<int:battle_id>/stream` | The battle's steps as Server-Sent Events |
| `POST /api/battles/<int:battle_id>/vote` | One blind vote per visitor |
| `POST /api/battles/<int:battle_id>/votes` | Same as `/vote` (older name) |
| `GET /api/leaderboard` | Leaderboard rows, overall or per category |
| `GET /api/leaderboard.csv` | The same rows as a spreadsheet download |
| `GET /api/votes.csv` | Human votes as a spreadsheet, only battles this visitor may see |
| `GET /api/leaderboard/matrix` | Pairwise vote record between agents |
| `GET /api/leaderboard/history` | Elo points per agent over time, seeded curves first |
| `GET /api/arena-reference` | The public Arena leaderboard snapshot |
| `GET /api/stats` | Facts for the home page |
| `GET /api/auth/me` | The signed-in user (or null) and a CSRF token |
| `POST /api/auth/register` | Create an account and sign in (S-06) |
| `POST /api/auth/login` | Sign in |
| `POST /api/auth/logout` | Sign out; the visitor id stays |

## Two-minute talk

1. **One store, one lock.** All battles, votes and leaderboard rows live in `DemoStore` (`src/api/demo_store.py`). Flask serves requests on several threads, so every read and write goes through one `threading.RLock`; two votes at the same moment are applied one after the other, so no update is lost.
2. **A battle comes from its inputs.** `build_battle` seeds its random choices with a private random seed made for each new scripted battle (the warm-start battles use their id). The same inputs and seed always give the same steps, answers and winner, so a restart can rebuild a scripted battle.
3. **Streaming.** `GET /api/battles/<id>/stream` replays the steps as Server-Sent Events. Each event has an id; a reload asks for `?resume=1`, so the race is joined where it is, and a client that sends `Last-Event-ID` continues from the next step. `?speed=` replays faster for the demo.
4. **Saved to a file.** After every change the store writes each battle's inputs and votes to `instance/battles.json` (a temp file, then `os.replace`, so a crash never leaves half a file). On start it rebuilds the battles and replays the votes. `flask --app run demo-reset` empties it. After a change to the engine or a task, old saves may replay differently; reset clears them. Real-engine battles and the votes on them stay in memory only.
5. **Scoring.** `src/api/services/scoring.py`: final score = 70 x correctness + 15 x speed + 15 x cost, where speed and cost are relative to the best correct answer, so a wrong answer gets nothing for being fast or cheap. Each vote moves Elo (K = 16) for every pair that includes the picked agent; a pair of two losers tells nothing and is skipped, and a tie moves every pair by half a win. A vote updates Elo, wins, losses, ties and win rate; the average score, time and cost on the leaderboard (and score per dollar) stay at their seeded values.
6. **Errors.** Every `/api/` error is JSON with a `code` and a message, so the frontend can show what went wrong; pages keep their HTML error pages.

## Questions the professor may ask

**Why Server-Sent Events and not WebSockets?** The data only goes one way, server to browser. SSE is plain HTTP and works with Flask without extra libraries.

**What happens if two people vote at the same time?** Both requests take the store's lock in turn. Each visitor's session has one vote per battle, so the second vote from the same visitor is refused, and different visitors' votes are applied one after the other.

**Are the battles real model calls?** Not live ones. Quick battle replays real runs of four models, recorded on 23 December 2026; the other demo agents are scripted. So the demo needs no network and no API key. The interfaces for real agents are in `src/agents/` and are the stretch goal in the plan.
