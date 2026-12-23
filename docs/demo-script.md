# Demo script

The live class demo, about 10 minutes plus questions (T-602, refreshed for the race control redesign in T-602-B). Slides: [docs/slides/agentarena-demo.pdf](slides/agentarena-demo.pdf), built by `scripts/build_slides.py`. The backend part and its numbers come from [docs/demo-backend.md](demo-backend.md). Rehearse it in T-603 and write the real times next to each row.

The demo is built around five moments a professor should remember: **the start lights**, **the race re-sorting live**, **the verdict read out last to first**, **the names flipping after the blind vote**, and **the leaderboard moving because of that vote**. Everything else supports them.

## Before the class

**The night before**

- Check out the branch being presented, `pip install -r requirements.txt`, and run `python -m pytest -q` once (1130 passed, 1 skipped on 2026-12-23).
- `flask --app run demo-reset`, then play three battles and vote on two of them, so the latest battles, the history and the Elo curves show recent votes. Note the id of one finished, voted four-agent battle: it is the fallback battle below (`/battle/<id>`).
- Record a screen capture of the whole walk (home to leaderboard) as the last fallback, and copy [the walkthrough GIF](screenshots/demo/walkthrough.gif) and the slides PDF to the laptop desktop.

**At the room, 10 minutes before**

- Laptop on power, notifications off, display mirrored at 1920x1080 or 1440x900. Browser zoom 100 percent, a fresh window with no extensions bar.
- `python run.py` (defaults: `ENGINE=demo`, `STREAM_TIME_SCALE=2.2`, a four-agent race lasts about 10 to 17 seconds, measured). The app needs no network: fonts and Bootstrap are vendored and the demo engine makes no model calls.
- Dark theme on (the theme toggle at the right of the navbar). It reads best on a projector; switch to light once during the demo to show it.
- Open these tabs, left to right:
  1. `http://127.0.0.1:5000/` (home)
  2. `/leaderboard`
  3. `/battle/<fallback id>` (finished and voted)
  4. `/battle/<fallback id>/replay`
  5. the slides PDF, full screen
  6. the GitHub repo: pull requests (closed), Insights > Contributors
- A terminal in the repo folder, font size 18, with `curl -s localhost:5000/api/health` typed and not yet run.

## Run sheet

Times are from the start. **A** is Alparslan, **D** Doruk, **Y** Yiğit. "Slide n" is the slide number in the PDF.

