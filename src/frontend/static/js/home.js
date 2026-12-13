/* AgentArena — home page (index.html, T-508): facts, the top 5 timing tower and the latest
   battles from /api, plus a replay preview that streams a real recent battle over SSE
   (GET /api/battles/<id>/stream) and loops. With no saved battle, or when the stream fails,
   the preview plays a short built-in script instead; with reduced motion it shows the
   finished state of the battle and does not move. */
(function () {
  "use strict";

  var api = window.AgentArena;
  var int = new Intl.NumberFormat("en-US");

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function $(id) { return document.getElementById(id); }

  /* "b-12" in the latest list is battle 12 */
  function battleNumber(id) {
    var m = /(\d+)$/.exec(String(id));
    return m ? Number(m[1]) : null;
  }

  /* ---------- hero facts: from GET /api/stats (T-312-b) ---------- */
  function renderFacts(facts) {
    var factsEl = $("heroFacts");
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

  /* ---------- latest battles: each row opens that battle's replay ---------- */
  function renderLatest(battles) {
    var latestEl = $("latestBattlesList");
    if (!latestEl) return;
    battles.slice(0, 6).forEach(function (b) {
      var category = api.categoryLabels[b.category] || b.category;
      var li = el("li");
      var a = el("a", "aa-row");
      var n = battleNumber(b.id);
      a.href = n ? "/battle/" + n : "/arena?task=" + encodeURIComponent(b.task_id);

      var main = el("div", "aa-row-main");
      var title = el("div", "aa-row-title");
      title.appendChild(el("span", null, b.task_title));
      title.appendChild(el("span", "aa-badge " + api.getCategoryBadgeClass(category), category));
      main.appendChild(title);

      /* the vote is blind: a battle this visitor has not voted on comes without names */
      var agents = el("div", "aa-row-sub latest-agents", b.hidden ? "Agents hidden until you vote" : b.agents.join(" vs "));
      var result = el("div", "latest-result" + (b.hidden ? " is-hidden" : ""),
        b.hidden ? "Vote to reveal" : b.winner === "Tie" ? "Tie" : "Won: " + b.winner);
      var when = el("div", "latest-when tabular-nums", b.time_ago);

      a.appendChild(main);
      a.appendChild(agents);
      a.appendChild(result);
      a.appendChild(when);
      li.appendChild(a);
      latestEl.appendChild(li);
    });
  }

  /* ---------- top 5 timing tower ---------- */
  function renderTop(rows) {
    var topEl = $("topThreeList");
    if (!topEl) return;
    var leader = rows[0].elo;
    rows.slice(0, 5).forEach(function (row, idx) {
      var li = el("li");
      var wrap = el("div", "tower-row" + (idx === 0 ? " tower-leader" : ""));
      wrap.style.setProperty("--chip", row.color);

      wrap.appendChild(el("span", "tower-chip"));
      wrap.appendChild(el("span", "tower-pos", String(idx + 1)));
      var name = el("div", "tower-name", row.name);
      name.appendChild(el("span", "tower-sub", row.provider + " · " + row.winRate.toFixed(1) + "% wins · " + row.battles + " battles"));
      wrap.appendChild(name);
      wrap.appendChild(el("span", "tower-gap", idx === 0 ? "Leader" : "-" + int.format(leader - row.elo)));
      wrap.appendChild(el("span", "tower-val", int.format(row.elo)));

      li.appendChild(wrap);
      topEl.appendChild(li);
    });
  }

  function loadLists() {
    var topEl = $("topThreeList");
    var latestEl = $("latestBattlesList");
    api.showLoading(topEl, "Loading the top agents…");
    api.showLoading(latestEl, "Loading the latest battles…");
    Promise.all([api.loadLeaderboard("all"), api.fetchJson("/api/battles")]).then(function (d) {
      if (topEl) topEl.textContent = "";
      if (latestEl) latestEl.textContent = "";
      if (d[0].length) renderTop(d[0]);
      else api.showEmpty(topEl, "No agent has a rating yet.", { href: "/arena", label: "Start a battle" });
      if (d[1].battles.length) renderLatest(d[1].battles);
      else api.showEmpty(latestEl, "No battles yet. Be the first to start one.", { href: "/arena", label: "Start a battle" });
      startPreview(d[1].battles);
    }).catch(function () {
      /* one failed request must not leave the lists silently empty */
      api.showError(topEl, "Could not load the top agents.", loadLists);
      api.showError(latestEl, "Could not load the latest battles.", loadLists);
      startPreview([]);
    });
  }

  loadLists();

  /* ---------- replay preview ---------- */
  var root = $("miniReplay");
  var body = $("miniBody");
  var lanesEl = $("pvLanes");
  var pauseBtn = $("miniPause");
  var clockEl = $("pvClock");
  var taskEl = $("pvTask");
  var judge = $("miniJudge");
  var judgeText = $("miniJudgeText");
  var openLink = $("pvOpen");
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var pv = {
    ids: [],        /* battle numbers to cycle through */
    turn: 0,
    meta: null,     /* GET /api/battles/<id> body of the battle on screen */
    lanes: {},
    maxSteps: 8,
    scale: 1,
    t0: 0,
    source: null,
    timers: [],
    ticker: null,
    paused: false,
    scripted: false
  };

  var STEP_KIND = { model_call: "Model", tool_call: "Tool call", tool_result: "Result" };

  function buildLanes(labels, maxSteps) {
    lanesEl.textContent = "";
    lanesEl.style.setProperty("--n", String(labels.length));
    pv.lanes = {};
    labels.forEach(function (label) {
      var lane = el("div", "pv-lane lane-" + label.toLowerCase());
      var head = el("div", "pv-lane-head");
      head.appendChild(el("span", "lane-tag", label));
      head.appendChild(el("span", "pv-lane-name", "Agent " + label));
      var time = el("span", "pv-lane-time tabular-nums", "0.00s");
      head.appendChild(time);

      var stat = el("div", "pv-lane-stat");
      var state = el("span", "pv-state", "Grid");
      var steps = el("span", "tabular-nums", "Step 0/" + maxSteps);
      stat.appendChild(state);
      stat.appendChild(steps);

      var meter = el("div", "pv-meter");
      meter.style.setProperty("--max", String(maxSteps));
      for (var i = 0; i < maxSteps; i++) meter.appendChild(el("span"));

      var list = el("ol", "pv-steps");
      var final = el("div", "pv-final");
      final.appendChild(el("div", "pv-final-answer text-muted-custom", "No answer yet"));

      lane.appendChild(head);
      lane.appendChild(stat);
      lane.appendChild(meter);
      lane.appendChild(list);
      lane.appendChild(final);
      lanesEl.appendChild(lane);
      pv.lanes[label] = { root: lane, time: time, state: state, steps: steps, meter: meter, list: list, final: final, n: 0, running: false, ms: 0 };
    });
  }

  function setLaneState(lane, cls, text) {
    lane.root.classList.remove("is-running", "is-done", "is-error");
    if (cls) lane.root.classList.add(cls);
    lane.state.textContent = text;
  }

  function setSteps(lane, n) {
    lane.n = Math.max(lane.n, n);
    lane.steps.textContent = "Step " + lane.n + "/" + pv.maxSteps;
    Array.prototype.forEach.call(lane.meter.children, function (seg, i) {
      seg.classList.toggle("is-on", i < lane.n);
    });
  }

  function addStep(lane, ev) {
    var kind = STEP_KIND[ev.type];
    var text = ev.type === "model_call" ? (ev.text || "(straight to a tool)")
      : ev.type === "tool_call" ? ev.tool + "(" + String(ev.arguments || "").split("\n")[0] + ")"
      : String(ev.output == null ? "" : ev.output).split("\n")[0];
    var li = el("li", "pv-step" + (ev.type === "tool_call" ? " is-tool" : "") + (ev.ok === false ? " is-fail" : ""));
    li.appendChild(el("span", "pv-step-n tabular-nums", "S" + (ev.step || lane.n)));
    var right = el("div");
    right.appendChild(el("span", "pv-step-kind", ev.type === "tool_result" && ev.ok === false ? "Failed" : kind));
    right.appendChild(el("span", "pv-step-text", text));
    li.appendChild(right);
    lane.list.appendChild(li);
    while (lane.list.children.length > 12) lane.list.removeChild(lane.list.firstChild);
    /* the transcript is top-aligned, so drop the oldest steps while the newest would be cut off */
    while (lane.list.children.length > 1 && lane.list.scrollHeight > lane.list.clientHeight + 1) {
      lane.list.removeChild(lane.list.firstChild);
    }
  }

  function setFinal(lane, answer, empty) {
    lane.final.textContent = "";
    lane.final.appendChild(el("div", "pv-final-answer" + (empty ? " text-muted-custom" : ""), answer));
  }

  function fmt(ms) { return (ms / 1000).toFixed(2) + "s"; }

  function tick() {
    var v = (performance.now() - pv.t0) / pv.scale;
    clockEl.textContent = fmt(v);
    Object.keys(pv.lanes).forEach(function (label) {
      var lane = pv.lanes[label];
      if (lane.running) lane.time.textContent = fmt(v);
    });
  }

  function showVerdict(verdicts, winner) {
    var byLabel = {};
    verdicts.forEach(function (v) { byLabel[v.label] = v; });
    Object.keys(pv.lanes).forEach(function (label) {
      var lane = pv.lanes[label];
      var v = byLabel[label];
      if (!v) return;
      var score = el("div", "pv-final-score");
      score.appendChild(el("span", null, v.check_passed === false ? "Check failed" : v.check_passed ? "Check passed" : "Judge scored"));
      score.appendChild(el("strong", "tabular-nums", v.final_score.toFixed(1)));
      lane.final.appendChild(score);
      lane.root.classList.toggle("is-winner", label === winner);
    });
    judge.classList.add("is-done");
    judgeText.textContent = winner ? "Agent " + winner + " wins on correctness, speed and cost" : "No clear winner: a tie";
  }

  function handle(ev) {
    if (ev.type === "battle_started") {
      pv.scale = ev.time_scale || pv.scale;
      pv.t0 = performance.now();
      clearInterval(pv.ticker);
      pv.ticker = setInterval(tick, 60);
      return;
    }
    if (ev.type === "judging_started") {
      judgeText.textContent = "Every agent is done. Scoring the answers…";
      return;
    }
    if (ev.type === "judge_result") {
      clearInterval(pv.ticker);
      showVerdict(ev.verdicts, ev.winner_label);
      return;
    }
    if (ev.type === "battle_finished") {
      stopStream();
      schedule(function () { body.classList.add("is-fading"); }, 4200);
      schedule(nextBattle, 4700);
      return;
    }
    var lane = pv.lanes[ev.participant_label];
    if (!lane) return;
    if (ev.step) setSteps(lane, ev.step);
    if (ev.type === "agent_started") {
      lane.running = true;
      setLaneState(lane, "is-running", "Running");
    } else if (ev.type === "agent_finished" || ev.type === "agent_error") {
      lane.running = false;
      lane.time.textContent = fmt(ev.duration_ms || 0);
      if (ev.steps) setSteps(lane, ev.steps);
      if (ev.type === "agent_error") {
        setLaneState(lane, "is-error", "Error");
        setFinal(lane, ev.error || "Stopped with an error", true);
      } else if (ev.status === "limit") {
        setLaneState(lane, "is-error", "Step limit");
        setFinal(lane, "No final answer", true);
      } else {
        setLaneState(lane, "is-done", "Finished");
        setFinal(lane, ev.final_answer || "(empty answer)", !ev.final_answer);
      }
    } else {
      addStep(lane, ev);
    }
  }

  function schedule(fn, ms) {
    pv.timers.push(setTimeout(fn, ms));
  }

  function stopStream() {
    if (pv.source) { pv.source.close(); pv.source = null; }
  }

  function stopAll() {
    stopStream();
    pv.timers.forEach(clearTimeout);
    pv.timers = [];
    clearInterval(pv.ticker);
  }

  function resetView(labels, maxSteps, title) {
    pv.maxSteps = maxSteps;
    buildLanes(labels, maxSteps);
    body.classList.remove("is-fading");
    judge.classList.remove("is-done");
    judgeText.textContent = "Waiting for every agent to finish…";
    clockEl.textContent = "0.00s";
    taskEl.textContent = title;
  }

  var EVENTS = ["battle_started", "agent_started", "model_call", "tool_call", "tool_result",
    "agent_finished", "agent_error", "judging_started", "judge_result", "battle_finished"];

  function playStream(id, meta) {
    pv.meta = meta;
    var labels = meta.participants.map(function (p) { return p.label; });
    resetView(labels, meta.battle.max_steps, meta.battle.task.title);
    openLink.href = "/battle/" + id;
    openLink.classList.remove("d-none");
    pv.source = new EventSource("/api/battles/" + id + "/stream?speed=1.6");
    EVENTS.forEach(function (type) {
      pv.source.addEventListener(type, function (message) {
        var ev = JSON.parse(message.data);
        ev.type = type;
        handle(ev);
      });
    });
    pv.source.onerror = function () {
      /* the server ends the response after battle_finished; anything earlier is a real drop */
      if (!pv.source) return;
      stopAll();
      playScript();
    };
  }

  /* the finished state, drawn at once: reduced motion and the paused first frame */
  function showFinished(meta) {
    var labels = meta.participants.map(function (p) { return p.label; });
    resetView(labels, meta.battle.max_steps, meta.battle.task.title);
    meta.participants.forEach(function (p) {
      var lane = pv.lanes[p.label];
      setSteps(lane, p.steps || 0);
      lane.time.textContent = fmt(p.duration_ms || 0);
      setLaneState(lane, "is-done", "Finished");
      setFinal(lane, p.final_answer || "No final answer", !p.final_answer);
    });
    showVerdict(meta.participants.map(function (p) { return p.score; }).filter(Boolean), meta.battle.winner_label);
  }

  function nextBattle() {
    stopAll();
    if (pv.paused) return;
    if (!pv.ids.length) { playScript(); return; }
    var id = pv.ids[pv.turn % pv.ids.length];
    pv.turn += 1;
    api.fetchJson("/api/battles/" + id).then(function (meta) {
      if (pv.paused) return;
      if (reduced) { showFinished(meta); return; }
      playStream(id, meta);
    }).catch(function () {
      playScript();
    });
  }

  /* ---------- built-in script: shown when there is no saved battle to replay ---------- */
  var SCRIPT = [
    [0, { type: "battle_started", time_scale: 1 }],
    [200, { type: "agent_started", participant_label: "A" }],
    [260, { type: "agent_started", participant_label: "B" }],
    [700, { type: "model_call", participant_label: "B", step: 1, text: "About $86 a month in interest, so roughly $14,688 left." }],
    [1300, { type: "model_call", participant_label: "A", step: 1, text: "Simulate the 24 payments month by month instead of estimating." }],
    [1900, { type: "tool_call", participant_label: "A", step: 2, tool: "python_exec", arguments: "balance = 20000\nfor m in range(24): ..." }],
    [2500, { type: "agent_finished", participant_label: "B", step: 2, steps: 2, final_answer: "$14,688.00", duration_ms: 2500 }],
    [3300, { type: "tool_result", participant_label: "A", step: 2, tool: "python_exec", ok: true, output: "14074.56" }],
    [4300, { type: "agent_finished", participant_label: "A", step: 3, steps: 3, final_answer: "$14,074.56", duration_ms: 4300 }],
    [4700, { type: "judging_started" }],
    [5500, { type: "judge_result", winner_label: "A", verdicts: [
      { label: "A", check_passed: true, final_score: 98.0 },
      { label: "B", check_passed: false, final_score: 0.0 }
    ] }],
    [5600, { type: "battle_finished" }]
  ];

  function playScript() {
    stopAll();
    pv.scripted = true;
    resetView(["A", "B"], 8, "Compound interest and early payoff");
    openLink.classList.add("d-none");
    if (reduced) {
      SCRIPT.forEach(function (s) { if (s[1].type !== "battle_finished") handle(s[1]); });
      clearInterval(pv.ticker);
      return;
    }
    SCRIPT.forEach(function (s) {
      schedule(function () { handle(s[1]); }, s[0]);
    });
  }

  function setPaused(value) {
    pv.paused = value;
    root.classList.toggle("is-paused", value);
    /* the label flips, so no aria-pressed (both together would read as "Play preview, pressed") */
    pauseBtn.setAttribute("aria-label", value ? "Play preview" : "Pause preview");
    pauseBtn.firstElementChild.className = value ? "bi bi-play-fill" : "bi bi-pause-fill";
    if (value) {
      stopAll();
    } else {
      pv.turn = Math.max(0, pv.turn - 1);  /* play restarts the battle that was on screen */
      if (pv.scripted && !pv.ids.length) playScript(); else nextBattle();
    }
  }

  var started = false;

  function startPreview(battles) {
    if (!root || started) return;
    started = true;
    pv.ids = battles.slice(0, 3).map(function (b) { return battleNumber(b.id); }).filter(Boolean);
    if (reduced) {
      pauseBtn.classList.add("d-none");
      root.classList.add("is-paused");
    } else {
      pauseBtn.addEventListener("click", function () { setPaused(!pv.paused); });
      /* a hidden tab does not need a running stream */
      document.addEventListener("visibilitychange", function () {
        if (document.hidden && !pv.paused) { stopAll(); root.dataset.hiddenStop = "1"; }
        else if (!document.hidden && root.dataset.hiddenStop) { delete root.dataset.hiddenStop; pv.turn = Math.max(0, pv.turn - 1); nextBattle(); }
      });
    }
    nextBattle();
  }
})();
