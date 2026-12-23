# API reference and backend notes

Every route the demo app serves under `/api`, with `curl` commands you can run against
`python run.py`, and a short page on how the backend works. `tests/test_api_docs.py` fails
when a route is added to the app without a row here.

The examples were captured on 2026-12-13 against `BATTLES_FILE= python run.py`, so saving
is off. The examples below show the earlier empty start (no battles, no votes); the app now
seeds the history from `data/demo_battles.json` on every normal start, with saving on or off
(see "Saving and reset"), so its counts and the first new battle id are higher. Long responses are cut with `...`. Ids, costs and times differ from run to run on purpose.

## Before you start

```bash
python run.py                      # http://127.0.0.1:5000
B=http://127.0.0.1:5000
J="-c jar -b jar"                  # keep the session cookie: you are one visitor
```

Without `-c jar -b jar` every request is a new visitor, so your vote and your rate limit do
not carry over between commands.

## Routes

| Route | What it does |
|---|---|
| `GET /api/health` | Liveness check |
| `GET /api/tasks` | Task catalog, optional `?category=` |
| `GET /api/tasks/<int:task_id>` | One task, never its expected answer |
| `POST /api/tasks` | Submit a judge-only task |
| `GET /api/agents` | Contestant agents |
| `GET /api/agents/<int:agent_id>` | Agent card: profile, ratings, record per opponent, recent battles |
| `GET /api/leaderboard` | Leaderboard rows, optional `?category=` and `?rank_by=` |
| `GET /api/leaderboard.csv` | The same rows as a CSV download, same parameters |
| `GET /api/votes.csv` | Human votes as a CSV download, only battles whose names this visitor may see, optional `?category=` |
| `GET /api/leaderboard/matrix` | Pairwise vote record between agents, optional `?category=` |
| `GET /api/leaderboard/history` | Elo points per agent over time, optional `?category=` |
| `GET /api/stats` | Numbers behind the home page facts |
| `GET /api/arena-reference` | Public Arena reference data from `data/arena/` |
| `GET /api/battles` | Latest battles for the home page, blind per visitor |
| `GET /api/battles/history` | Battle history with filters and paging, blind per visitor |
| `POST /api/battles` | Start a battle |
| `GET /api/battles/<int:battle_id>` | Battle state, blind per visitor |
| `GET /api/battles/<int:battle_id>/stream` | The battle as Server-Sent Events |
| `POST /api/battles/<int:battle_id>/votes` | Vote once per visitor |
| `POST /api/battles/<int:battle_id>/vote` | Same as `/votes` |
| `GET /api/auth/me` | The signed-in user (or `null`) and this session's CSRF token |
| `POST /api/auth/register` | Create an account and sign in |
| `POST /api/auth/login` | Sign in |
| `POST /api/auth/logout` | Sign out |

## Conditional requests (S-13)

The JSON that every visitor gets the same carries a weak `ETag` and `Cache-Control: no-cache`:
`GET /api/tasks`, `GET /api/tasks/<int:task_id>`, `GET /api/agents`, `GET /api/leaderboard`,
`GET /api/leaderboard/matrix`, `GET /api/arena-reference` and `GET /api/stats`. Send the tag
back in `If-None-Match` and, while nothing changed, the answer is `304 Not Modified` with no
body. Browsers do this by themselves on every `fetch`, so the home ticker, the leaderboard and
Arena TV stop downloading the same board again; a vote changes the JSON and so the tag, and the
next request gets the new body at once.

```bash
curl -s -D - -o /dev/null $B/api/leaderboard | grep -i etag
# ETag: W/"3f1c..."
curl -s -o /dev/null -w "%{http_code}\n" -H 'If-None-Match: W/"3f1c..."' $B/api/leaderboard
# 304
```

The tag is a hash of the plain JSON, taken before gzip, so the gzipped and the plain answer
share it (that is why it is weak). Routes whose answer depends on the visitor (battles,
history, the agent card, the Elo history, the CSV exports) carry no tag: they hold this
visitor's own votes or hidden names.

## Errors

Every error under `/api/` has one shape and the matching status code:

```json
{"error": {"code": "not_found", "message": "Battle 999 does not exist"}}
```

