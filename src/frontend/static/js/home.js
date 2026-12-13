/* AgentArena — landing page: facts, latest battles and top agents from /api, plus the looping mini replay (index.html) */
(function () {
  "use strict";

  var api = window.AgentArena;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /* ---------- hero facts: from GET /api/stats (T-312-b) ---------- */
  function renderFacts(facts) {
    var factsEl = document.getElementById("heroFacts");
    if (!factsEl) return;
    factsEl.textContent = "";
    [
      [facts.tasks, "tasks"],
      [facts.categories, "categories"],
      [facts.agents, "agents"],
      [facts.tools, "tools"]
    ].forEach(function (f) {
      var li = el("li");
      li.appendChild(el("strong", null, String(f[0])));
      li.appendChild(document.createTextNode(" " + f[1]));
      factsEl.appendChild(li);
    });
  }

  /* The old way, kept as the fallback: count the same four numbers from the catalog lists */
  function countFacts(tasks, agents) {
    var cats = {};
    var tools = {};
    tasks.forEach(function (t) { cats[t.category] = true; });
    agents.forEach(function (a) { (a.tools || []).forEach(function (t) { tools[t] = true; }); });
    return {
      tasks: tasks.length,
      categories: Object.keys(cats).length,
      agents: agents.length,
      tools: Object.keys(tools).length
    };
  }

  /* One request instead of two; if /api/stats fails the page still shows the numbers */
  api.fetchJson("/api/stats").then(function (body) {
    renderFacts(body.stats);
  }).catch(function () {
    return Promise.all([api.loadTasks(), api.loadAgents()]).then(function (d) {
      renderFacts(countFacts(d[0], d[1]));
    });
  }).catch(function () {
    /* both failed: leave the facts out, the lists below already show the error */
  });

  /* ---------- latest battles: each row opens the arena with that task selected ---------- */
  function renderLatest(battles) {
    var latestEl = document.getElementById("latestBattlesList");
    if (!latestEl) return;
    battles.slice(0, 5).forEach(function (b) {
      var category = api.categoryLabels[b.category] || b.category;
      var li = el("li");
      var a = el("a", "aa-row");
      a.href = "/arena?task=" + encodeURIComponent(b.task_id);

      var main = el("div", "aa-row-main");
      var title = el("div", "aa-row-title");
      title.appendChild(el("span", null, b.task_title));
      title.appendChild(el("span", "aa-badge " + api.getCategoryBadgeClass(category), category));
      main.appendChild(title);
      /* the vote is blind: a battle this visitor has not voted on comes without names */
      main.appendChild(el("div", "aa-row-sub", b.hidden ? "Agents hidden until you vote" : b.agents.join(" vs ")));

      var side = el("div", "aa-row-side");
      var result = b.hidden ? "Vote to reveal" : b.winner === "Tie" ? "Tie" : "Won: " + b.winner;
      side.appendChild(el("div", "fw-semibold text-body", result));
      side.appendChild(el("div", "tabular-nums", b.time_ago));

      a.appendChild(main);
      a.appendChild(side);
      li.appendChild(a);
      latestEl.appendChild(li);
    });
  }

  /* ---------- top agents ---------- */
  function renderTop(rows) {
    var topEl = document.getElementById("topThreeList");
    if (!topEl) return;
    rows.slice(0, 4).forEach(function (row, idx) {
      var li = el("li");
      var wrap = el("div", "aa-row");

      var left = el("div", "d-flex align-items-center gap-3");
      left.style.minWidth = "0";
      left.appendChild(el("span", "rank-chip tabular-nums", String(idx + 1)));
      var info = el("div", "aa-row-main");
      var name = el("div", "aa-row-title");
      var dot = el("span", "lane-dot");
      dot.style.backgroundColor = row.color;
      name.appendChild(dot);
      name.appendChild(el("span", null, row.name));
      info.appendChild(name);
      info.appendChild(el("div", "aa-row-sub tabular-nums", row.winRate.toFixed(1) + "% win rate · " + row.battles + " battles"));
      left.appendChild(info);

      var side = el("div", "aa-row-side");
      side.appendChild(el("div", "fw-bold font-mono tabular-nums text-body", new Intl.NumberFormat("en-US").format(row.elo)));
      side.appendChild(el("div", null, "Elo"));

      wrap.appendChild(left);
      wrap.appendChild(side);
      li.appendChild(wrap);
      topEl.appendChild(li);
    });
  }

  function loadLists() {
    var topEl = document.getElementById("topThreeList");
    var latestEl = document.getElementById("latestBattlesList");
    api.showLoading(topEl, "Loading the top agents…");
    api.showLoading(latestEl, "Loading the latest battles…");
    Promise.all([api.loadLeaderboard("all"), api.fetchJson("/api/battles")]).then(function (d) {
      if (topEl) topEl.textContent = "";
      if (latestEl) latestEl.textContent = "";
      if (d[0].length) renderTop(d[0]);
      else api.showEmpty(topEl, "No agent has a rating yet.", { href: "/arena", label: "Start a battle" });
      if (d[1].battles.length) renderLatest(d[1].battles);
      else api.showEmpty(latestEl, "No battles yet. Be the first to start one.", { href: "/arena", label: "Start a battle" });
    }).catch(function () {
      /* one failed request must not leave the lists silently empty */
      api.showError(topEl, "Could not load the top agents.", loadLists);
      api.showError(latestEl, "Could not load the latest battles.", loadLists);
    });
  }

  loadLists();

  /* ---------- mini replay ---------- */
  var root = document.getElementById("miniReplay");
  if (!root) return;

  var body = document.getElementById("miniBody");
  var pauseBtn = document.getElementById("miniPause");
  var chips = { A: document.getElementById("miniChipsA"), B: document.getElementById("miniChipsB") };
  var timers = { A: document.getElementById("miniTimerA"), B: document.getElementById("miniTimerB") };
  var fills = { A: document.getElementById("miniFillA"), B: document.getElementById("miniFillB") };
  var scores = { A: document.getElementById("miniScoreA"), B: document.getElementById("miniScoreB") };
  var lanes = { A: document.getElementById("miniLaneA"), B: document.getElementById("miniLaneB") };
  var judge = document.getElementById("miniJudge");
  var judgeText = document.getElementById("miniJudgeText");

  /* t: wall-clock ms inside the loop. time: the lane clock the agent reports. */
  var frames = [
    { t: 500, lane: "B", text: "Thinking: about $86 a month in interest, so roughly $14,688 left…", step: 1 },
    { t: 1500, lane: "A", text: "Calls python_exec: 24-month loop", step: 2 },
    { t: 2500, lane: "B", text: "Final: $14,688.00 (check failed)", cls: "is-wrong", step: 2, time: "1.3s", done: true },
    { t: 3400, lane: "A", text: "Result: 14074.56", step: 2 },
    { t: 4400, lane: "A", text: "Final: $14,074.56 (check passed)", cls: "is-final", step: 3, time: "2.7s", done: true }
  ];
  var JUDGE_AT = 5600;
  var FADE_AT = 8300;
  var LOOP_AT = 8700;
  var MAX_STEPS = 8;
  var TICK = 100;
  var rate = { A: 2.7 / 4.4, B: 1.3 / 2.5 };
  var finishedAt = { A: 4400, B: 2500 };

  var clock = 0;
  var paused = false;
  var applied = 0;
  var judged = false;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function reset() {
    ["A", "B"].forEach(function (l) {
      chips[l].textContent = "";
      timers[l].textContent = "0.0s";
      fills[l].style.clipPath = "";
      scores[l].classList.remove("is-shown");
      scores[l].textContent = "";
      lanes[l].classList.remove("is-winner");
    });
    judge.classList.remove("is-done");
    judgeText.textContent = "Waiting for both agents…";
    applied = 0;
    judged = false;
  }

  function setFill(l, step) {
    fills[l].style.clipPath = "inset(0 " + (100 - Math.round((step / MAX_STEPS) * 100)) + "% 0 0 round 999px)";
  }

  function applyFrame(f) {
    var chip = el("div", "mini-chip" + (f.cls ? " " + f.cls : ""), f.text);
    chips[f.lane].appendChild(chip);
    setFill(f.lane, f.step);
    if (f.time) timers[f.lane].textContent = f.time;
  }

  function applyJudge() {
    judged = true;
    scores.A.textContent = "98/100";
    scores.B.textContent = "28/100";
    scores.A.classList.add("is-shown");
    scores.B.classList.add("is-shown");
    lanes.A.classList.add("is-winner");
    judge.classList.add("is-done");
    /* B finished first (1.3s) but was wrong, so the win is about correctness, not speed */
    judgeText.textContent = "Agent A wins: the only correct answer";
  }

  function showFinalState() {
    reset();
    frames.forEach(applyFrame);
    applyJudge();
  }

  function tick() {
    if (paused || document.hidden) return;
    clock += TICK;

    while (applied < frames.length && clock >= frames[applied].t) {
      applyFrame(frames[applied]);
      applied += 1;
    }
    ["A", "B"].forEach(function (l) {
      if (clock < finishedAt[l] && clock > 0) {
        timers[l].textContent = ((clock * rate[l]) / 1000).toFixed(1) + "s";
      }
    });
    if (!judged && clock >= JUDGE_AT) applyJudge();

    if (clock >= FADE_AT && !body.classList.contains("is-fading")) body.classList.add("is-fading");
    if (clock >= LOOP_AT) {
      clock = 0;
      reset();
      body.classList.remove("is-fading");
    }
  }

  function setPaused(value) {
    paused = value;
    root.classList.toggle("is-paused", paused);
    /* the label flips, so no aria-pressed (both together would read as "Play preview, pressed") */
    pauseBtn.setAttribute("aria-label", paused ? "Play preview" : "Pause preview");
    pauseBtn.firstElementChild.className = paused ? "bi bi-play-fill" : "bi bi-pause-fill";
    if (paused && body.classList.contains("is-fading")) body.classList.remove("is-fading");
  }

  reset();
  if (reduced) {
    showFinalState();
    pauseBtn.classList.add("d-none");
    root.classList.add("is-paused");
  } else {
    pauseBtn.addEventListener("click", function () { setPaused(!paused); });
    setInterval(tick, TICK);
  }
})();
