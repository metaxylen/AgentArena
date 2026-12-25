# Demo script

Team 10, Friday 25 December 2026, 09:00. Ten minutes, four speakers, then questions. The deck is [AgentArena-Final-Presentation.pptx](slides/AgentArena-Final-Presentation.pptx) (13 slides; its speaker notes hold the longer talk). Rehearsal table, commands and likely questions: [final-rehearsal.md](final-rehearsal.md).

| Who | From | To | Time | Slides |
|---|---|---|---|---|
| Alparslan | 0:00 | 2:20 | 2:20 | 1 to 4, then the app |
| Yiğit | 2:20 | 5:20 | 3:00 | the app, 5 and 6 |
| Doruk | 5:20 | 7:15 | 1:55 | 7 and 8 |
| Ramazan | 7:15 | 10:00 | 2:45 | 9 to 12 |
| All | after 10:00 | | | 13: Questions, QR code to the repository |

## Before the class

- Laptop on power, notifications off, screen mirrored.
- In the repo folder: `flask --app run demo-reset` (prints `reset`), **then** `python run.py`. Restart a server that is already running.
- Dark theme. Tabs: the slides; `http://127.0.0.1:5000/` (use `127.0.0.1`, not `localhost`); `http://127.0.0.1:5000/battle/7` (spare); the [merged pull requests](https://github.com/metaxylen/AgentArena/pulls?q=is%3Apr+is%3Amerged).
- Copy the deck and the [screenshots](screenshots/final/) to the desktop.

## Run sheet

### Alparslan

| Time | Click | Say |
|---|---|---|
| 0:00 | Slide 1 | "We are Alparslan, Doruk, Yiğit and Ramazan, and this is AgentArena." |
| 0:10 | Slide 2 | "Even three public boards do not give the same first place. Picking an agent is mostly guesswork." |
| 0:40 | Slide 3 | "So we race them on your task: a judge scores, you vote blind." |
| 1:00 | Slide 4, then the home tab | "Quick battle replays real runs of four models, recorded on 23 December. It is not a live API call, so it needs no network and no key. The race, the scoring, the vote and the ranking are real code." |
| 1:20 | Press **Q** | Nothing during the grid card and the start lights. |
| 1:30 | Watch the race (13 s at most) | "Each car is one agent, and names are hidden. A long run is replayed faster; the times are the measured ones." |
| 1:45 | The judge's verdict opens by itself | "70 points for being right, 15 for speed, 15 for cost. Last place first." |
| 1:55 | Scroll to **How they worked** (already open, one column per agent) | "Every step each agent took, side by side. Yiğit takes the vote." |

### Yiğit

| Time | Click | Say |
|---|---|---|
| 2:20 | Result cards: read two answers and **Passed** or **Failed** | "We vote before we know who is who." All four often pass; then vote on the answer you like best. |
| 2:45 | Press **1** to **4**, or **0** for a tie | "Now the names." Read the line in the bar, for example "You agreed with the judge". |
| 3:10 | **See the leaderboard** | Point at **Recorded real runs, not rated yet**: "These four get a rank after 10 votes each. We do not rank a model on one vote." The table below does not move; point at its 95% ranges. |
| 3:50 | Tick **Gemini Flash** and **Llama 3.3 70B**, then **Compare 2 agents** | Read the headline and the line under it: who leads, by how much, not settled yet. |
| 4:05 | Point at Quality, Speed, Cost, Wins | "One answers better; the other is faster and cheaper. These two are our scripted demo agents, so the figures are simulated." |
| 4:20 | Scroll to **Same task, side by side** (**Product With the Most Urgent Tickets** is selected) | "Same task: one passed, one failed, both answers on screen." |
| 5:00 | Slide 5 | "Who is better, by how much, and how sure it is. These figures are simulated." |
| 5:10 | Slide 6 | "One passed, one failed, and the fast one was wrong. Doruk shows what runs this." |

### Doruk

| Time | Click | Say |
|---|---|---|
| 5:20 | Slide 7 | "One Flask app and one store behind one lock. The race is a Server-Sent Events stream; `ENGINE` swaps the demo engine for the real one." |
| 6:15 | Slide 8 | "Right is worth 70, speed 15, cost 15. Your blind vote updates Elo, with a 95% interval. Ramazan takes it from here." |

### Ramazan

| Time | Click | Say |
|---|---|---|
| 7:15 | Slide 9 | "With the real engine, model text is untrusted input. We found two holes and fixed them. It is still not an operating-system sandbox." |
| 7:55 | Slide 10 | "Over 1,100 tests, 99 percent of the backend covered, and CI fails under 90." |
| 8:30 | Slide 11; the pull request tab if on time | "Every task had an id and an owner; work arrived through branches and pull requests." |
| 9:05 | Slide 12 | One line each: Alparslan engine, race, Compare. Doruk scoring, Elo, store. Yiğit dark theme, keyboard, tasks. Ramazan edge-case fixes, regression tests, DeepSeek R1. |
| 10:00 | Slide 13 | "Thank you. The code is at this QR code. Questions?" |

## "Are these real models?"

> "Yes. Quick battle replays real runs of Claude Opus, Claude Fable, GPT-6.3 Astra and Gemini Neon, recorded on 23 December. It is a replay, not a live API call. The other demo agents are scripted."

## If something fails

| Problem | Do this |
|---|---|
| Quick battle or the race fails | Open the `/battle/7` tab: a finished scripted battle. **Watch again** runs the race, **Replay** scrubs it. No vote there. |
| You talked through the race | **Watch again** at the top of the battle page. |
| Short of time | **2x speed** during the race, **Esc** skips the start lights and the verdict. |
| 403 or "access denied" | Stop the app, run `PORT=5050 python run.py`, use `127.0.0.1:5050`. |
| The app does not start | Show the screenshots (home, race, reveal, leaderboard, Compare) and talk over them. |
| No network | Carry on; skip the GitHub tab. |
| Over time at 7:15 | Skip slide 9. |

## Good to know on stage

- A vote on a quick battle shows an Elo change on the cards, but those four stay unrated on the leaderboard until 10 votes each. **Compare these agents** says "Too few votes to compare ratings"; that is why we compare Gemini Flash and Llama 3.3 70B.
- The leaderboard and Compare say "Scripted demo: no AI model is called". That is about the rated figures. The four recorded models are labelled separately.
