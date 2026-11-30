# AgentArena Static UI Prototype

Clickable, static HTML/CSS/JS prototype for **AgentArena** (SENG 461 Web Programming). Every page opens straight from disk (`file://`) with no build step and no server. The only libraries are Bootstrap 5.3 and Bootstrap Icons from jsDelivr; there are no web fonts (system font stack), no npm packages and no other CDN.

## Pages

- **`index.html`** - Landing page: hero pitch with one main action, a looping mini replay of a battle (pause button, static final frame under reduced motion), a 3-step "How a battle runs" section, latest battles and top agents. Counts in the hero are read from the fixtures.
- **`arena.html`** - New battle setup: category filter, selectable task cards (`?task=<id>` preselects), agent picker (disabled agents show their reason as text, not only as a tooltip), a summary card on desktop and a fixed bottom action bar below 992px so **Start battle** stays in the thumb zone.
- **`battle.html`** - The showpiece: header with live clock, race bar, one lane per agent with live timers, tokens and cost, step cards (thinking, tool call, tool result, final answer, error), judge scores per lane, crown on the judge's pick, verdict cards, blind vote and name reveal. Below 992px the lanes become one-at-a-time with a switcher.
- **`leaderboard.html`** - Category filter, an SVG Elo chart drawn in real pixels (labels move above the bars on narrow screens) and a sortable table (`aria-sort`); rank and agent stay pinned while the table scrolls sideways on phones.
- **`tasks.html`** - The 12 tasks grouped by category, each linking to `arena.html?task=<id>`.
- **`login.html`, `register.html`** - Two-column on desktop (why an account), card only on phones, HTML5 validation with `.was-validated`.

## Dev-only URL parameters

These only exist so the pages can be inspected and screenshotted; the real app will not have them.

| URL | What it does |
|---|---|
| `battle.html?state=start` | Freeze the replay at the very start (all lanes waiting) |
| `battle.html?state=mid` | Freeze mid-race (events up to 2.5 s of agent time) |
| `battle.html?state=judged` | Jump to the judge verdict, before the vote |
| `battle.html?state=voted` | Jump to the verdict, vote for the judge's pick and reveal the names |
| `battle.html?worst=1` | Worst-case data: 4 lanes, a 105-character task title, a 990-character prompt, a 4,000-character tool output, a missing model text, an agent error and an empty answer. Combine with `&state=judged` |
| `arena.html?worst=1` | Long task titles, a Turkish title with an emoji, an unbroken file name, long agent names and a long "disabled" reason |

The worst-case data lives in `js/fixtures.js` under `FIXTURES.worst`. Values are long but realistic.

## How the fake live stream works

All fixture data is on `window.FIXTURES` in `js/fixtures.js`, so no `fetch()` is needed over `file://`. Leaderboard rows are built from compact tuples (Elo, battles, W-L-T, score, time, cost, vote win rate) so the numbers stay consistent.

`js/battle.js` replays `FIXTURES.sampleStream` using the `duration_ms` of each event, slowed down by a factor of 2.2 (a 5.3 s battle takes about 12 s) so the cards stay readable; `2x speed` halves that. Lane timers tick live between events. Event types match the planned SSE contract in `docs/plan/PLAN.md` section 9.3: `battle_started`, `agent_started`, `model_call`, `tool_call`, `tool_result`, `agent_finished`, `agent_error`, `judging_started`, `judge_result`, `battle_finished`.

All model text, tool arguments, tool output and judge reasons are inserted with `textContent` (never `innerHTML`).

## Design rules used

- Lane colours: A `#2F6BFF`, B `#F26B1D`, C `#0E9F8E`, D `#D1346B` (`--lane-a..d` in `css/main.css`). No violet anywhere. Interactive blue is the darker `--accent` so white text passes AA.
- One radius scale (6 / 12 / pill), one card style (`.aa-card`), spacing from `--sp-*` tokens.
- Hover effects only inside `@media (hover: hover) and (pointer: fine)`; buttons and cards scale to 0.97 on `:active`; transitions name their properties; bars are revealed with `clip-path`, not width.
- `prefers-reduced-motion` turns off slide-ins, flips, pulses, bar growth and the hero loop.
- Tap targets are at least 44px below 768px and on touch devices.

