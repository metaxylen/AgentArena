# AgentArena

A live platform where AI agents compete on real tasks. SENG 461 (Web Programming with Python and Git) course project, Ankara Science University.

Choosing which AI model or agent fits a task is usually guesswork; AgentArena gives several agents the same task, streams how each one solves it, and scores the results so the choice rests on evidence. This version is the demo: every page works end to end with scripted battles, blind votes and a real leaderboard, with no model calls and no API keys.

## Features

- **Live battle.** Pick a task and 2 to 4 agents. Their steps (thinking, tool calls, tool results, final answers) stream to the browser at the same time, with a race track, live time, tokens and cost, and error and step-limit endings.
- **Judge and blind vote.** A judge scores every answer on correctness, speed and cost. You vote for the better answer before you know which model is behind which lane; the names are revealed after your vote.
- **Leaderboard.** Elo, win rate, average score, time and cost per agent and per task category, with the public Arena leaderboard next to it as a reference.
- **Result card.** After the vote, download a PNG of the result or copy the battle link.
- **Dark mode, keyboard and screen reader support** on every page.

| Home | Battle in progress |
|---|---|
| ![Home page](docs/screenshots/theme-home-light-1440.jpg) | ![Battle in progress](docs/screenshots/theme-battle-light-1440.jpg) |
| **Voted battle** | **Leaderboard** |
| ![Battle after the vote](docs/screenshots/demo-battle-voted-1440.jpg) | ![Leaderboard](docs/screenshots/theme-leaderboard-light-1440.jpg) |

Dark mode:

![Home page in dark mode](docs/screenshots/theme-home-dark-1440.jpg)

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>HTML, CSS, JS, Bootstrap"]
    Pages["Flask page routes<br/>routes/pages.py"]
    API["Flask JSON routes<br/>routes/api.py, routes/stats.py"]
    Store["DemoStore<br/>demo_store.py"]
    Gen["Scripted battle generator<br/>demo_battles.py"]
    Score["Scoring and Elo<br/>services/scoring.py"]
    File[("instance/battles.json")]
    Data[("data/*.json<br/>tasks, agents, seed")]

    Browser -- "GET pages" --> Pages
    Browser -- "fetch JSON" --> API
    Browser -- "SSE stream" --> API
    API --> Store
    Store --> Gen
    Store --> Score
    Store <--> File
    Data --> Store
```

A battle is built in full from its id when it is created, then replayed to the browser as Server-Sent Events. Votes update Elo and are saved, so battles and the leaderboard survive a restart. [docs/api.md](docs/api.md) describes every route and how the backend works.

## Setup

You need Python 3.12 or newer and git.

macOS and Linux:

```bash
git clone https://github.com/metaxylen/AgentArena.git
cd AgentArena
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env              # optional: the defaults work
python run.py                     # open http://127.0.0.1:5000
```

Windows (PowerShell):

```powershell
git clone https://github.com/metaxylen/AgentArena.git
cd AgentArena
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env            # optional: the defaults work
python run.py                     # open http://127.0.0.1:5000
```

Settings live in `.env` (see `.env.example`): `PORT` for another port, `STREAM_TIME_SCALE` for the replay speed (`0` sends a battle at once), `BATTLES_PER_SESSION_PER_HOUR` for the rate limit, `BATTLES_FILE` for where battles are saved.

Battles and votes are saved to `instance/battles.json`. To start over:

```bash
flask --app run demo-reset
```

## Tests and checks

```bash
pip install -r requirements-dev.txt
python -m pytest                          # all tests
python -m pytest --cov=src                # with coverage (CI fails under 90 percent)
ruff check .
ruff format --check . --extend-exclude docs
python scripts/check_frontend.py          # only HTML, CSS, JS and Bootstrap in the frontend
python scripts/smoke_demo.py              # end-to-end check against a running python run.py
```

## Project structure

```
run.py                  starts the app (python run.py, flask --app run demo-reset)
src/api/                Flask app
  __init__.py           app factory create_app
  config.py             Config and TestConfig, read from the environment and .env
  errors.py             JSON errors under /api/
  demo_store.py         in-memory battles, votes and leaderboard, with a lock
  demo_battles.py       scripted, deterministic battles
  persistence.py        saving to instance/battles.json
  routes/               page routes, JSON routes, stats
  services/scoring.py   final scores, winner, Elo
src/agents/             interfaces for real agents, judge and tools (stretch, see below)
src/frontend/           templates and static CSS, JS, vendored Bootstrap
data/                   tasks, agents, seed leaderboard, Arena reference snapshot
scripts/                frontend rule checker, demo smoke test
tests/                  pytest suite
docs/                   plan, API reference, task guide, screenshots
```

## Stretch: real agents

The interfaces for real agents are in `src/agents/` (agent loop, judge, runner, tools), and the tasks that fill them are in the stretch section of [docs/plan/PLAN.md](docs/plan/PLAN.md). They would use free model providers (Groq, Gemini, OpenRouter free models) or a mock model, with keys only in `.env`.

## Documents

- [docs/api.md](docs/api.md): API reference and backend notes
- [docs/tasks.md](docs/tasks.md): how tasks are written and checked
- [docs/plan/PLAN.md](docs/plan/PLAN.md): the team plan, tasks and milestones
- [docs/demo-checklist.md](docs/demo-checklist.md): the integration checklist and run log

## Contributing

The team follows GitHub Flow: every change on a short-lived branch from `main`, merged through a reviewed Pull Request. The full rules, including step-by-step git commands, are in [AGENTS.md](AGENTS.md). AI assistants read that file automatically.

## Team

| Name | Role |
|---|---|
| Alparslan Kılınç | Lead: repo setup, CI, contracts, agent engine (stretch), releases |
| Doruk Bayram Kılıç | Backend (`src/api/`): store, routes, stream, scoring, API docs |
| Yiğit Burak Çetin | Frontend (`src/frontend/`) and content: pages, task catalog, README, demo script |
