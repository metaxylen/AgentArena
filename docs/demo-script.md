# Demo script

The live class demo: ten minutes of talk, then questions. The backend part and its numbers come from [docs/demo-backend.md](demo-backend.md); the slides the team presents and hands in are [docs/slides/AgentArena-Final-Presentation.pptx](slides/AgentArena-Final-Presentation.pptx). [docs/slides/agentarena-demo.html](slides/agentarena-demo.html) (offline, double click; `N` opens the presenter window with notes and a timer, `F` is full screen, `R` stops the motion) and [its PDF](slides/agentarena-demo.pdf) are an extended version; edit `docs/slides/src/` and run `python scripts/build_slides.py` to rebuild those two. The team (team 10) has ten minutes, on or after Friday 2026-12-25 from 09:00, in team order. The timed checklist for rehearsals is [docs/final-rehearsal.md](final-rehearsal.md).

The demo is built around five moments a professor should remember: **the start lights**, **the race re-sorting live**, **the verdict read out last to first**, **the names flipping after the blind vote**, and **Compare saying who is better, at what and by how much**.

## Before the class

**The night before**

- Check out the branch being presented, `pip install -r requirements-dev.txt`, and run `python -m pytest -q` once (over 1,100 tests, all passing, 1 skipped on macOS).
- Rehearse once, then record the screen for the whole walk (home to agent card) as the last fallback. Copy the recording, [the walkthrough GIF](screenshots/demo/walkthrough.gif) and the slides to the laptop desktop.

**At the room, 10 minutes before**

