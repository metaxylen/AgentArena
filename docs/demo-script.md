# Demo script

The 7 to 10 minute class demo (T-602). Slides: [docs/slides/agentarena-demo.pdf](slides/agentarena-demo.pdf), built from `scripts/build_slides.py`. The backend part and the numbers come from [docs/demo-backend.md](demo-backend.md) (T-605). Rehearse it in T-603 and write the real times next to each part.

## Before the class

- `python run.py` on the presenting laptop, `http://127.0.0.1:5000` open, light mode, zoom 100 percent.
- `flask --app run demo-reset` the night before, then play two battles so the home page and leaderboard have recent entries.
- Keep a second tab on `/battle/<id>` of one finished, voted battle (the fallback).
- A screen recording of the full demo on the desktop (the second fallback).
- Re-run the commands in `docs/demo-backend.md` on `main` and update the numbers slide if they changed.

## Order

| Time | Who | What | Screen |
|---|---|---|---|
| 0:00 | Alparslan | Title, the problem: picking a model is guesswork | Slides 1-2 |
| 1:00 | Alparslan | The idea: same task, several agents, a judge and a blind vote | Slide 3 |
| 1:45 | Yiğit | Home page: live facts, latest battles | `/` |
| 2:15 | Yiğit | Arena: pick a coding task and 3 agents, start the battle | `/arena` |
| 2:45 | Yiğit | Watch the race track and the steps stream; point at tool calls, live cost and time | `/battle/<id>` |
| 3:45 | Yiğit | Judge scores appear; vote with the keyboard (1, 2, 3); the names are revealed; download the result card (needs #127) | `/battle/<id>` |
| 4:30 | Yiğit | Leaderboard moved; switch to dark mode; open the Arena reference tab | `/leaderboard` |
| 5:00 | Yiğit | About page: architecture diagram and the scoring example | `/about` |
| 5:30 | Doruk | Backend talk and routes, from `docs/demo-backend.md` | Slide 5, then a terminal with `curl /api/health` |
| 7:30 | Alparslan | Git process: PR list, contributors graph, releases, the plan's version history | Slide 8, GitHub tabs |
| 8:30 | Alparslan | Numbers and lessons | Slides 9-10 |
| 9:15 | all | Questions | Slide 11 |

Say it openly at 2:15: in the demo the battles are scripted and deterministic, so they need no network and no API key; real model calls are the stretch goal in the plan.

## What each person says

**Alparslan (opening).** "New models come out every week, and each one says it is the best. But a benchmark is an average, and you have one specific job. AgentArena puts several agents on the same task, shows how each one works, and lets a judge and you decide which did it best. Yiğit will show it."

**Yiğit (the site).** Walk the table above. At the battle: "Each lane is one agent. You can see its thinking, the tool it calls, what the tool returns, and its time and cost going up." At the vote: "We vote before we know which model is which, so the name does not decide the vote."

**Doruk (the backend).** The two-minute talk in `docs/demo-backend.md`: one store with one lock, a battle built from its id, Server-Sent Events with `Last-Event-ID`, saving to `instance/battles.json` and `demo-reset`, the scoring module, errors as JSON.

**Alparslan (closing).** "Every task in the plan has an id, an owner and a verify command. Each one went through a branch, a pull request, a review and a green CI run." Show the PR list and the releases, then the numbers and lessons slides.

## Fallback plan

1. **A battle does not start or stream.** Switch to the second tab with the saved battle and press Replay or 2x speed, or show its finished state; nothing needs the network.
2. **The app does not start.** Play the screen recording and talk over it.
3. **The projector shows the wrong size.** Zoom the browser to 80 percent; the pages are responsive.
4. **Out of time.** Skip the About page and the dark mode switch; keep the vote and the leaderboard.