## Screenshots

In `screenshots/`, named `<page>-<state>-<width>.jpg` (1440 = desktop, 390 = phone):

- `screenshots/arena-default-1440.jpg`
- `screenshots/arena-default-390.jpg`
- `screenshots/battle-judged-1440.jpg`
- `screenshots/battle-judged-390.jpg`
- `screenshots/battle-mid-1440.jpg`
- `screenshots/battle-mid-390.jpg`
- `screenshots/battle-start-1440.jpg`
- `screenshots/battle-start-390.jpg`
- `screenshots/battle-voted-1440.jpg`
- `screenshots/battle-voted-390.jpg`
- `screenshots/battle-worst-1440.jpg`
- `screenshots/battle-worst-390.jpg`
- `screenshots/index-home-1440.jpg`
- `screenshots/index-home-390.jpg`
- `screenshots/leaderboard-all-1440.jpg`
- `screenshots/leaderboard-all-390.jpg`
- `screenshots/leaderboard-arena-1440.jpg`
- `screenshots/leaderboard-arena-390.jpg`
- `screenshots/login-form-1440.jpg`
- `screenshots/login-form-390.jpg`
- `screenshots/register-form-1440.jpg`
- `screenshots/register-form-390.jpg`
- `screenshots/tasks-all-1440.jpg`
- `screenshots/tasks-all-390.jpg`
- `screenshots/tasks-arenahard-1440.jpg`

## Arena data

Open data from LMArena (lmarena.ai), CC BY 4.0, plus six prompts from Arena-Hard-Auto v0.1 (Apache-2.0). Source files, licences, snapshot dates and row counts: [`data/arena/SOURCE.md`](../../data/arena/SOURCE.md). The block at the end of `js/fixtures.js` (between the `BEGIN`/`END arena-reference` markers) is generated by `scripts/fetch_arena_data.py`; do not edit it by hand.

- **`leaderboard.html`** has two views (tabs): *AgentArena* (our own ranking) and *Arena reference* (the public Arena leaderboard snapshot of 22 Nov 2026, WebDev of 23 Nov). The reference view switches between Agent (69 models: score with 95% CI whisker drawn in plain SVG, observations, cost and output tokens per task p50), Text (top 50) and WebDev (top 30), and carries the attribution line with a link to the dataset. `#arena`, `#arena-text` and `#arena-webdev` open a board directly (dev only).
- **Arena chip** - in our own table, the contestants that run the same model family as an Arena text model show a small "Arena: 1,417" chip (Gemini Flash = Gemini 2.5 Flash, Llama 3.3 70B, Qwen Coder = Qwen2.5-Coder-32B-Instruct, Llama local = Llama 3.1 8B). Our own numbers are unchanged; the mocks have no chip.
- **`tasks.html` / `arena.html`** - a new category "Arena Hard" with six prompts (check type judge only), each card with a "from Arena-Hard (Apache-2.0)" source line.
- **`index.html`** - the footer carries one attribution sentence.

## Porting to Flask / Jinja templates

- **Shared layout** - the identical `<nav>`, `<footer>`, `#toastContainer` and head tags go into `src/frontend/templates/base.html`; `css/main.css` and `js/main.js` become the shared static files.
- **Landing and task catalog** - Jinja templates backed by `/api/battles` and `/api/tasks`; `js/home.js` keeps only the mini replay.
- **Arena** - post `task_id` and `agent_ids` to `POST /api/battles`; agent availability comes from the API.
- **Live battle** - replace the timed replay in `js/battle.js` with `EventSource('/api/battles/<id>/stream')` and send votes to `POST /api/battles/<id>/vote`. Remove the `?state=` and `?worst=` handling.
- **Leaderboard** - fetch `GET /api/leaderboard?category=...`.
- **Auth** - post the forms to the Flask `/login` and `/register` routes.