| Status | `code` | When |
|---|---|---|
| 400 | `bad_request` | Body is not a JSON object, a field is missing or has the wrong type, an unknown category, a non-numeric `speed` or `Last-Event-ID` |
| 400 | `csrf_failed` | An `/api/auth/` POST without this session's token in `X-CSRFToken` |
| 401 | `unauthorized` | Wrong username or password (the same message for an unknown username) |
| 404 | `not_found` | Unknown task, agent, battle or API route |
| 405 | `method_not_allowed` | Wrong method; the `Allow` header lists the right ones |
| 409 | `conflict` | A second vote by the same visitor, a vote before the judge's verdict or on a failed battle, a username that is taken, or a full catalog of visitor tasks |
| 413 | `too_large` | Body above `MAX_CONTENT_LENGTH` (16 KiB) |
| 429 | `rate_limited` | More than `BATTLES_PER_SESSION_PER_HOUR` (100) battles or `TASKS_PER_SESSION_PER_HOUR` (5) submitted tasks by one visitor in an hour; `Retry-After` gives the seconds to wait |
| 500 | `server_error` | A bug; the traceback goes to the server log, never into the response |

```bash
curl -s $B/api/battles/999
# {"error":{"code":"not_found","message":"Battle 999 does not exist"}}

curl -s -X POST $B/api/battles -H 'Content-Type: application/json' \
  -d '{"task_id":1,"agent_ids":[1]}'
# {"error":{"code":"bad_request","message":"Pick 2 to 4 agents"}}

curl -si -X DELETE $B/api/battles/1
# HTTP/1.1 405 METHOD NOT ALLOWED
# Allow: GET, OPTIONS, HEAD
# {"error":{"code":"method_not_allowed","message":"That method is not allowed on this route"}}
```

Page routes (`/`, `/arena`, `/battle/<id>`, `/battle/<id>/replay`, `/leaderboard`, `/history`, `/agents/<id>`, `/tasks`, `/tasks/new`, `/about`, `/login`,
`/register`) keep HTML errors and the styled `404.html`.

## Catalog

```bash
curl -s $B/api/health
# {"status":"ok"}

curl -s "$B/api/tasks?category=math"
# {"tasks":[{"category":"math","check_type":"numeric","difficulty":"medium","id":1,
#   "prompt":"A $24,000 loan has ...","slug":"math-compound-loan",
#   "title":"Compound Interest & Early Payoff"}, ...]}

curl -s $B/api/tasks/1
# {"task":{"category":"math", ..., "id":1, ...}}

curl -s $B/api/agents
# {"agents":[{"color":"#2F6BFF","disabled_reason":null,"display_name":"Gemini Flash",
#   "enabled":true,"id":1,"model":"gemini-2.5-flash","provider":"gemini",
#   "slug":"gemini-flash","tools":["python_exec","calculator","file_read"]}, ...]}
```

`category` is one of `math`, `code`, `file_qa`, `reasoning`, `arena_hard`; anything else is
`400`. One agent has `enabled: false` and a `disabled_reason`; starting a battle with it is
`400`.

### Visitor tasks

Anyone can add a task (S-03); it joins the catalog for everyone:

```bash
curl -s $J -X POST $B/api/tasks -H 'Content-Type: application/json' \
  -d '{"title":"Plan a 3-day Ankara trip","prompt":"Plan three days in Ankara for a student on a small budget, with one museum a day.","category":"reasoning","difficulty":"easy"}'
# {"task":{"category":"reasoning","check_type":"judge_only","difficulty":"easy","id":1001,
#   "prompt":"Plan three days in Ankara ...","slug":"visitor-1001",
#   "source":{"label":"Submitted by a visitor"},"submitted":true,
#   "title":"Plan a 3-day Ankara trip"}}

curl -s $J -X POST $B/api/tasks -H 'Content-Type: application/json' \
  -d '{"title":"Files","prompt":"Read the attached CSV and sum column B please.","category":"file_qa"}'
# {"error":{"code":"bad_request","message":"category must be one of math, code, reasoning, arena_hard"}}

curl -s $J -X POST $B/api/battles -H 'Content-Type: application/json' \
  -d '{"task_id":1001,"agent_ids":[1,2]}'
# {"battle_id":13}
```