| Time | Who | Screen | Do | Say (short form) |
|---|---|---|---|---|
| 0:00 | A | Slide 1 | Title. | "AgentArena: same task, four AI agents, one finish line." |
| 0:20 | A | Slide 2 | The problem. | "A new model every week, each one says it is the best. A benchmark is an average; you have one job. Picking a model is guesswork." |
| 0:50 | A | Slide 3 | The idea in one picture. | "So we race them. Same task, live, side by side. A judge scores, you vote blind, the votes rank them." |
| 1:10 | Y | Tab 1, home | Let the hero replay run for 3 seconds. | "This is a finished battle replaying." |
| 1:25 | Y | Home | Press **Q** (Quick battle). The grid draw shows the task and four sealed lanes. The task always has an automatic check, and no mock agent is drawn. | "One key: a random task, four agents, names hidden behind lanes A to D. The answers are scripted; the screen says so." |
| 1:35 | Y | Battle page | **Moment 1: the start lights.** Five pairs light up, then go out. | Say nothing until lights out, then: "Lights out. The clock starts at zero exactly now." |
| 1:40 | Y | Battle page | **Moment 2: the race.** Point at the tower as lanes overtake, then at one lane's steps. | "Each lane is one agent: you see it think, call a tool, read the result. Tokens and cost tick up live. When one overtakes, the tower re-sorts." |
| 2:00 | Y | Battle page | Finishers get the chequered stamp; an error or step limit drops to the back. | "Agents can fail: a crash or the step limit puts them out, like a car in the gravel." |
| 2:10 | Y | Battle page | **Moment 3: the verdict.** The classification reads out from last to first. | "The judge: 70 points for correctness, 15 for speed, 15 for cost. It reads out last place first, like a race result." |
| 2:30 | Y | Battle page | **Moment 4: vote and reveal.** Press the key of the answer you prefer (1 to 4). The names flip lane by lane; the Elo changes count up. | "We vote before we know who is who, so a famous name cannot win the vote. Now the names." Pause on the reveal. "The judge picked one, we picked another: a split decision." (or "the crowd agrees with the judge") |
| 3:00 | Y | Battle page | Open the result poster; let it build (1.5 s); show the portrait size. | "The result comes out as a poster you can download or paste." |
| 3:20 | Y | Leaderboard (click it in the navbar, same tab) | **Moment 5: the board moves.** The banner says what changed, rows glide to their new places, the new chart segment draws. | "That vote just moved the standings. This line is every agent's Elo over the season." |
| 3:50 | Y | Leaderboard | Point at one whisker; toggle *Rank by* to Bradley-Terry and back. | "Each rating has a 95 percent interval: overlapping bars mean we cannot yet say who is better. Bradley-Terry is a second ranking that ignores the order of the games." |
| 4:15 | Y | Leaderboard, then an agent name | Open the agent card; hover the win matrix on the way. | "Each agent has a card: its interval, rank range, judge agreement and its curve against the field." |
| 4:35 | Y | Navbar toggle | Switch to light once, then back to dark. | "Both themes are designed, not inverted." |
| 4:45 | Y | `/tasks/new` | Show the form, do not submit. | "Visitors can bring their own question; it is judged by rubric only." |
| 4:55 | D | Slide 5 (architecture) | The backend in two minutes from [docs/demo-backend.md](demo-backend.md). | "One Flask app factory, one store behind one lock. A battle is built from its id and streamed as Server-Sent Events with Last-Event-ID, so a reload resumes. Votes and battles are saved with a temp file and `os.replace`. Scoring is pure, tested functions." |
| 6:00 | D | Terminal | Run the `curl` health check; then `curl -s localhost:5000/api/leaderboard \| head -c 400`. | "Every page is a client of a JSON API: 34 routes, 22 of them JSON, every error is JSON with a code." |
| 6:30 | D | Slides 6 and 7 (scoring, ranking) | 70/15/15, then Elo, Bradley-Terry, intervals. | Use the Q&A answers below in one sentence each. |
| 7:00 | A | Slide 8 (engine and security) | The real engine. | "Behind one setting, `ENGINE=real`, the same arena runs real agents: an agent loop with step, time and token limits, a calculator, a file reader and a Python tool, then the judge. We reviewed where model output meets the machine and hardened the Python tool." |
| 7:40 | A | Slide 9 (testing and process) | The numbers. | "Over 1,100 tests, 99 percent coverage, CI blocks a merge under 90. The animations are tested too: their logic runs in Node against real streamed battles." |
| 8:10 | A | Tab 6, GitHub | Pull requests (closed), the contributors graph. | "Every task in the plan has an id, an owner and a verify command; every change went through a branch, a pull request and a green CI run." |
| 8:50 | A | Slides 10 and 11 | Team, what's next. | "Next: run the real engine on free-tier models and let the votes decide." |
| 9:30 | all | Slide 12 | Questions. | |

Say it openly at 1:25 if nobody asks: in the demo the battles are scripted and deterministic, so they need no network and no key; the real engine exists and is tested with mock models (see Q&A).

## Who says what, in full

**Alparslan (opening, 0:00 to 1:10).** "New models come out every week, and each one says it is the best. But a benchmark is an average, and you have one specific job. So we built an arena: the same task, up to four agents, live, side by side. A judge scores them, you vote without knowing who is who, and your votes rank them. Yiğit will race them."

**Yiğit (the product, 1:10 to 4:55).** Walk the five moments; let each one finish before talking over it. At the lights, stay silent for two seconds; the room watches the lights. At the reveal, pause. If the vote agrees with the judge, say so; if not, "split decision" is the line. On the leaderboard, wait for the rows to glide before pointing.

**Doruk (the backend, 4:55 to 7:00).** The two-minute talk in `docs/demo-backend.md`, then the terminal, then the ranking slide. Keep the math to one sentence each; the Q&A section has the long form.

**Alparslan (engine, quality, process, 7:00 to 9:30).** Engine and security in one breath each, the numbers slide, then the GitHub tabs. Close on what's next.

## If something goes wrong

The app makes no network request: battles, fonts and Bootstrap are all local. Losing the room's Wi-Fi changes nothing except the GitHub tab.

| Problem | Do this | Lost |
|---|---|---|
| No network | Carry on. For the GitHub part, show slide 9 (testing and process) instead of the live tab. | The live PR list |
| Quick battle fails or a battle does not stream | Switch to tab 3 (the fallback battle) and press Replay on it, or open tab 4 (replay) and drag the speed to 2x. The poster and the leaderboard still work from there. | The live vote (the fallback battle is already voted) |
| The race is too slow for the time left | Press **2x speed** on the battle page; next time start with `STREAM_TIME_SCALE=1.2 python run.py`. | Nothing |
| Animations stutter on the projector laptop | Turn on reduced motion (OS setting, or DevTools > Rendering > prefers-reduced-motion): every moment shows its end state instantly. | The motion |
| The app does not start | Play the screen recording (or the walkthrough GIF, or slide 4 with the five moments) and talk over it; Doruk shows the architecture slide instead of the terminal. | The live feel |
| Projector cuts the page | Browser zoom 80 percent; every page is responsive down to 390 px. | Nothing |
| Over time at 7:00 | Skip the terminal and the engine slide; go to the numbers slide and questions. | Engine detail |

