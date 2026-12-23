/* AgentArena — home page (index.html, T-508, S-08).

   One job: start a battle. A one-click Quick battle (random task, four different agents,
   blind) with a short "grid draw" before the battle page, beside it the race tower of a real
   finished battle with a full grid that plays once, then the standings and the latest battles.
   Data comes from /api/stats, /api/leaderboard, /api/leaderboard/matrix, /api/battles,
   /api/battles/history and /api/battles/<id>. With reduced motion nothing moves: the replay shows its finished state. */
(function () {
  "use strict";

  var api = window.AgentArena;
  var int = new Intl.NumberFormat("en-US");
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

  /* ---------- pure helpers (run in Node by tests/test_home_wow.py) ---------- */

  /* Quick battle: a task and up to four different enabled agents, in random lanes; the mock
     agents stay out while at least two others are enabled. The task comes from the curated
     catalog (never a visitor's task, S-03) and has an automatic check, and tasks seen
     in the latest battles are skipped while there is another choice, so two quick battles
     in a row differ. */
  function pickQuickBattle(tasks, agents, recentTaskIds, rand) {
    var r = rand || Math.random;
    var pool = agents.filter(function (a) { return a.enabled !== false; }).slice();
    var named = pool.filter(function (a) { return String(a.provider).toLowerCase() !== "mock"; });
    if (named.length >= 2) pool = named;
    /* recorded agents replay real runs and race only each other, on tasks all of them ran */
    var recorded = pool.filter(function (a) { return a.recorded; });
    if (recorded.length >= 4) {
      pool = recorded;
      tasks = tasks.filter(function (t) {
        return recorded.every(function (a) { return (a.recordedTasks || a.recorded_tasks || []).indexOf(t.id) !== -1; });
      });
    } else {
      pool = pool.filter(function (a) { return !a.recorded; });
    }
    if (pool.length < 2) return null;
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    var recent = {};
    (recentTaskIds || []).forEach(function (id) { recent[String(id)] = true; });
    var curated = tasks.filter(function (t) { return !t.submitted; });
    var checked = curated.filter(function (t) { return (t.checkType || t.check_type) !== "judge only" && t.check_type !== "judge_only"; });
    if (checked.length) curated = checked;
    var fresh = curated.filter(function (t) { return !recent[String(t.id)]; });
    var from = fresh.length ? fresh : curated;
    var task = from[Math.floor(r() * from.length)];
    if (!task) return null;
    return { task: task, agents: pool.slice(0, 4), poolSize: pool.length };
  }

  /* The pair of agents whose head-to-head votes are closest to even. Pairs that met twice or
     more come first; then the smaller gap between wins and losses; then more meetings. */
  function closestRivalry(matrix) {
    var best = null;
    var agents = (matrix && matrix.agents) || [];
    var cells = (matrix && matrix.cells) || [];
    for (var i = 0; i < agents.length; i++) {
      for (var j = i + 1; j < agents.length; j++) {
        var c = cells[i] && cells[i][j];
        if (!c || !c.games) continue;
        var key = [c.games >= 2 ? 0 : 1, Math.abs(c.wins - c.losses) / c.games, -c.games];
        if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] ||
            (key[1] === best.key[1] && key[2] < best.key[2])))) {
          best = { key: key, a: agents[i], b: agents[j], aWins: c.wins, bWins: c.losses, ties: c.ties, games: c.games };
        }
      }
    }
    if (best) delete best.key;
    return best;
  }

  /* Live running order of the preview lanes: finished lanes by finish time, then running
     lanes by steps done, then lanes that stopped on an error or the step limit. */
  function raceOrder(lanes) {
    function rank(l) { return l.state === "done" ? 0 : l.state === "out" ? 2 : 1; }
    return lanes.slice().sort(function (x, y) {
      var d = rank(x) - rank(y);
      if (d) return d;
      if (x.state === "done") return x.ms - y.ms;
      if (y.n !== x.n) return y.n - x.n;
      return x.label < y.label ? -1 : 1;
    }).map(function (l) { return l.label; });
  }

  /* The battle the home page replays, from the history (newest first): the most lanes, then
     the newest, among results this visitor may already see (public, or their own vote), so the
     replay gives away no blind battle's verdict. With none of those, any finished battle. */
  function pickReplay(battles) {
    battles = battles.filter(function (b) { return !b.recorded; }); /* shown as "Scripted demo" here */
    var open = battles.filter(function (b) { return b.mode === "side" || b.voted; });
    return (open.length ? open : battles).reduce(function (best, b) {
      return !best || b.participants.length > best.participants.length ? b : best;
    }, null);
  }

  /* race clock: 7421 ms -> "00:07.42" */
  function fmtClock(ms) {
    var cs = Math.max(0, Math.floor(ms / 10));
    var m = Math.floor(cs / 6000);
    var sec = Math.floor(cs / 100) % 60;
    var hund = cs % 100;
    return (m < 10 ? "0" : "") + m + ":" + (sec < 10 ? "0" : "") + sec + "." + (hund < 10 ? "0" : "") + hund;
  }

  /* ---------- hero: one line of facts, and the lane count of the headline ---------- */
  var COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four"];

  /* the hero count is the number of lanes in the replay on screen, so the headline never
     claims four agents over a three-lane race */
  function renderHeroLanes(laneCount) {
    var hero = $("heroLaneCount");
    if (hero && laneCount >= 2) hero.textContent = COUNT_WORDS[Math.min(4, laneCount)];
  }

  function plural(n, word) { return int.format(n) + " " + word + (n === 1 ? "" : "s"); }

  /* a line of colour, not a dashboard: if /api/stats fails the page simply leaves it out */
  function loadFacts() {
    var line = $("heroFacts");
    api.fetchJson("/api/stats").then(function (body) {
      var s = body.stats;
      line.textContent = plural(s.battles, "battle") + ", " + plural(s.votes, "blind vote");
    }).catch(function () { line.textContent = ""; });
  }

  /* ---------- standings: podium, how settled first place is, closest rivalry ---------- */
  function agentLink(name, id, cls) {
    var a = el("a", cls, name);
    a.href = id ? "/agents/" + id : "/leaderboard";
    return a;
  }

  function renderPodium(rows) {
    var list = $("podium");
    list.textContent = "";
    rows.slice(0, 3).forEach(function (r, i) {
      var li = el("li", "podium-step podium-p" + (i + 1));
      li.style.setProperty("--chip", r.color);
      li.appendChild(agentLink(r.name, r.agentId, "podium-name"));
      li.appendChild(el("span", "podium-elo aa-data", int.format(r.elo)));
      var block = el("div", "podium-block");
      block.appendChild(el("span", "visually-hidden", "Elo, place "));
      block.appendChild(el("span", "podium-pos", String(i + 1)));
      li.appendChild(block);
      list.appendChild(li);
    });
  }

  function renderLeaderNote(rows) {
    var box = $("leaderNote");
    box.textContent = "";
    var first = rows[0];
    var second = rows[1];
    if (!second) return;
    var gap = first.elo - second.elo;
    var lead = gap <= 0 ? first.name + " and " + second.name + " are level on Elo."
      : first.name + " leads " + second.name + " by " + int.format(gap) + " Elo.";
    box.appendChild(el("p", "standings-lead", lead));
    if (first.rankLow != null && first.rankHigh != null && first.rankHigh > first.rankLow) {
      box.appendChild(el("p", "standings-sub", "First place is not settled: with 95% confidence, " +
        first.name + " could rank anywhere from " + first.rankLow + " to " + first.rankHigh + "."));
    }
    if (first.agentId && second.agentId) {
      var link = el("a", "btn btn-outline-secondary standings-compare", "Compare the top two");
      link.href = "/compare?agents=" + first.agentId + "," + second.agentId;
      box.appendChild(link);
    }
  }

  function renderRival(rival) {
    var box = $("rivalLine");
    box.textContent = "";
    if (!rival) return;
    box.appendChild(el("span", "aa-label", "Closest rivalry"));
    var line = el("p", "rival-line");
    [[rival.a, rival.aWins], [rival.b, rival.bWins]].forEach(function (side, i) {
      if (i) line.appendChild(el("span", "rival-score aa-data", rival.aWins + " : " + rival.bWins));
      var who = el("span", "rival-side");
      var dot = el("span", "aa-dot");
      dot.style.setProperty("--chip", side[0].color);
      dot.setAttribute("aria-hidden", "true");
      who.appendChild(dot);
      who.appendChild(agentLink(side[0].display_name, side[0].agent_id, "rival-name"));
      line.appendChild(who);
    });
    box.appendChild(line);
    var note = plural(rival.games, "blind vote");
    if (rival.ties) note += ", " + plural(rival.ties, "tie");
    box.appendChild(el("p", "standings-sub", note));
  }

  function loadStandings() {
    var list = $("podium");
    $("leaderNote").textContent = "";
    $("rivalLine").textContent = "";
    api.showLoading(list, "Loading the top agents…");
    api.loadLeaderboard("all").then(function (rows) {
      if (!rows.length) {
        api.showEmpty(list, "No agent has a rating yet.", { href: "/arena", label: "Start a battle" });
        return;
      }
      renderPodium(rows);
      renderLeaderNote(rows);
      /* the rivalry line is an extra: without the matrix the standings are still whole */
      api.fetchJson("/api/leaderboard/matrix").then(function (matrix) {
        renderRival(closestRivalry(matrix));
      }).catch(function () {});
    }).catch(function () {
      api.showError(list, "Could not load the top agents.", loadStandings);
    });
  }

  /* ---------- latest battles: each row opens that battle ---------- */
  var recentTaskIds = [];

  function renderLatest(battles) {
    var latestEl = $("latestBattlesList");
    latestEl.textContent = "";
    battles.slice(0, 4).forEach(function (b) {
      var li = el("li");
      var a = el("a", "aa-row latest-row");
      var n = battleNumber(b.id);
      a.href = n ? "/battle/" + n : "/arena?task=" + encodeURIComponent(b.task_id);
      a.appendChild(el("span", "latest-title", b.task_title));
      /* the vote is blind: a battle this visitor has not voted on comes without names */
      a.appendChild(el("span", "latest-result" + (b.hidden ? " is-hidden" : ""),
        b.hidden ? "Vote to reveal" : b.winner === "Tie" ? "No clear winner" : "Judge\u2019s pick: " + b.winner));
      a.appendChild(el("span", "latest-when tabular-nums", b.time_ago));
      li.appendChild(a);
      latestEl.appendChild(li);
    });
  }

  function loadBattles() {
    var latestEl = $("latestBattlesList");
    api.showLoading(latestEl, "Loading the latest battles…");
    api.fetchJson("/api/battles").then(function (body) {
      var battles = body.battles;
      recentTaskIds = battles.slice(0, 6).map(function (b) { return b.task_id; });
      if (battles.length) renderLatest(battles);
      else api.showEmpty(latestEl, "No battles yet. Be the first to start one.", { href: "/arena", label: "Start a battle" });
    }).catch(function () {
      api.showError(latestEl, "Could not load the latest battles.", loadBattles);
    });
  }

  function loadAll() {
    loadFacts();
    loadStandings();
    loadBattles();
    loadPreview();
  }

  /* ---------- Quick battle: draw a grid, seat the agents, then hand over to the battle
     page, whose start lights (S-10) are the one start sequence (R-05) ---------- */
  var SLOW_MS = 8000;
  var qbBtn = $("quickBattle");
  var overlay = $("qbOverlay");
  var qb = { busy: false, slow: false, run: 0, target: null, ready: false, timers: [], opener: null };

  function qbSet(id, text) { var n = $(id); if (n) n.textContent = text; }

  function qbGo() {
    if (qb.target && qb.ready) window.location.href = qb.target;
  }

  function qbReset() {
    qb.timers.forEach(clearTimeout);
    qb.timers = [];
    qb.run += 1;  /* a late answer of a cancelled draw is ignored */
    qb.busy = false;
    qb.slow = false;
    qb.target = null;
    qb.ready = false;
    if (overlay) { overlay.hidden = true; overlay.classList.remove("is-go"); }
    document.body.classList.remove("qb-locked");
    if (qbBtn) qbBtn.disabled = false;
  }

  function qbClose() {
    var back = qb.opener;
    qbReset();
    if (back && back.focus) back.focus();
  }

  /* a car seen from above, nose up; its colour is the lane's (home-wow.css) */
  var CAR_PARTS = [
    ["qb-car-tyre", 2, 24, 13, 26], ["qb-car-tyre", 49, 24, 13, 26],
    ["qb-car-tyre", 0, 92, 16, 32], ["qb-car-tyre", 48, 92, 16, 32],
    ["qb-car-wing", 6, 8, 52, 8], ["qb-car-wing", 8, 128, 48, 10]
  ];

  function carShape() {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 64 142");
    svg.setAttribute("class", "qb-car");
    CAR_PARTS.forEach(function (p) {
      var rect = document.createElementNS(NS, "rect");
      rect.setAttribute("class", p[0]);
      ["x", "y", "width", "height"].forEach(function (name, k) { rect.setAttribute(name, p[k + 1]); });
      rect.setAttribute("rx", "3");
      svg.appendChild(rect);
    });
    var body = document.createElementNS(NS, "path");
    body.setAttribute("class", "qb-car-body");
    body.setAttribute("d", "M28 6h8l4 34 9 18 3 26-5 12-3 32H20l-3-32-5-12 3-26 9-18z");
    svg.appendChild(body);
    return svg;
  }

  function showGrid(pick) {
    var grid = $("qbGrid");
    grid.textContent = "";
    pick.agents.forEach(function (a, i) {
      var label = "ABCD".charAt(i);
      var li = el("li", "qb-slot lane-" + label.toLowerCase());
      li.style.setProperty("--i", String(i));
      var car = el("span", "qb-bay");
      car.appendChild(carShape());
      car.appendChild(el("span", "lane-tag", label));
      li.appendChild(car);
      li.appendChild(el("span", "qb-slot-name", "Agent " + label));
      var seal = el("span", "qb-seal", "Sealed");
      seal.insertBefore(el("i", "bi bi-lock-fill"), seal.firstChild);
      li.appendChild(seal);
      grid.appendChild(li);
    });
    var cat = api.categoryLabels[pick.task.categoryKey] || pick.task.category;
    qbSet("qbTitle", pick.task.title);
    qbSet("qbMeta", cat + ", " + pick.task.difficulty.toLowerCase());
  }

  function runSequence() {
    if (reduced) { qb.ready = true; qbSet("qbStatus", "Starting the battle…"); return; }
    qbSet("qbStatus", "Agents to the grid");
    qb.timers.push(setTimeout(function () {
      overlay.classList.add("is-go");
      qbSet("qbStatus", "Grid set. To the start line.");
      qb.ready = true;
      qbGo();
    }, 2000));
  }

  function quickBattle() {
    if (qb.busy || !overlay) return;
    qb.busy = true;
    qb.opener = document.activeElement;
    var run = ++qb.run;
    if (qbBtn) qbBtn.disabled = true;
    qbSet("qbTitle", "Drawing the grid…");
    qbSet("qbMeta", "");
    qbSet("qbStatus", "Picking a task and the agents");
    qbSet("qbSkipText", "Skip to the battle");
    $("qbGrid").textContent = "";
    overlay.hidden = false;
    document.body.classList.add("qb-locked");
    $("qbSkip").focus();

    /* a server that does not answer must not trap the visitor behind the overlay */
    qb.timers.push(setTimeout(function () {
      if (qb.target) return;
      qb.slow = true;
      qbSet("qbStatus", "The server is slow. Still waiting…");
      qbSet("qbSkipText", "Cancel");
    }, SLOW_MS));

    Promise.all([api.loadTasks(), api.loadAgents()]).then(function (d) {
      if (run !== qb.run) return null;
      var pick = pickQuickBattle(d[0], d[1], recentTaskIds, Math.random);
      if (!pick) throw new Error("A battle needs a task and at least two enabled agents.");
      showGrid(pick);
      runSequence();
      return api.fetchJson("/api/battles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task_id: pick.task.id,
          agent_ids: pick.agents.map(function (a) { return a.id; }),
          mode: "blind"
        })
      });
    }).then(function (body) {
      if (run !== qb.run || !body) return;
      qb.target = "/battle/" + body.battle_id;
      qbGo();
    }).catch(function (err) {
      if (run !== qb.run) return;
      qbClose();
      /* a dropped connection has no message a visitor can use */
      if (err.name === "TypeError") err = new Error("Could not reach the server. Try again.");
      api.showToast(err.message || "Could not start the battle.", "danger");
    });
  }

  /* skip the draw; once the server is slow the same button gives up instead */
  function qbSkip() {
    if (!qb.busy) return;
    if (qb.slow && !qb.target) { qbClose(); return; }
    qb.ready = true;
    qbSet("qbStatus", "Starting the battle…");
    qbGo();
  }

  if (qbBtn) qbBtn.addEventListener("click", quickBattle);
  if (overlay) $("qbSkip").addEventListener("click", qbSkip);
  document.addEventListener("keydown", function (e) {
    if (qb.busy) {
      /* on the document: a click on the backdrop takes the focus out of the dialog */
      if (e.key === "Escape") { e.preventDefault(); qbSkip(); }
      if (e.key === "Tab") { e.preventDefault(); $("qbSkip").focus(); }  /* one control: keep focus inside */
      return;
    }
    /* Q starts a quick battle from anywhere on the page, unless the visitor is typing */
    if ((e.key !== "q" && e.key !== "Q") || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    quickBattle();
  });
  /* back from the battle page can restore this page from the bfcache: close the overlay and
     read the arena again, so a battle just voted on no longer says "Vote to reveal" */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) { qbReset(); loadAll(); }
  });

  /* ---------- replay: the race tower of one real battle, played once ---------- */
  var raceEl = $("pvRace");
  var clockEl = $("pvClock");
  var taskEl = $("pvTask");
  var toggleBtn = $("pvToggle");
  var judge = $("miniJudge");
  var judgeText = $("miniJudgeText");
  var openLink = $("pvOpen");

  var pv = {
    meta: null,     /* GET /api/battles/<id> body of the battle on screen */
    lanes: {},
    maxSteps: 8,
    scale: 1,
    t0: 0,
    source: null,
    timer: null,
    run: 0
  };

  /* one row per lane: the car moves one notch per step and crosses the chequered line when
     the agent finishes; rows re-order by the live running order */
  function buildRace(labels, maxSteps) {
    raceEl.textContent = "";
    raceEl.style.setProperty("--rows", String(labels.length));
    var head = el("li", "rs-head");
    head.appendChild(el("span", "aa-label rs-head-time", "Time"));
    head.appendChild(el("span", "aa-label rs-head-score", "Score"));
    raceEl.appendChild(head);
    pv.lanes = {};
    scene({ reset: true, labels: labels });
    labels.forEach(function (label, i) {
      var row = el("li", "rs-row lane-" + label.toLowerCase());
      row.style.setProperty("--pos", String(i));
      var pos = el("span", "rs-pos", "P" + (i + 1));
      row.appendChild(pos);
      row.appendChild(el("span", "lane-tag", label));
      var track = el("div", "rs-track");
      track.style.setProperty("--max", String(maxSteps));
      track.appendChild(el("span", "rs-fill"));
      track.appendChild(el("span", "rs-car"));
      row.appendChild(track);
      var time = el("span", "rs-time tabular-nums", "\u2013");
      row.appendChild(time);
      var score = el("span", "rs-score tabular-nums", "\u2013");
      row.appendChild(score);
      raceEl.appendChild(row);
      pv.lanes[label] = { label: label, row: row, pos: pos, track: track, time: time, score: score,
        n: 0, running: false, ms: 0, done: false, out: false };
    });
  }

  /* the circuit behind the hero (home-scene.js) follows the same replay */
  function scene(detail) {
    document.dispatchEvent(new CustomEvent("aa:replay", { detail: detail }));
  }

  function setProgress(lane, p) {
    var q = Math.max(0, Math.min(1, p));
    lane.track.style.setProperty("--p", String(q));
    scene({ label: lane.label, p: q });
  }

  /* A row that changes place takes it at once and fades in from the side it came from, so two
     rows are never drawn over each other. */
  function moveRow(row, i) {
    var was = Number(row.style.getPropertyValue("--pos"));
    if (was === i) return;
    row.style.setProperty("--pos", String(i));
    if (!reduced && row.animate) {
      row.animate([{ opacity: 0.35, translate: "0 " + (was > i ? 14 : -14) + "px" }, { opacity: 1, translate: "0 0" }],
        { duration: 320, easing: "ease-out" });
    }
  }

  function reorder() {
    var labels = Object.keys(pv.lanes);
    var order = raceOrder(labels.map(function (label) {
      var l = pv.lanes[label];
      return { label: label, state: l.out ? "out" : l.done ? "done" : "run", n: l.n, ms: l.ms };
    }));
    order.forEach(function (label, i) {
      var l = pv.lanes[label];
      moveRow(l.row, i);
      l.pos.textContent = l.out ? "OUT" : "P" + (i + 1);
      l.row.classList.toggle("is-p1", i === 0 && !l.out);
    });
  }

  function setLaneState(lane, cls) {
    lane.row.classList.remove("is-running", "is-done", "is-error");
    lane.row.classList.add(cls);
    lane.done = cls === "is-done";
    lane.out = cls === "is-error";
    if (lane.done) setProgress(lane, 1);
    reorder();
  }

  function setSteps(lane, n) {
    lane.n = Math.max(lane.n, n);
    /* a running car never reaches the line on steps alone: only a final answer crosses it */
    if (!lane.done) setProgress(lane, Math.min(lane.n / pv.maxSteps, 0.92));
    reorder();
  }

  function fmt(ms) { return (ms / 1000).toFixed(2) + "s"; }

  function setTime(lane, ms) {
    lane.ms = ms;
    lane.time.textContent = fmt(ms);
  }

  function tick() {
    var v = (performance.now() - pv.t0) / pv.scale;
    clockEl.textContent = fmtClock(v);
    Object.keys(pv.lanes).forEach(function (label) {
      var lane = pv.lanes[label];
      if (lane.running) lane.time.textContent = fmt(v);
    });
  }

  function stopClock() {
    var longest = 0;
    Object.keys(pv.lanes).forEach(function (label) { longest = Math.max(longest, pv.lanes[label].ms); });
    /* rounded like the lane times, so the slowest lane and the clock agree */
    clockEl.textContent = fmtClock(Math.round(longest / 10) * 10);
  }

  /* after the judge the tower is the classification: order by final score, and a lane whose
     answer failed the check is disqualified however fast it finished */
  function showVerdict(verdicts, winner) {
    var byLabel = {};
    verdicts.forEach(function (v) { byLabel[v.label] = v; });
    var labels = Object.keys(pv.lanes).filter(function (l) { return byLabel[l]; });
    labels.sort(function (x, y) { return byLabel[y].final_score - byLabel[x].final_score || (x < y ? -1 : 1); });
    labels.forEach(function (label, i) {
      var lane = pv.lanes[label];
      var dsq = byLabel[label].check_passed === false;
      moveRow(lane.row, i);
      lane.row.classList.toggle("is-dsq", dsq);
      lane.row.classList.toggle("is-p1", i === 0 && !dsq);
      lane.row.classList.toggle("is-winner", label === winner);
      lane.pos.textContent = dsq ? "DSQ" : "P" + (i + 1);
      lane.score.textContent = byLabel[label].final_score.toFixed(1);
    });
    judge.classList.add("is-done");
    judgeText.textContent = winner ? "Judge\u2019s pick: Agent " + winner : "No clear winner";
  }

  function handle(ev) {
    if (ev.type === "battle_started") {
      pv.scale = ev.time_scale || pv.scale;
      pv.t0 = performance.now();
      clearInterval(pv.timer);
      pv.timer = setInterval(tick, 60);
      return;
    }
    if (ev.type === "judging_started") {
      judgeText.textContent = "Every agent is done. Scoring the answers…";
      return;
    }
    if (ev.type === "judge_result") {
      clearInterval(pv.timer);
      stopClock();  /* the race ended at the last lane, not at the judge */
      showVerdict(ev.verdicts, ev.winner_label);
      return;
    }
    if (ev.type === "battle_finished") {
      stopStream();
      setToggle("again");
      return;
    }
    var lane = pv.lanes[ev.participant_label];
    if (!lane) return;
    if (ev.step) setSteps(lane, ev.step);
    if (ev.type === "agent_started") {
      lane.running = true;
      setLaneState(lane, "is-running");
    } else if (ev.type === "agent_finished" || ev.type === "agent_error") {
      lane.running = false;
      setTime(lane, ev.duration_ms || 0);
      if (ev.steps) setSteps(lane, ev.steps);
      setLaneState(lane, ev.type === "agent_error" || ev.status === "limit" ? "is-error" : "is-done");
    }
  }

  function stopStream() {
    if (pv.source) { pv.source.close(); pv.source = null; }
    clearInterval(pv.timer);
  }

  function resetView(meta) {
    var labels = meta.participants.map(function (p) { return p.label; });
    renderHeroLanes(labels.length);
    pv.maxSteps = meta.battle.max_steps;
    showTower(true);
    buildRace(labels, pv.maxSteps);
    judge.classList.remove("is-done");
    judgeText.textContent = "Waiting for every agent to finish…";
    clockEl.textContent = fmtClock(0);
    taskEl.textContent = meta.battle.task.title;
    openLink.href = "/battle/" + meta.battle.id;
    openLink.classList.remove("d-none");
  }

  var EVENTS = ["battle_started", "agent_started", "model_call", "tool_call", "tool_result",
    "agent_finished", "agent_error", "judging_started", "judge_result", "battle_finished"];

  function playStream(meta) {
    stopStream();
    resetView(meta);
    setToggle("skip");
    pv.source = new EventSource("/api/battles/" + meta.battle.id + "/stream?speed=1.6");
    EVENTS.forEach(function (type) {
      pv.source.addEventListener(type, function (message) {
        var ev = JSON.parse(message.data);
        ev.type = type;
        handle(ev);
      });
    });
    pv.source.onerror = function () {
      /* the server ends the response after battle_finished; anything earlier is a real drop,
         and the saved result is already here */
      if (pv.source) showFinished(meta);
    };
  }

  /* the finished state, drawn at once: reduced motion, "skip" and a dropped stream */
  function showFinished(meta) {
    stopStream();
    resetView(meta);
    meta.participants.forEach(function (p) {
      var lane = pv.lanes[p.label];
      setSteps(lane, p.steps || 0);
      setTime(lane, p.duration_ms || 0);
      setLaneState(lane, p.status === "done" ? "is-done" : "is-error");
    });
    stopClock();
    showVerdict(meta.participants.map(function (p) { return p.score; }).filter(Boolean), meta.battle.winner_label);
    setToggle(reduced ? null : "again");
  }

  /* one control: skip to the result while it runs, replay it once it rests (WCAG 2.2.2) */
  function setToggle(mode) {
    toggleBtn.hidden = !mode;
    if (!mode) return;
    toggleBtn.dataset.mode = mode;
    toggleBtn.setAttribute("aria-label", mode === "skip" ? "Skip to the result" : "Play the replay again");
    toggleBtn.firstElementChild.className = mode === "skip" ? "bi bi-skip-end-fill" : "bi bi-arrow-repeat";
  }

  toggleBtn.addEventListener("click", function () {
    if (!pv.meta) return;
    if (toggleBtn.dataset.mode === "skip") showFinished(pv.meta);
    else playStream(pv.meta);
  });

  function showTower(on) {
    $("miniBody").hidden = !on;
    clockEl.hidden = !on;
  }

  /* no battle to show: say so instead of inventing a race */
  function previewNote(title, text) {
    stopStream();
    showTower(false);
    pv.meta = null;
    taskEl.textContent = title;
    judgeText.textContent = text;
    openLink.classList.add("d-none");
    setToggle(null);
  }

  function loadPreview() {
    var run = ++pv.run;
    api.fetchJson("/api/battles/history?status=finished&limit=100").then(function (page) {
      var best = pickReplay(page.battles);
      return best && api.fetchJson("/api/battles/" + best.id);
    }).then(function (meta) {
      if (run !== pv.run) return;
      if (!meta) {
        previewNote("No battle to replay yet", "Start one with Quick battle.");
        return;
      }
      pv.meta = meta;
      if (reduced) showFinished(meta);
      else playStream(meta);
    }).catch(function () {
      if (run === pv.run) previewNote("No replay right now", "The arena did not answer.");
    });
  }

  loadAll();
})();