- `title` is 4 to 80 characters and `prompt` 20 to 1500, both trimmed; `category` is `math`,
  `code`, `reasoning` or `arena_hard` (no `file_qa`: a visitor's task has no files);
  `difficulty` is `easy`, `medium` (the default) or `hard`.
- The task is always `check_type: "judge_only"`: there is no reference answer, so with
  `ENGINE=real` the judge alone scores each answer and `check_passed` is `null`. The scripted
  demo has no answers for such a task: its battle is `finished` at once with
  `battle.unscripted: true`, no answers, scores or winner, and a stream of `battle_started` and
  `battle_finished` only. A vote on it is `409`, and it is left out of the leaderboard, the
  history and the agent cards. The home page's Quick battle draws only from the curated
  catalog; a visitor's task runs from the arena or "Run this task".
- Ids start at 1001, so they never meet the catalog's. Tasks are saved in the battles file
  (a `tasks` list), so they and their battles survive a restart.
- At most `TASKS_PER_SESSION_PER_HOUR` (5) per visitor in an hour (`429` with `Retry-After`),
  and 200 in all (`409`).

## Leaderboard, stats and Arena reference

```bash
curl -s "$B/api/leaderboard?category=all"
# {"rows":[{"agent_id":1,"avg_cost_usd":0.0007,"avg_duration_ms":3100,"avg_score":91.4,
#   "battles":48,"color":"#2F6BFF","display_name":"Gemini Flash","elo":1642,"losses":9,
#   "provider":"gemini","slug":"gemini-flash","ties":5,"vote_win_rate":69.0,
#   "win_rate":70.8,"wins":34}, ...]}

curl -s $B/api/stats
# {"stats":{"agents":7,"battles":0,"categories":5,"enabled_agents":6,"tasks":22,
#   "tools":3,"votes":0}}

curl -s $B/api/arena-reference
# {"agent":[{"cost":9.148133,"hi":0.304437,"lo":0.244437,"model":"...","obs":2888793,
#   "org":"...","rank":1,"score":0.274437,"tokens":127542}, ...], ...}
```

The leaderboard `category` is `all` or one of the task categories except `arena_hard`.
Rows come sorted by Elo.

**Intervals and rank spread (T-412).** Every row also carries:

| Field | Type | Meaning |
|---|---|---|
| `elo_ci_low` | int | Low end of the 95% interval of `elo` |
| `elo_ci_high` | int | High end of the 95% interval of `elo` |
| `rank_low` | int | Best rank the agent can hold given the intervals (1 = top) |
| `rank_high` | int | Worst rank it can hold; show `rank_low`-`rank_high`, e.g. "1-4" |

```bash
curl -s "$B/api/leaderboard?category=all"
# {"rows":[{"agent_id":1,...,"elo":1642,"elo_ci_high":1700,"elo_ci_low":1585,
#   "rank_high":4,"rank_low":1,...}, ...]}
```

`elo_ci_low <= elo <= elo_ci_high` and `rank_low <= rank_high` always hold. The interval is a
bootstrap: 200 resamples (fixed seed, so a reload gives the same numbers) of the board's games,
replayed in their played order with the demo's K = 16, and the 2.5th and 97.5th percentiles,
moved onto the rating the row shows. The seed leaderboard has no match history, so each seeded
win, loss and tie counts as one game against a stand-in opponent; each vote adds its real
pairs. Best rank = 1 + the agents whose `elo_ci_low` is above this row's `elo_ci_high`; worst
rank = the number of rows minus the agents whose `elo_ci_high` is below this row's
`elo_ci_low`. The intervals are cached per board and recomputed after a vote.

**Efficiency rankings and judge agreement (T-414).** `?rank_by=` picks the order:
`elo` (default), `quality_per_dollar`, `steps_per_solve` or `bt` (Bradley-Terry, S-02);
anything else is `400`. The
response echoes it: `{"rank_by": "elo", "rows": [...]}`. Every row also carries:

| Field | Type | Meaning |
|---|---|---|
| `quality_per_dollar` | float or null | `avg_score / avg_cost_usd`; `null` for a free agent |
| `steps_per_solve` | float or null | Average steps of this agent's correct runs in the board's battles that have a vote or public names; `null` without one |
| `judge_agreement` | float or null | Percent of human votes on this agent's battles that picked the judge's winner (a tie vote agrees with a tied verdict); `null` without votes |
| `judge_agreement_votes` | int | How many votes that percentage rests on; the pages show it only from `judge_agreement_min_votes` votes (5, `MIN_AGREEMENT_VOTES`) |
| `judge_agreement_min_votes` | int | The vote minimum the pages apply to `judge_agreement` |

- `rank_by=quality_per_dollar`: free agents first, ordered by `avg_score` alone, then the rest
  by `quality_per_dollar`, highest first.
- `rank_by=steps_per_solve`: fewest steps first, agents without a solve last.
- Ties in every order fall back to Elo. A category board counts only battles of that category.

```bash
curl -s "$B/api/leaderboard?rank_by=quality_per_dollar"   # after a few voted battles
# {"rank_by":"quality_per_dollar","rows":[{"slug":"llama-local","avg_cost_usd":0,
#   "quality_per_dollar":null,"steps_per_solve":null,"judge_agreement":null,...},
#  {"slug":"mock-solver","avg_score":82,"avg_cost_usd":0.0001,"quality_per_dollar":820000.0,
#   "steps_per_solve":2.5,"judge_agreement":100.0,...}, ...]}
```

**Win matrix (T-414).** `GET /api/leaderboard/matrix?category=all` (same categories as the
leaderboard, `400` otherwise) returns the human-vote record of every agent against every
other, the same pairs the vote Elo uses (`vote_pairs`). The seed leaderboard has no pairwise
history, so a fresh start has only the warm-start votes.

```bash
curl -s "$B/api/leaderboard/matrix"
# {"category":"all",
#  "agents":[{"agent_id":1,"slug":"gemini-flash","display_name":"Gemini Flash","color":"#2F6BFF"}, ...],
#  "cells":[[null,{"wins":1,"losses":0,"ties":0,"games":1,"win_rate":100.0}, ...], ...]}
```

`agents` is in leaderboard (Elo) order and `cells[i][j]` is the record of `agents[i]` against
`agents[j]`: `cells[i][j].wins == cells[j][i].losses`. `win_rate` is a percent with a tie
counting half, `null` when the pair never met. The diagonal is `null`. `battles` and `votes` in `/api/stats` count what visitors created,
saved battles included.

**Elo history (S-09).** `GET /api/leaderboard/history?category=all` (same categories as the
leaderboard, `400` otherwise) returns every agent's Elo points, oldest first, agents in
leaderboard order. The leaderboard's sparklines, its "Elo over time" chart and the agent card's
chart read it.

```bash
curl -s "$B/api/leaderboard/history"
# {"category":"all","seed_rounds":40,
#  "agents":[{"agent_id":1,"slug":"gemini-flash","display_name":"Gemini Flash","color":"#2F6BFF",
#    "elo":1651,"points":[{"seq":0,"battle_id":null,"at":null,"elo":1517,"seed":true}, ...,
#      {"seq":41,"battle_id":null,"at":1765991200.0,"elo":1649,"seed":false}, ...]}, ...]}
```

- `seq` is the x position. The seeded record fills `0` to `seed_rounds`; after that every vote
  on the board is one step, the same step for every agent in that battle.
- Seed points (`seed: true`) are derived, not recorded: the seed rows have no match history, so
  each agent starts at the board's mean seeded Elo, plays its seeded wins, losses and ties in a
  fixed interleaved order against a field at that mean (K = 16), and the walk is tilted linearly
  so it ends exactly on the seeded Elo (`scoring.seed_history`). Nothing is random, so every
  start draws the same curves.
- The last point of an agent equals its leaderboard `elo`. At most 200 points are kept per agent
  and board; the seeded points drop out first.
- `battle_id` is set only on the points this visitor's own votes made, so the history never says
  which agents played a blind battle the visitor has not voted on, and another visitor's vote on
  the same battle is not mistaken for theirs. `at` is the vote's Unix time.
- The history is rebuilt on start by replaying the saved votes in order, so `battles.json` keeps
  its format.

**Bradley-Terry rating (S-02).** Every leaderboard row also carries `bt_rating` (int), and
`?rank_by=bt` sorts by it, highest first.

```bash
curl -s "$B/api/leaderboard?rank_by=bt"
# {"rank_by":"bt","rows":[{"slug":"gemini-flash","elo":1642,"bt_rating":1694,...},
#  {"slug":"qwen-coder","elo":1618,"bt_rating":1655,...}, ...]}
```

Elo replays the games one at a time, so the order they were played in changes the result.
Bradley-Terry (the model LMArena's `arena-rank` moved to) fits one strength per agent to all
games at once, by maximum likelihood with Hunter's MM iteration, so the order does not matter.
It uses the same games as the intervals (seed games plus vote pairs), a tie counts half a win,
and one virtual draw per agent against a fixed anchor keeps an unbeaten agent finite. The fit is
`400 * log10(strength)`, moved so the board's mean `bt_rating` equals its mean `elo`: the two
columns read side by side. Cached per board until the next vote.

## Open data: CSV exports (S-12)

Two downloads for a spreadsheet, the arena's take on LMArena's public data. Both are UTF-8 with a
byte order mark (Excel reads "Çiğdem" right), RFC 4180 quoting, CRLF line ends,
`Content-Disposition: attachment` with the date in the file name, and `Cache-Control: no-store`.
A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`,
so a task title can never run as a formula (CSV injection); numbers are left alone.

```bash
curl -s -OJ "$B/api/leaderboard.csv?category=all&rank_by=elo"
# saves agentarena-leaderboard-all-elo-2026-12-21.csv:
# position,agent,provider,elo,elo_ci_low,elo_ci_high,rank_low,rank_high,bradley_terry,battles,...
# 1,Qwen Coder,openrouter,1654,1584,1718,1,3,1690,49,...

curl -s -c jar -b jar -D - "$B/api/votes.csv" -o votes.csv | grep -i x-votes-hidden
# X-Votes-Hidden: 8
head -2 votes.csv
# battle_id,voted_at_utc,category,task_id,task_title,lane_a,lane_b,lane_c,lane_d,human_pick,
#   judge_pick,human_agrees_with_judge,your_vote
# 7,2026-12-21T06:13:36Z,file_qa,21,Product With the Most Urgent Tickets,Mock Solver,
#   Llama 3.3 70B,Gemini Flash,,Gemini Flash,Gemini Flash,yes,no
```

`GET /api/leaderboard.csv` takes the same `category` and `rank_by` as `GET /api/leaderboard`,
gives the same `400`s and lists the rows in the same order, with a `position` column first.
Columns: agent, provider, Elo with its interval and rank range, Bradley-Terry, battles, wins,
losses, ties, win rate, vote win rate, average score, time (ms) and cost (USD), quality per
dollar, steps per solve, judge agreement and the votes behind it. An empty cell is `null` in
the JSON.

`GET /api/votes.csv` has one line per human vote, oldest first, and never a visitor id.
`?category=` is `all` (default) or a task category, `arena_hard` included. A tie reads `tie` in
`human_pick` or `judge_pick`; unused lanes are empty; `your_vote` marks the caller's own votes.

**Blind stays blind.** Any battle can still be voted on blind by a visitor who has not voted on
it, so the file lists a battle's votes only when this visitor may already see its names: they
voted on it, or its result is public (the showcase battles of the warm start). The other votes
are left out and counted in the `X-Votes-Hidden` header. A new visitor therefore gets only the
showcase votes, and the file grows with every battle they vote on.

## Battles

Start one, read its state, stream it, vote:

```bash
curl -s $J -X POST $B/api/battles -H 'Content-Type: application/json' \
  -d '{"task_id":1,"agent_ids":[1,2]}'
# {"battle_id":1}

curl -s $J $B/api/battles/1
# {"battle":{"created_by":null,"id":1,"max_steps":8,"status":"pending","task":{"category":"math",...},
#   "mode":"blind","voted":false,"winner_label":null},"last_event_id":15,
#  "participants":[{"cost_usd":0.000943,"display_name":null,"duration_ms":1863,
#   "final_answer":null,"id":11,"label":"A","model":null,"provider":null,"score":null,
#   "steps":3}, ...]}

curl -sN $J "$B/api/battles/1/stream?speed=1000"
# id: 0
# event: battle_started
# data: {"participant_label": null, "duration_ms": 0, "task_title": "...", "labels": ["A", "B"], "time_scale": 0.0022}
# ...
# id: 14
# event: judge_result
# data: {..., "verdicts": [{"label": "A", "check_passed": true, "judge_score": 9, ...,
#        "final_score": 100.0}, ...], "winner_label": "A"}
#
# id: 15
# event: battle_finished
# data: {"participant_label": null, "duration_ms": 4344, "status": "finished", "winner_label": "A"}

curl -s $J -X POST $B/api/battles/1/votes -H 'Content-Type: application/json' \
  -d '{"participant_id":11}'
# {"reveal":[{"display_name":"Llama 3.3 70B","label":"A","model":"llama-3.3-70b-versatile",
#   "provider":"groq","elo_before":1584,"elo_after":1592,"elo_change":8},
#  {"display_name":"Gemini Flash","label":"B", ...}]}

curl -s $J -X POST $B/api/battles/1/votes -H 'Content-Type: application/json' \
  -d '{"participant_id":11}'
# {"error":{"code":"conflict","message":"You already voted on this battle"}}

curl -s $J $B/api/battles
# {"battles":[{"agents":["Llama 3.3 70B","Gemini Flash"],"category":"math","hidden":false,
#   "id":"b-1","task_id":1,"task_title":"Compound Interest & Early Payoff",
#   "time_ago":"just now","winner":"Llama 3.3 70B","your_pick":"Llama 3.3 70B"}, ...]}
```

- `POST /api/battles` takes `task_id` and 2 to 4 distinct enabled `agent_ids`. Ids are
  integers; strings, floats and booleans are `400`.
- `POST /api/battles` also takes an optional `"mode"`: `"blind"` (default) or `"side"`
  (side by side, T-411). Anything else is `400`. `GET /api/battles/<int:battle_id>` returns it
  as `battle.mode`. A side-by-side battle shows `display_name`, `model` and `provider` from the
  start, and its vote is `409 {"error":{"code":"conflict","message":"Side-by-side battles take
  no votes"}}`, so it never counts on the leaderboard. The mode is saved with the battle.
- `GET /api/battles/<int:battle_id>` is blind: `display_name`, `model` and `provider` stay
  `null` until this visitor voted. `final_answer`, `score` and `status` (`done`, `limit` or
  `error`) stay `null` until the judge's verdict was streamed (#121, T-307). `last_event_id` is the index of the newest event.
  `created_by` is the username that started the battle while signed in, else `null`.
  `battle.my_vote` is this visitor's `{"participant_id", "label"}` (both `null` for a tie), or
  `null` without a vote; `battle.live` is true for a real-engine battle, which cannot be paced.
  `battle.race` is `{"elapsed_ms", "speed"}` while a scripted race is under way, else `null`.
- The stream replays the battle's event list. `?speed=` divides the wait between events
  (`0.25` at the slowest); the server's `STREAM_TIME_SCALE` sets the base pace.
  `Last-Event-ID: 13` resumes from event 14. An id past the end returns an empty stream and an
  odd negative id replays from the start, so a reconnecting browser never gets an error.
  `?resume=1` joins a race under way at its own speed: events that already happened are sent at
  once, the rest on time, and `battle_started` carries `elapsed_ms`, where the race is now.
  A resume that arrives after the verdict sends every event at once. Without it the race starts
  again from zero.
- The vote body is `{"participant_id": <id>}` or `{"participant_id": null}` for a tie. Voting
  before the `judge_result` event was sent is `409`.
- `GET /api/battles` lists each battle once, newest vote first. Until this visitor voted on a
  battle, its `agents`, `winner` and `your_pick` are `null` and `hidden` is `true`. `winner` is
  the judge's pick (the agent named by `winner_label`) and `your_pick` is this visitor's own
  vote; either is `"Tie"` when nobody was picked. A showcase battle's result is public, so it is
  never hidden.
- After 100 battles in an hour one visitor gets
  `429 {"error":{"code":"rate_limited","message":"At most 100 battles per hour, try again in 3584 s"}}`
  with `Retry-After: 3584`.


## History and agent card (T-416)

`GET /api/battles/history` pages through every battle, newest first. PLAN.md writes it as
`GET /api/battles?status=...`; that route already serves the home page list, so the history
lives at its own path.

| Query | Default | Values |
|---|---|---|
| `status` | `finished` | `finished`, `pending`, `all` |
| `category` | every category | `math`, `code`, `file_qa`, `reasoning`, `arena_hard` |
| `limit` | `20` | 1 to 100 |
| `offset` | `0` | 0 or more |

Anything else is `400 bad_request`.

```bash
curl -s $J "$B/api/battles/history?category=math&limit=2"
# {"battles":[{"id":2,"created_at":"2026-12-13T10:15:02Z","mode":"blind",
#    "my_vote":{"label":"B","participant_id":22},"status":"finished","voted":true,
#    "task":{"category":"math","difficulty":"medium","id":1,"title":"..."},
#    "winner_label":"B",
#    "participants":[{"agent_id":2,"color":"#...","display_name":"Llama 3.3 70B",
#      "final_score":42.0,"id":21,"label":"A","model":"...","provider":"groq"}, ...]},
#   ...],
#  "category":"math","limit":2,"offset":0,"status":"finished","total":5}
```

- A real-engine battle that ended `failed` has no verdict: it is in no history list and on no
  agent card, it does not count on the leaderboard, and its vote is `409`.
- `total` counts every battle that matches the filters, so pages are `offset` steps of
  `limit` until `offset >= total`.
- `voted` and `my_vote` are this visitor's: `my_vote` is `null` before a vote and
  `{"participant_id": null, "label": null}` for a tie vote.
- Blind like the battle page: `agent_id`, `display_name`, `model`, `provider` and `color` are
  `null` until this visitor voted, except in a side-by-side battle. `final_score` and
  `winner_label` are `null` until the judge's verdict.
- `created_at` is UTC, ISO 8601. Battles saved before T-416 use their first vote's time.

`GET /api/agents/<int:agent_id>` is the agent card; an unknown id is `404 not_found`.

```bash
curl -s $J $B/api/agents/1
# {"agent":{"id":1,"slug":"gemini-flash","display_name":"Gemini Flash","provider":"gemini",
#    "model":"...","enabled":true,"disabled_reason":null,"color":"#2F6BFF",
#    "tools":["python_exec","calculator","file_read"]},
#  "overall":{ ...the agent's GET /api/leaderboard row: elo, elo_ci_low, elo_ci_high,
#    rank_low, rank_high, battles, wins, losses, ties, win_rate, avg_score,
#    avg_duration_ms, avg_cost_usd, vote_win_rate, quality_per_dollar, steps_per_solve,
#    judge_agreement ...},
#  "categories":[{"category":"math","elo":1668,"elo_ci_low":1627,"elo_ci_high":1704,
#    "battles":14,"win_rate":78.6}, ...code, file_qa, reasoning],
#  "opponents":[{"agent_id":5,"slug":"mock-guesser","display_name":"Mock Guesser",
#    "color":"#...","wins":3,"losses":0,"ties":0,"games":3,"win_rate":100.0}],
#  "recent_battles":[ ...up to 5 items shaped like the history items... ]}
```

- `opponents` is this agent's row of `GET /api/leaderboard/matrix` (human-vote pairs), only
  the opponents it met, in leaderboard order.
- `recent_battles` holds the newest finished battles with this agent that this visitor may
  see named: ones they voted on, and side-by-side ones. A battle they have not voted on is
  left out, because listing it would tell who played.

## Accounts

Accounts are optional (S-06): anonymous visitors start battles and vote as before. A battle
started while signed in carries the username in `battle.created_by` (`null` otherwise).
Signing in or out keeps the visitor id, so earlier votes stay yours.

```bash
T=$(curl -s $J $B/api/auth/me | python -c "import json,sys; print(json.load(sys.stdin)['csrf_token'])")
curl -s $J $B/api/auth/me
# {"csrf_token":"IjQ1...","user":null}

curl -s $J -X POST $B/api/auth/register -H 'Content-Type: application/json' -H "X-CSRFToken: $T" \
  -d '{"username":"ada_l","password":"correct horse battery"}'
# {"user":{"username":"ada_l"}}

curl -s $J -X POST $B/api/auth/logout -H "X-CSRFToken: $T"
# {"user":null}

curl -s $J -X POST $B/api/auth/login -H 'Content-Type: application/json' -H "X-CSRFToken: $T" \
  -d '{"username":"ada_l","password":"wrong password"}'
# {"error":{"code":"unauthorized","message":"Wrong username or password"}}

curl -s $J -X POST $B/api/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"ada_l","password":"correct horse battery"}'
# {"error":{"code":"csrf_failed","message":"Missing or invalid CSRF token, reload the page"}}
```

- Usernames are 3 to 30 lowercase letters, digits or underscores (the input is trimmed and
  lowercased); passwords are 8 to 128 characters. A taken username is `409`.
- Passwords are hashed with `werkzeug.security.generate_password_hash` (scrypt, random salt)
  and saved with the username and a timestamp to `instance/users.json` (`USERS_FILE`,
  gitignored, written atomically like the battles file). The plain password is never stored.
- An unknown username and a wrong password get the same `401`, and both run one hash check,
  so neither the message nor the timing tells whether an account exists.
- Every `/api/auth/` POST needs the token from `GET /api/auth/me` in `X-CSRFToken`
  (Flask-WTF `CSRFProtect`). The battle routes are exempt: they read only JSON bodies, which a
  cross-site form cannot send, and the session cookie is `SameSite=Lax`.

## How the backend works

The demo backend is a small Flask app with no database and no model calls. Everything a
visitor sees comes from one object, `DemoStore` (`src/api/demo_store.py`), created once in
`create_app` and kept in `app.config["STORE"]`.

**The store and its lock.** `DemoStore` loads the tasks, agents, seed leaderboard and Arena
reference from `data/*.json` at startup and holds battles and votes in memory. Flask runs each
request in its own thread, and every open stream keeps a thread busy, so every store method
takes one `threading.RLock`. A request never sees a battle half-built or a vote half-counted.

**Deterministic battles.** `build_battle` (`src/api/demo_battles.py`) writes the whole battle
up front: every agent's steps, tool calls, answers, errors or step-limit endings, the judge's
verdicts and the winner. Its random numbers come from `random.Random` seeded with the battle's
secret `seed` (for warm-start battles and older files, with the battle, task and agent ids). The
same inputs therefore always give the same battle, which is what makes a restart, a reconnect or
a test reproducible. A seeded run's price per token also varies by up to 25%, so the cost figures
of a lane do not name its agent exactly.

**Events and resume.** The battle is stored as a list of events with the types from PLAN.md
section 9.3. The stream route sends them as Server-Sent Events whose `id:` is the index in that
list, and waits between them in proportion to the agent clock (`duration_ms`) times
`STREAM_TIME_SCALE` divided by `?speed=`. A client that reconnects with the last id it saw in
`Last-Event-ID` gets the stream from the next one. The battle page does not use that: a reload
asks for `?resume=1`, and Retry after a dropped connection runs the race again from the start.
When the `judge_result` event goes out the store marks the battle finished, so a visitor who closes the tab right after
the verdict can still vote.

**Visitors and blind voting.** `before_request` gives every browser a random id in the signed
session cookie. Votes, the revealed names and the battle rate limit are kept per visitor id.

**Saving and reset.** After each battle and vote the store writes the inputs (task, agents,
finished flag, votes with their visitor and time) to `instance/battles.json` (path from
`BATTLES_FILE`; empty turns saving off). Each new battle also has a secret `seed`, saved with it and
never sent to a client: it shuffles the lanes and drives the scripted runs, so the lanes of a blind
battle cannot be worked out from the public ids. A temp file and a rename keep the old file whole if
a write fails. At startup `load()` rebuilds each saved battle from its id and seed, which works because
battles are deterministic (warm-start battles and older files have no seed), and replays the votes in the order they were cast so Elo comes out
the same. A fresh checkout without the file warm-starts from `data/demo_battles.json`; with
saving off (`BATTLES_FILE=` empty) the same history is seeded in memory (`DEMO_HISTORY`, on by
default, `DEMO_HISTORY=0` starts empty; tests start empty). The home "Latest battles" list holds
only real battles, so every link opens.
Because a saved battle is rebuilt, not stored, an old save may replay differently after a change
to the engine or to a task (other answers, figures or winner, with the same votes).
`flask --app run demo-reset` deletes the saved file and clears them; run it before a presentation.

**Scoring.** `src/api/services/scoring.py` holds the pure functions: correctness from the
check or the judge score, speed and cost points, the final score, the winner, and the Elo
update applied to the leaderboard on each vote. They are table-tested in
`tests/test_scoring.py`.

**Errors.** `src/api/errors.py` turns every error under `/api/` into the JSON shape above.

**Gzip (R-05).** An `after_request` hook (`src/api/compression.py`) gzips pages, CSS, JS, JSON
and SVG of 1 KB or more for clients that send `Accept-Encoding: gzip`, and adds
`Vary: Accept-Encoding`. The SSE stream, fonts, images, small bodies and errors go out as they
are. Static files are compressed once per ETag, so the vendored Bootstrap CSS costs one
compression per server start.