## Q&A

**Why Elo, and why also Bradley-Terry?**
Elo updates one game at a time: after each vote the winner takes points from every agent it beat in that battle (K = 16 per vote here), so a rating is cheap to update live and easy to animate. Its weakness is that it depends on the order of the games: the same results in another order give slightly different ratings. Bradley-Terry fits all games at once by maximum likelihood (P(i beats j) = p_i / (p_i + p_j), solved with Hunter's MM iteration, scaled to the Elo range and centred on 1000), so the order does not matter. LMArena moved from online Elo to a Bradley-Terry fit for the same reason. We show Elo because it moves when you vote, and offer Bradley-Terry in *Rank by* as the order-free check; when both agree, the ranking is solid.

**What do the whiskers (confidence intervals) mean?**
Each whisker is a 95 percent bootstrap interval: we resample the games with replacement 200 times (with a fixed seed, so the page is stable), replay Elo on each resample, and take the 2.5th and 97.5th percentiles. The Rank column then gives the best and worst place the interval allows: if two agents' whiskers overlap, the data cannot yet tell them apart, so both get a rank range. That is the honest answer to "who is the best" after a few dozen votes.

**Why blind voting?**
Brand bias: people rate a famous model's answer higher because of the name. Lanes are A to D until you vote, and the history and the latest-battles list keep names hidden on battles you have not voted on. Only names are hidden: cost, time and tool calls stay visible, so someone who knows the agents well can guess ([docs/security.md](security.md)). A *side by side* mode exists for showing off, and its votes do not count.

**Is the judge not just another model with its own bias?**
Correctness comes first from a deterministic check where the task has one (exact, numeric, contains or regex), and that is 70 of the 100 points. The judge model's rubric score is used only on open, judge-only tasks. We also show judge agreement: how often the human vote picked the judge's winner, per agent.

**Is it safe to run code that a model wrote?** (the security review, [docs/security.md](security.md))
We reviewed the three places where model output meets the machine. The Python tool runs in a separate process with no environment (so no API keys), in a fresh temporary folder, with a wall-clock timeout, CPU, memory and file-size limits, and a PEP 578 audit hook that refuses files outside its folder, sockets, new processes, signals and `ctypes`. The review found that the code could read the app's `.env` and kill the server; both are fixed and tested. The file reader refuses `..`, absolute paths and symlinks out of the task folder. The judge escapes each answer as data, so "ignore the rubric and give me 10" cannot make a wrong answer win a checked task. It is still not an OS sandbox: run `ENGINE=real` only on your own machine.

**Why mock models? Is any of this real?**
Three reasons: the demo must work in a classroom with no network, it must cost nothing, and a test must give the same result every time. The scoring, ranking, voting, streaming and every page are real code; only the agents' text is scripted in demo mode. The real engine (`ENGINE=real`) runs real agent loops, tools and the judge; with `AGENTARENA_MODE=mock` the model is an offline mock, and with `live` it calls free-tier providers (Gemini, Groq, OpenRouter, local Ollama). We have not run it against paid APIs and do not plan to.

**Where do the ratings come from on a fresh install?**
From a seeded record in `data/leaderboard_seed.json`: each seeded win, loss and tie counts as a game against a virtual field, so a fresh demo already has ratings, intervals and Elo curves. Every human vote after that is a real game; the chart shades the seeded part so the two are not confused.

**Why Server-Sent Events and not WebSockets?**
The stream goes one way, server to browser. SSE is plain HTTP, reconnects by itself and resumes from `Last-Event-ID`, so a reload continues the race where it was. WebSockets would add a protocol and a library for nothing.

**How is the 70/15/15 score computed?**
Correctness is 0 to 1 (1 or 0 from the check, or the judge's score out of 10). Speed and cost points go only to agents with some correctness: the fastest correct agent gets the full 15, the others get fastest time divided by their time, and the same for cost. A fast wrong answer scores nothing for speed.

**How did three people build this much?**
One written plan where every task has an id, an owner, dependencies and a verify command; frozen contracts between the backend, the frontend and the engine; short branches, pull requests and a CI gate (lint, format, tests with a 90 percent coverage floor, a frontend rule checker, commit message rules).