- Laptop on power, notifications off, display mirrored at 1920x1080 or 1440x900. A fresh window. Check the text size from the back row; if it is small, zoom the browser to 110 or 125 percent and try one quick battle at that zoom.
- In the repo folder, run `flask --app run demo-reset` (it prints `reset`), **then** `python run.py`. The reset clears rehearsal votes, so the standings, Compare and battle 7 start from the same place every time. If the server is already running, stop it first: a running server keeps the old votes.
- Dark theme on (the button at the right end of the navbar).
- Open these tabs, left to right. Type `127.0.0.1`, not `localhost`: on macOS `localhost:5000` can reach AirPlay instead of the app.
  1. the slides (`AgentArena-Final-Presentation.pptx`), full screen
  2. `http://127.0.0.1:5000/` (home)
  3. `http://127.0.0.1:5000/compare?agents=1,2` (Gemini Flash and Llama 3.3 70B; spare)
  4. `http://127.0.0.1:5000/battle/7` (fallback: a finished side-by-side battle)
  5. the GitHub repo: [merged pull requests](https://github.com/metaxylen/AgentArena/pulls?q=is%3Apr+is%3Amerged)
  6. the GitHub repo: [CI runs](https://github.com/metaxylen/AgentArena/actions)
- A terminal in the repo folder, font size 18, with this one line typed and not yet run:

  ```bash
  curl -s http://127.0.0.1:5000/api/health; echo; curl -s http://127.0.0.1:5000/api/leaderboard | head -c 400; echo
  ```

## Run sheet

Four parts, one speaker each, with a handover at the end of each part. The names are a proposal; swap them freely. Times are from the start and follow the PowerPoint's speaker notes; slide numbers are the PowerPoint's. The app needs no network.

The agents' answers, timings, costs and scores are scripted in this demo, and the battle and ranking screens say so. Say it yourself at 1:00, before anyone asks.

### Part 1: the idea and the race (Alparslan, 0:00 to 2:20)

| Time | Screen | Do | Say (short form) |
|---|---|---|---|
| 0:00 | Slide 1: title | | "We are Alparslan, Doruk, Yiğit and Ramazan, and this is AgentArena." |
| 0:10 | Slide 2: picking an agent is guesswork | | "Even three public boards do not give the same first place. A benchmark is an average; you have one job." |
| 0:40 | Slide 3: so we race them | | "Same task, live, side by side. A judge scores, you vote blind, the votes rank them." |
| 1:00 | Slide 4: live demo, then tab 2, home | Point at the headline, then at the small replay beside it. | "One finished battle is replaying here: the fastest agent is wrong and scores zero. One button starts a new one." |
| 1:10 | Home | | "In this demo the agents are scripted, so it needs no network and no key. Everything around them, the race, the judge's scoring, the vote and the ranking, is real code." |
| 1:25 | Home | Press **Q**. A card draws the grid, then the battle page opens. | "One key, names hidden." |
| 1:30 | Battle page | **Moment 1: the start lights.** | Say nothing until the lights go out. |
| 1:35 | Battle page | **Moment 2: the race**, about 11 seconds. Point at the running order. | "Each lane is one agent. The order changes as they overtake, and cost and time tick up live." |
| 1:47 | Battle page | **Moment 3: the verdict.** It opens by itself and reads last place first. | "The judge: 70 points for being right, 15 for speed, 15 for cost. Last place first, like a race result." |
| 1:55 | Result cards | Open **How they got there**, then click any closed step in one lane. | "Every step is kept: what it thought, which tool it called, what came back." |
| 2:15 | Result cards | Click **How they got there** again to close it. | "Yiğit takes the vote." |

### Part 2: the vote and the comparison (Yiğit, 2:20 to 5:20)

| Time | Screen | Do | Say (short form) |
|---|---|---|---|
| 2:20 | Result cards | Read two answers aloud and their Passed or Failed. | "The answers side by side, still without names. We vote before we know who is who, so a famous name cannot win." |
| 2:45 | Vote bar | **Moment 4.** Press **1** to **4** for the answer you prefer, or **0** for a tie. Pause on the reveal. | "Now the names." Then read the line in the bar: "You and the judge disagreed", "You agreed with the judge" or "You called it a tie". |
| 3:10 | Vote bar | Click **See the leaderboard**. Wait for the rows to move. | "That vote just moved the board. The banner says who gained what." |
| 3:30 | Leaderboard | Point at the lines beside the Elo figures. | "Each rating has a 95 percent interval. Where the lines overlap we cannot yet say who is better." |
| 3:50 | Leaderboard | Tick **Gemini Flash** and **Llama 3.3 70B**, click **Compare 2 agents**. | **Moment 5.** Read the headline aloud, then the line under it: who leads, by how much, and that it is not settled. |
| 4:05 | Compare | Point across Quality, Speed, Cost, Wins. | "And at what: one is better at answers, the other is faster and cheaper." |
| 4:20 | Compare, "Same task, side by side" | Scroll down and pick **Product With the Most Urgent Tickets** in the task list. | "Not only averages. Same task: Gemini passed, Llama failed, both answers on screen." |
| 5:00 | Slide 5: Compare | Do not read the table. | "Who is better, at what, and how sure it is. These figures are simulated; the live ones are what you just saw." |
| 5:10 | Slide 6: same task, side by side | | "Same task, both answers: one passed, one failed. Doruk shows what runs this." |

### Part 3: what runs it (Doruk, 5:20 to 7:15)

| Time | Screen | Do | Say (short form) |
|---|---|---|---|
| 5:20 | Slide 7: how it works, one event stream | | "One Flask app factory, one store behind one lock. A battle is streamed as Server-Sent Events. Scripted battles and their votes are saved with a temp file and `os.replace`." |
| 6:00 | Terminal (only if on time) | Run the prepared line: health check, then the leaderboard JSON. | "Every page is a client of a JSON API: 14 page routes and 24 routes under `/api/`, and every API error is JSON with a code." |
| 6:15 | Slide 8: scoring and ranking | | "70, 15, 15. Then Elo from the votes, Bradley-Terry as a second opinion, and intervals on both ends. On the ranking slide, these are the starting figures, before our vote. Ramazan takes quality from here." |

### Part 4: quality and process (Ramazan, 7:15 to 10:00)

| Time | Screen | Do | Say (short form) |
|---|---|---|---|
| 7:15 | Slide 9: security | | "With `ENGINE=real` the same arena runs real agents with a calculator, a file reader and a Python tool. Text from a model is untrusted input: we reviewed where it meets the machine and hardened the Python tool." |
| 7:55 | Slide 10: tests | | "Over 1,100 tests, 99 percent coverage, and CI fails under 90. The page scripts are tested too: they run in Node against real streamed battles." |
| 8:30 | Slide 11: Git, then tabs 5 and 6 if there is time | Merged pull requests, then the CI runs. | "Every task has an id and an owner. Work arrives through branches and pull requests, and main asks for a passing test check. Teammates need a review; the owner can merge without one." |
| 9:05 | Slide 12: four people | | One line each; do not read the cards. |
| 9:30 | Slide 13: what this is not, yet | | "Scoring, voting, ranking and streaming are real code; the agents here are scripted. Next: free-tier models in the real engine, and let the votes decide." |
| 10:00 | Slide 14: questions | | |

## Good to know on stage

- The Elo numbers and the Compare margin change with your vote. Read them off the screen; do not learn them by heart.
- Sometimes all four agents give the same answer. Then vote for the faster or cheaper one, or press **0** for a tie.
- A quick battle never draws a mock agent; the four lanes are Gemini Flash, Llama 3.3 70B, Qwen Coder and DeepSeek R1 in a random order. The leaderboard does list three agents called Mock: they are offline test agents.
- If there is time, click **Gemini Flash** at the top of the scorecard for its agent card (**By category**) and switch the theme to light and back.
- The deck's live demo slide stays up while you are in the app.
- The start lights can be skipped with **Esc**, and so can the verdict read-out.

## If something goes wrong

| Problem | Do this | Lost |
|---|---|---|
| No network | Carry on. For the GitHub part stay on the slides. | The live PR list |
| The browser says 403 or access denied | Another program holds port 5000 (AirPlay on macOS), or the browser hit it while the app was stopped. Stop the app, start it with `PORT=5050 python run.py` and use `127.0.0.1:5050`. | A few seconds |
| Quick battle fails or a battle does not stream | Tab 4, `/battle/7`. It opens finished, with the answers and check results. **Watch again** runs the race; **Replay** (in the bar at the bottom) scrubs through it at 0.5x to 8x. | The live vote: battle 7 is side by side, so the board does not move |
| The race passed before you finished talking | Press **Watch again** at the top of the battle page. | A few seconds |
| The race is too slow for the time left | Press **2x speed** on the battle page. | Nothing |
| The quick battle was the urgent-tickets task itself, so Compare shows two Passed | Pick another task in the list, or point at `/battle/7` in tab 4. | Nothing |
| The app says the battle limit is reached | Restart the server (the limit is 100 an hour per browser and is kept in memory). | Nothing |
| Animations stutter | Turn on reduced motion in the OS: every moment shows its end state at once. | The motion |
| The app does not start | Play the screen recording or the walkthrough GIF and talk over it. | The live feel |
| Over time at 7:15 | Skip the security slide; go to tests, GitHub and questions. | Some detail |

## Q&A

**Why Elo, and why also Bradley-Terry?**
Elo updates one game at a time: after each vote the winner takes points from every agent it beat in that battle (K = 16 per vote here), so a rating is cheap to update live and easy to animate. Its weakness is that it depends on the order of the games: the same results in another order give slightly different ratings. Bradley-Terry fits all games at once by maximum likelihood (P(i beats j) = p_i / (p_i + p_j), solved with Hunter's MM iteration, scaled to the Elo range and centred on 1000), so the order does not matter. LMArena moved from online Elo to a Bradley-Terry fit for the same reason. We show Elo because it moves when you vote, and offer Bradley-Terry in *Rank by* as the order-free check; when both agree, the ranking is solid.

**What do the whiskers (confidence intervals) mean?**
Each whisker is a 95 percent bootstrap interval: we resample the games with replacement 200 times (with a fixed seed, so the page is stable), replay Elo on each resample, and take the 2.5th and 97.5th percentiles. **More columns** on the leaderboard adds the rank range, the best and worst place the interval allows: if two agents' whiskers overlap, the data cannot yet tell them apart. That is the honest answer to "who is the best" after a few dozen votes.

**Why blind voting?**
Brand bias: a well-known name can colour how an answer is read. Lanes are A to D until you vote, and the history and the latest-battles list keep names hidden on battles you have not voted on. Only names are hidden: cost, time and tool calls stay visible, so someone who knows the agents well can guess ([docs/security.md](security.md)). A *side by side* mode shows the names from the start; it takes no vote and does not move Elo.

**Is the judge not just another model with its own bias?**
Correctness comes first from a deterministic check where the task has one (exact, numeric, contains or regex), and that is 70 of the 100 points. The judge's score is used only on open, judge-only tasks. By default the judge is offline: it compares words with a reference answer, or gives a neutral 5 out of 10 when there is none; a model judge needs `AGENTARENA_MODE=live` and `JUDGE_AGENT_SLUG`. We also show judge agreement: how often the human vote picked the judge's winner, per agent.

**Is it safe to run code that a model wrote?** (the security review, [docs/security.md](security.md))
We reviewed the three places where model output meets the machine. The Python tool runs in a separate process with no environment (so no API keys), in a fresh temporary folder, with a wall-clock timeout, CPU, memory and file-size limits, and a PEP 578 audit hook that refuses files outside its folder, sockets, new processes, signals and `ctypes`. The review found that the code could read the app's `.env` and kill the server; both are fixed and tested. The file reader refuses `..`, absolute paths and symlinks out of the task folder. The judge escapes each answer as data, so "ignore the rubric and give me 10" cannot make a wrong answer win a checked task. It is still not an OS sandbox: run `ENGINE=real` only on your own machine.

**Why mock models? Is any of this real?**
Three reasons: the demo must work in a classroom with no network, it must cost nothing, and a test must give the same result every time. The scoring, ranking, voting, streaming and every page are real code. The demo simulates agent answers, tool activity, timings and costs. The application computes scores from those simulated runs, streams events, records votes and updates rankings. The real engine (`ENGINE=real`) runs real agent loops, tools and the judge; with `AGENTARENA_MODE=mock` the model is an offline mock, and with `live` it calls free-tier providers (Gemini, Groq, OpenRouter, local Ollama). We have not run it against paid APIs and do not plan to.

**Where do the ratings come from on a fresh install?**
From a seeded record in `data/leaderboard_seed.json`: each seeded win, loss and tie counts as a game against a virtual field, so a fresh demo already has ratings, intervals and Elo curves. Every human vote after that is a real game; the chart shades the seeded part so the two are not confused.

**Why Server-Sent Events and not WebSockets?**
The stream goes one way, server to browser. SSE is plain HTTP. After a reload the page asks for `?resume=1`, so it rejoins the race where it is; the server also honours `Last-Event-ID` for a client that reconnects. If the connection drops, the page offers Retry, which runs the race again from the start. WebSockets would add a protocol and a library for nothing.

**How is the 70/15/15 score computed?**
Correctness is 0 to 1 (1 or 0 from the check, or the judge's score out of 10). Speed and cost points go only to agents with some correctness: the fastest correct agent gets the full 15, the others get fastest time divided by their time, and the same for cost. A fast wrong answer scores nothing for speed.

**How are the commits distributed?**
Unevenly. Alparslan did most of the integration and wrote about three quarters of the non-merge commits (his work appears under two author names, Alparslan and Alparslan Kılınç). `git shortlog -sn --no-merges` shows everyone's count. Commits differ in size, so a count is not a measure of the work, and each of us can walk through our own part.

**How did four people build this much?**
One written plan where every task has an id, an owner, dependencies and a verify command; frozen contracts between the backend, the frontend and the engine; short branches, pull requests and a CI gate (lint, format, tests with a 90 percent coverage floor, a frontend rule checker, commit message rules).
