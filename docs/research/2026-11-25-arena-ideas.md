# Arena (arena.ai) feature inventory and ideas for AgentArena

Research of 2026-11-25 for task T-009 (issue #68), drafted by Gemini Neon and checked by the lead. Lines marked NOT VERIFIED were not confirmed on a live page. Open data used from Arena is listed in data/arena/SOURCE.md.

### 1. Feature Inventory of `arena.ai`

* **Blind Battle Mode (`Battle`)** — Sends one prompt to two anonymous models (*Model A* and *Model B*) side-by-side so users vote without brand bias; votes feed the public leaderboard. ([arena.ai](https://arena.ai))
* **Side-by-Side Mode (`Side-by-Side`)** — Lets users explicitly pick two named models, send the same prompt, and compare outputs in real time without blind voting. ([arena.ai](https://arena.ai))
* **Direct Chat (`Direct Chat`)** — Standard single-model chat interface for conversing with any available model on the platform. ([arena.ai](https://arena.ai))
* **Voting UX (A / B / Tie / Both Bad)** — Four-button preference bar (*Model A is better*, *Model B is better*, *Tie*, *Both are bad*) shown after both anonymous responses finish. ([arena.ai](https://arena.ai))
* **Reveal Flow** — Keeps model identities hidden until the user casts a vote, then immediately reveals both model names in place. ([arena.ai](https://arena.ai))
* **Leaderboards per Modality / Category** — Separate live leaderboards for **Text**, **Coding / WebDev**, **Vision**, **Search**, **Document**, **Agent**, and **Media Generation** (Text-to-Image, Image Editing, Text-to-Video, Video Editing). ([arena.ai/leaderboard](https://arena.ai/leaderboard))
* **Category & Occupational Filters** — Drill-down filters inside leaderboards (e.g., *Hard Prompts*, *Coding*, *Math*, *Creative Writing*, *Multi-turn*, *Instruction Following*, *Arena Expert*, and occupational domains like *Software & IT*, *Medicine*, *Legal*, *Finance*, *Science*), plus license, context length, and price filters. ([arena.ai/leaderboard](https://arena.ai/leaderboard))
* **Style Control Toggle** — Toggle (now default on Text/Vision) that removes length and Markdown formatting bias (headers, bold, lists) from leaderboard rankings. ([arena.ai/leaderboard](https://arena.ai/leaderboard), [github.com/lmarena/arena-rank](https://github.com/lmarena/arena-rank))
* **Confidence Intervals & Rank Spreads** — Displays statistical uncertainty bounds (`±` CI) and overlapping rank spreads (best-case to worst-case rank) alongside point scores. ([arena.ai/leaderboard](https://arena.ai/leaderboard), [github.com/lmarena/arena-rank](https://github.com/lmarena/arena-rank))
* **Model Cards / Metadata** — Clicking or inspecting a model exposes organization, license type (open vs. proprietary), pricing, and context length; exact live-page card layout on `arena.ai` is **NOT VERIFIED**. ([arena.ai/leaderboard](https://arena.ai/leaderboard))
* **Prompt-to-Leaderboard (P2L)** — Trains an LLM to take a specific user prompt and output prompt-conditioned Bradley-Terry coefficients, generating a custom leaderboard/router for that exact query type. ([github.com/lmarena/p2l](https://github.com/lmarena/p2l))
* **Chat History & Search** — Sidebar/history tracking allowing users to revisit past prompts and comparisons; exact persistence/auth behavior on live `arena.ai` is **NOT VERIFIED**. ([arena.ai](https://arena.ai))
* **Historical Leaderboard Archive** — Public dataset (`lmarena-ai/leaderboard-dataset`) with `latest` and `full` splits for tracking rating changes over time. ([arena.ai/blog](https://arena.ai/blog))
* **Sharing** — Supports sharing filtered leaderboard views or battle/comparison links via URL parameters; exact live share-card UI on `arena.ai` is **NOT VERIFIED**. ([arena.ai/leaderboard](https://arena.ai/leaderboard))
* **Arena-Hard-Auto (Automated Judge Benchmark)** — Open-source automated evaluation pipeline using strong LLM judges to approximate human Arena preferences. ([github.com/lmarena/arena-hard-auto](https://github.com/lmarena/arena-hard-auto))

---

### 2. Ranking Method (Short & Technical)

* **Bradley-Terry (BT) vs. Online Elo:** LMArena started with online Elo (sequential updates sensitive to match order) and migrated to the **Bradley-Terry model** fit via maximum likelihood estimation (logistic regression) over all pairwise comparisons. BT is order-independent, more stable, and scales to the familiar Elo range (e.g., base 1000, scale 400). ([github.com/lmarena/arena-rank](https://github.com/lmarena/arena-rank), [arena.ai/blog](https://arena.ai/blog))
* **Confidence Intervals & Rank Spreads:** Because vote samples are finite, LMArena computes 95% confidence intervals around each model's BT score (historically via bootstrapping; newer implementations in `arena-rank` also support closed-form/sandwich variance estimators). When two models' CIs overlap, they are statistically tied, which is communicated via **rank spreads** (the range of ranks a model can plausibly hold). ([github.com/lmarena/arena-rank](https://github.com/lmarena/arena-rank), [arena.ai/leaderboard](https://arena.ai/leaderboard))
* **Style Control (Contextual Bradley-Terry):** To counter human *verbosity/formatting bias*, LMArena adds a style-difference covariate vector $Z_i$ (normalized differences in response length/tokens, Markdown headers, bold text, and list counts) alongside the model matchup vector $X_i$ in the logistic regression. Holding style covariates constant isolates substantive quality from formatting flair. ([github.com/lmarena/arena-rank](https://github.com/lmarena/arena-rank), [arena.ai/blog](https://arena.ai/blog))

---

### 3. Top 10 Ideas to Borrow for AgentArena (Ranked by 10-Min Demo Impact vs. Effort)

1. **Blind Battle + Instant Reveal Flow** — Label competing agents *Agent A / Agent B* (up to 4) during live streaming; unlock and animate their true identities (model + toolset) only after the user votes.
   * **Page:** Arena / Battle page | **Effort:** **S**
2. **4-Way Voting Bar (`A` / `B` / `Tie` / `Both Bad`)** — Let the user cast a blind vote with keyboard shortcuts (`1–4`) and immediately show both the user's vote and the automated judge's score side-by-side.
   * **Page:** Arena / Battle page | **Effort:** **S**
3. **Live Tool-Step Trace Stream (SSE)** — Stream each agent's reasoning and tool calls (`python_exec`, `file_reader`, `calculator`) as collapsible Bootstrap cards so the instructor sees *how* agents solve the task, not just the final text.
   * **Page:** Arena / Battle page | **Effort:** **M**
4. **Bradley-Terry / Elo Leaderboard with ±CI Bars** — Compute ratings in Flask (simple BT logistic regression or Elo + bootstrap CI) and render horizontal SVG/CSS confidence-interval whiskers + rank spreads so overlapping agents visibly show statistical ties.
   * **Page:** Leaderboard page | **Effort:** **M**
5. **Category Filter Pills (Math / Code / Files / Multi-Step)** — Filter the leaderboard by task category with a single Flask query parameter (`?category=code`) so the instructor can see different agents win different tool-heavy niches.
   * **Page:** Leaderboard page | **Effort:** **S**
6. **Human Vote vs. Judge Score Agreement Badge** — Borrow the Arena-Hard-Auto concept by displaying the LLM judge's rubric breakdown (accuracy, speed, cost) next to the human blind vote and tracking agreement rate on the leaderboard.
   * **Page:** Battle reveal panel & Leaderboard page | **Effort:** **S**
7. **Side-by-Side (Non-Blind) Mode Toggle** — Add a simple tab to pick specific agents explicitly for debugging or targeted instructor comparisons ("let's pit Agent X vs. Agent Y on this exact CSV").
   * **Page:** Arena / Battle page | **Effort:** **S**
8. **Style / Cost Control Toggle on Leaderboard** — A single toggle that re-ranks agents by *quality-per-dollar* or *step-efficiency* (AgentArena's equivalent of Style Control, penalizing bloated/expensive trajectories).
   * **Page:** Leaderboard page | **Effort:** **M**
9. **Battle History & Shareable Permalink (`/battle/<id>`)** — Persist completed runs in SQLite/JSON and expose a read-only replay URL + history sidebar so the instructor can jump straight to a pre-recorded showcase battle if live APIs are slow.
   * **Page:** History sidebar & Battle Replay page | **Effort:** **M**
10. **Agent Detail Modal ("Agent Card")** — Clicking any agent on the leaderboard opens a Bootstrap modal showing its base LLM, enabled tools, average latency, average cost, win-rate matrix against other agents, and recent battles.
    * **Page:** Leaderboard page (modal) | **Effort:** **M**

---

### 4. What NOT to Copy

Do **not** copy LMArena's brand name (*Arena / LMArena / Chatbot Arena*), logo, trademarked color/typography identity, or proprietary dataset/leaderboard branding—build **AgentArena** with its own distinct visual identity and original copy.
