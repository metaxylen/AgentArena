# Changelog

All notable changes to this project are listed here. Versions follow [semantic versioning](https://semver.org/).

## [Unreleased]

### Changed
- A shorter README with the current screens (T-519).
- The demo script, rehearsal pack and checklist follow the final slides and the app as released (T-519).

## [1.0.0] - 2026-12-24

The version handed in for SENG 461: four agents race on one task, a judge scores them, you vote blind, and Compare says who is better and by how much. It holds all the work since v0.4.0; the plan's 0.9.0 was not tagged separately, so its work is part of this release. 1,213 tests pass.

### Added
- The race as a race: four cars on a track, overtakes and ties as they happen, and a finish line (#225).
- Recorded real runs of Claude Opus, Claude Fable, GPT-6.3 Astra and Gemini Neon on eleven tasks, made on 23 December 2026. Quick battle replays them with their measured times and token counts. They are replays, not live API calls, and the screen says so (#225).
- "How they worked": every thought, tool call and result of each agent, side by side under the result cards (#225).
- Compare at `/compare?agents=1,2` (two to four agents): who leads, by how much and whether it is settled, who wins on quality, speed, cost and win rate, a scorecard, Elo by category, head to head and the same task side by side (#205, #208, #217, T-513).
- DeepSeek R1 as the eighth scripted agent, with list pricing, seeded ratings and warm-start battles (#191, S-14).
- `docs/slides/AgentArena-Final-Presentation.pptx`: the PowerPoint presentation the team hands in and presents; the HTML deck and its PDF stay as an extended version (#225, T-519).
- Screens that show ratings beside model names say that the demo is scripted; nothing is added with `ENGINE=real` (#215, #216).
- `docs/demo-backend.md`: the backend talk, the route table checked against the app, and the numbers for the slides, each with its command (#132, T-605).
- `docs/demo-script.md` and the slides in `docs/slides/` (standalone HTML and PDF, built by `scripts/build_slides.py`): a timed demo order, who says what and a fallback plan (#133, T-602).
- JSON error handlers for every `/api/` route (400, 404, 405, 413, 429, 500) with a `code` and a message, and a 16 KB request body limit (#124, T-502).
- Loading, empty and error states with retry on every page, and a connect timeout on the live battle (#129, T-503).
- `docs/api.md`: every route, error code and a curl example, with a test that keeps it in step with the app (#126, T-507).
- README rewritten for the demo: features, screenshots, architecture, setup on macOS, Linux and Windows, tests (#130, T-506).

### Changed
- Calmer screens: neutral surfaces, one violet accent, muted lane colours and a hexagon background (#225).
- One visual system on every page: 13 px minimum type, two surface levels, one label style, and each screen answering one question (#203, #204, #210, T-512, T-517, T-519).
- Home: one action, a short replay, standings and four latest battles; the ticker and the repeated panels are gone (#206, T-515).
- Battle and replay: one running order, result cards with Passed or Failed and the full answer, a vote bar that stays at the bottom, and a finished battle that opens finished (#209, #211, T-514).
- Leaderboard and agent card: the table first, extra columns behind **More columns**, ticked rows open Compare (#207, T-516).
- Leaderboard: leader and margin under the title, a rank spread beside each position, and recorded models kept apart until they have ten votes (#225).
- Arena TV is calmer and readable from the back of a room (#212, T-518).
- Quick battle draws no mock agent and only tasks with an automatic check (#215).
- The demo script, rehearsal pack, checklist and README follow the new screens, in four speaking parts (#216, T-519).
- CI fails when test coverage of `src` drops under 90 percent (#125, T-504).

### Fixed
- Real engine: visitor questions, failed battles, the numeric check and the step limits (#225).
- The scripted answer, check result, score, reason and judge's pick agree; a reload joins the race where it is; the lanes of a blind battle stay secret (#211, #214, #215).
- Non-UTF-8 tool output, non-finite numbers, empty model replies and whitespace-only passwords are rejected or handled (#193, T-511).

## [0.4.0] - 2026-12-23

The race control release, as integrated on `release/demo-integration` (#167): every page redesigned, the battle as a live broadcast, rankings with intervals and history, accounts, replay, visitor tasks and the real agent engine. The later README, demo script and slides (#130, #133) are listed under 1.0.0.

### Added
- Demo history on every start: the warm-start battles are also seeded in memory when saving is off (`DEMO_HISTORY`), the vote response carries each lane's Elo move, and a metric with fewer than 5 votes reads "needs 5 votes" instead of 0.0% (#179, T-604-B).
- Race control design for every page: graphite dark and warm paper light themes, lane colours A to D, vendored Barlow Condensed, Inter and JetBrains Mono, a timing-tower leaderboard and one navbar order on every page (#152, T-508).
- Battle as a live broadcast: a five-light start gantry that opens the stream on lights out, a live timing tower that re-sorts on overtakes with token and cost tickers, a verdict read out from last place to first with the 70/15/15 bars, and names that flip lane by lane after the vote with the Elo change (#164, S-10).
- Home page quick battle (`Q`) with a grid draw, "Run this task" on the latest rows, the latest battle as the hero with a race strip, an arena ticker and "Today in the arena" with the champion, podium and closest rivalry (#165, S-08).
- Race result poster: 1200x630 and 1080x1350 images in Graphite and Paper with a preview dialog, download, copy image, copy link, native share, and Open Graph and Twitter tags (#162, T-419-B).
- Elo history: `GET /api/leaderboard/history`, a sparkline per leaderboard row, an "Elo over time" chart on the leaderboard and the agent card, and a leaderboard that shows what a vote just changed (#163, S-09).
- Stats pages: blind or side-by-side battle modes, 95% bootstrap interval whiskers and rank spread, *Rank by* Elo, Bradley-Terry, score per dollar or steps per solve, a head-to-head win matrix, the agent card page `/agents/<id>` and the battle history page `/history` (#157, #138, #140, #143, #145; T-411 to T-417, S-02).
- Accounts: register, sign in and sign out with salted password hashes and CSRF tokens, saved to `instance/users.json` (`USERS_FILE`); battles record `created_by` (#153, #154, S-06, S-07).
- Battle replay page `/battle/<id>/replay` with a 0.25x to 8x speed slider and a timeline (#155, S-04).
- Visitor tasks: `/tasks/new` and `POST /api/tasks` for judge-only tasks, limited by `TASKS_PER_SESSION_PER_HOUR` (#156, S-03).
- The real agent engine behind `ENGINE=real`: mock and scripted model clients, a calculator, a file reader and a Python tool, the agent loop with step, time and token limits, an OpenAI-compatible client with pricing, the threaded battle runner, the judge with deterministic checks and a mock mode, and judging and scoring inside the runner; `AGENTARENA_MODE=mock` by default (#135 to #149; T-104, T-201 to T-205, T-301, T-303, T-401, T-403).
- Prompts, temperature and the judge flag in `data/agents.json` (#144, T-108).
- Gzip for pages, CSS, JS and JSON, with per-ETag caching of static files (#167, R-05).
- Arena TV at `/tv`: a full-screen presentation loop of a battle, the result, the standings and a head to head, with Space, N, F and Esc keys and an upright phone layout (#172, S-11).
- Result card after the vote: a 1200 x 630 PNG with the task, each agent's score bar and the judge's pick, plus a copy-link button; the race result poster of #162 builds on it (#127, T-419).
- Three seeded battles on the home Latest list show their verdict from the first visit (`showcase` in `data/demo_battles.json`); voting on such a public-result battle returns a 409 (#179, T-604-B).
- CSV downloads of the leaderboard (`GET /api/leaderboard.csv`) and the human votes (`GET /api/votes.csv`) with links on the leaderboard page; votes on a battle the caller may not see yet are left out (#188, S-12).
- Weak `ETag` and `304 Not Modified` on the read-only JSON that every visitor gets the same (#189, S-13).
- `docs/final-rehearsal.md`: a timed run of show, likely instructor questions and a fallback ladder for the rehearsal (#181, T-603).

### Changed
- About states the real Elo settings: ratings start from a seeded record (the board sits around 1500), K = 16 per vote, and the 95% interval is a bootstrap of 200 resamples; the 1000 start and K = 32 belong to the replay design only (#179, #182, T-604-B, R-03).
- The home latest-battles list holds only real battles; the static list `data/latest_battles.json` named battles 1039 to 1042 that never existed and every link 404ed (#179, T-604-B).
- The demo docs follow the redesign: README features, screenshots, architecture and settings, a minute-by-minute run sheet with Q&A in `docs/demo-script.md`, and a rebuilt 12-slide deck in the product look with measured numbers (T-602-B).
- Judged real-engine runs carry an outcome, so the leaderboard and history stats also work after an `ENGINE=real` battle (#167, T-303).
- A quick battle hands the start lights over to the battle page instead of running two start sequences (#167, S-08).
- One design system across every page: shared type, spacing, table and page-header tokens in `main.css` (#173, T-508).
- No green or teal in the UI: the success colour is violet (#178, T-509).
- The battle rate limit says "try again in 48 minutes" instead of raw seconds; `Retry-After` and `retry_after` keep exact seconds (#179, T-604-B).
- The test suite passes on Windows (#187, T-510).

### Fixed
- Demo QA: no layout shift when the battle loads, the race starts at once under reduced motion, one filter chip row on every list page, and visitor tasks stay out of the quick-battle pool (#170, R-05).
- Leaderboard table fits at 1440 px, the FINISH stamp no longer covers the stats, and a wrong answer no longer reads "Finished 1st" (#178, T-509).
- `python_exec` no longer fails on macOS: the `RLIMIT_AS` memory cap is skipped there, the other limits stay (#175, T-203).

### Security
- Security review of the Python tool, the file reader and the judge (`docs/security.md`). `python_exec` now runs under a PEP 578 audit hook that refuses files outside its folder, sockets, new processes, signals and `ctypes`, and its output goes to a size-capped file; before, model-written code could read the app's `.env` and stop the server (#150, T-501).
- Account forms and `/api/auth` routes use CSRF tokens; passwords are stored as salted hashes only (#153, S-06).

## [0.3.0] - 2026-12-16

Visitors, stats and accessibility: each visitor gets one blind vote, the home page shows live facts, and the battle and leaderboard pages work with a keyboard and a screen reader. Tagged on `a0edc54`, the merge of #122 and the last M3 change on `main`; the PRs merged after it (#124 on) belong to 0.4.0 and later.

### Added
- Visitor sessions with one blind vote per visitor and a battle rate limit with `Retry-After` (#108, T-208).
- `GET /api/stats` and the home page facts filled from it (#107, #113, T-311, T-312-b).
- About page with the architecture diagram and a scoring example (#110, T-312-a).
- Vote shortcuts, judge agreement and the step-limit ending on the battle page (#114, T-410).
- Step-limit endings, three error kinds and varied phrasing in the scripted battles (#116, T-418).
- `scripts/smoke_demo.py` and `docs/demo-checklist.md`: a scripted end-to-end check of the demo and its run log (#120, T-306).

### Changed
- Demo scoring and Elo moved into `src/api/services/scoring.py` (#115, T-402).
- `PORT` and `STREAM_TIME_SCALE` are read through `Config`, and `.env.example` lists them (#122, T-308).

### Fixed
- Accessibility and keyboard pass on every page: focus ring on the theme toggle, form errors announced, finishes announced on the battle page, the Elo chart's text alternative ranked by rating (#111, #112, T-305-a, T-305-b).
- The latest battles list stays blind, one entry per battle (#108, T-208).
- A battle that has not finished no longer shows answers or scores to a visitor who reads it early (#121, T-307).

## [0.2.0] - 2026-12-11

The first runnable version: the demo app with saved battles, dark mode and 22 tasks.

### Added
- Runnable demo app: the prototype served by Flask with JSON routes, a scripted Server-Sent-Events battle stream, blind votes and the leaderboard (#84, T-109).
- Frozen contracts, shared types and a sample battle stream for the agents (#81, T-103).
- Final scores, winner and Elo as pure, tested functions (#100, T-402 part one).
- `Config` and `TestConfig`, read once from the environment and `.env`, with shared pytest fixtures (#99, T-101).
- Battles and votes saved to `instance/battles.json` and reloaded at startup, a `flask demo-reset` command, and a warm start from `data/demo_battles.json` on a fresh checkout (#101, #105, T-211, T-212).
- Task catalog guide and a seed-data test; four more tasks, 22 in total over math, code, file QA, reasoning and arena-hard (#102, #105, T-106, T-212).
- Dark mode: colour tokens, a theme switch in the navbar and dark styles for every page (#103, #104, T-213-a, T-213-b).
- Clickable static prototype of every page and open Arena reference data (#67, #77, T-007, T-009).
- Frontend rule checker, GitHub Actions CI, pinned requirements and `pyproject.toml` (#78, #80, #83, T-003, T-004, T-005).

### Changed
- Team plan with owners, contracts and tasks, re-split on top of the demo app (#64, #94, T-010).
- Real code owners per area (#66, T-002).

## [0.1.0] - 2026-11-08

### Added
- Project skeleton: Flask backend areas (`src/api`, `src/agents`), frontend area (`src/frontend`) and tests.
- Course rules and git workflow for agents and teammates (`AGENTS.md`, `CLAUDE.md`).
- CODEOWNERS, pull request template and issue templates.
- `.gitignore`, `.env.example` and base `requirements.txt`.
