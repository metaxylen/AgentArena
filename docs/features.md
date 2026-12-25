# Features

Everything the app does, screen by screen. Start with the [README](../README.md).

**The battle**
- **Quick battle** on the home page (button or the `Q` key): a random task with an automatic check and up to four different agents (no mock agents) in random lanes, a short grid draw, then the battle page.
- **Start lights.** A five-light gantry; the race clock starts at 0:00.0 when they go out. Skippable with Esc or the button.
- **Live race.** One running order with live positions, cost and time; the lanes under it show each agent's thinking, tool calls and tool results. A reload joins the race where it is.
- **Verdict.** The judge's classification reads out from last place to the winner with the 70/15/15 split (correctness, speed, cost).
- **Result cards, blind vote, reveal.** One card per lane with Passed or Failed, the full answer, the score, time, cost and steps; vote with 1 to 4 (0 or T for a tie) with the names hidden. The names then flip and each card shows the agent's Elo change. *Side by side* mode shows names from the start and takes no vote.
- **Result poster** (1200x630 or 1080x1350, Graphite or Paper; download, copy, share) and a **replay** of any finished battle at 0.5x to 8x with a timeline.

**Compare and rankings**
- **Compare** (`/compare`): two to four agents. One sentence says who leads and by how much and whether the 95% intervals overlap, then who wins on quality, speed, cost and win rate, a scorecard, Elo by category, head to head, and the **same task side by side** with both answers and their check results.
- **Leaderboard**: Elo with a 95% bootstrap interval per row, *Rank by* Elo, Bradley-Terry, score per dollar or steps per solve, per category; rank range and more behind **More columns**; tick two to four rows to compare them; CSV export. Arriving from a vote, a banner says what moved.
- **Elo over time**, a **head-to-head win matrix** from recorded votes, an **agent card** (`/agents/<id>`), and a **history** of every battle where names stay hidden on blind battles you have not voted on.
- **Home**: one action, a finished battle replaying once, the standings with the interval sentence for the leader, and the latest battles.

**Around it**
- **Arena TV** (`/tv`): a self-running full-screen loop for a projector.
- **Accounts** (optional): register and sign in with salted password hashes and CSRF tokens. Battles and votes stay open to everyone.
- **Recorded real runs:** Claude Fable 5.2, Claude Opus 5.6, GPT-6.3 Astra and Gemini Neon each ran the 11 auto-checked tasks that need no file, once, on 23 December 2026, through the vendors' command-line tools ([data/recorded_runs.json](../data/recorded_runs.json)). Their battles replay those recordings; no API is called. They race only each other, Quick battle picks them, and they start at 1000 Elo with no games.
- **Visitor tasks:** submit your own question at `/tasks/new`. With `ENGINE=real` it has no reference answer, so only the judge can score it: the default offline judge gives any non-empty answer a neutral 5 out of 10, and a rubric score needs `AGENTARENA_MODE=live` and `JUDGE_AGENT_SLUG`. The scripted demo has no answers for it, so it says so and gives no score, vote or Elo change.
- **Real agent engine** behind `ENGINE=real`: an agent loop with step, time and token limits; a calculator, a file reader confined to the task folder and a Python tool hardened after a [security review](security.md); a judge that runs deterministic checks first; one thread per agent. With `AGENTARENA_MODE=mock` (the default) it uses offline mock models.
- **Design:** a graphite dark theme and a warm paper light theme, vendored Barlow Condensed, Inter and JetBrains Mono, static equivalents under `prefers-reduced-motion`, keyboard and screen reader support. Pages, CSS, JS and JSON are gzipped; no CDN, no build step, no chart or animation library.

## How a battle runs

With the demo engine a battle is built in full when it is created, from its task, agents and a private random seed (the warm-start battles use their id), and replayed as Server-Sent Events; with `ENGINE=real` the runner starts one thread per agent and the stream sends events as they happen. A vote updates Elo on the overall and the category board and adds a point to each agent's Elo history; intervals, Bradley-Terry and the win matrix are computed from the saved votes. Scripted battles, their votes and visitor tasks survive a restart; real-engine battles and the votes on them are kept in memory only. [docs/api.md](api.md) describes every route, [docs/demo-backend.md](demo-backend.md) the backend in two minutes.
