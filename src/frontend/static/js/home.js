/* AgentArena — home page (index.html, T-508, S-08).

   The first ten seconds: a broadcast ticker of real arena stats, a one-click Quick battle
   (random task, four different agents, blind) with a short "grid draw" before the battle
   page, a replay of a real recent battle as the hero (race strip, race clock, lanes), today's
   champion, podium and closest rivalry, and the latest battles with "Run this task".
   Data comes from /api/stats, /api/leaderboard, /api/leaderboard/matrix, /api/battles and
   /api/battles/<id>. With reduced motion nothing moves: numbers show their final value, the
   ticker is a static strip and the preview shows a finished battle. */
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

  /* Quick battle: a task and up to four different enabled agents, in random lanes.
     A fixed taskId (Run this task) wins; otherwise the task comes from the curated catalog
     (never a visitor's task, S-03), and tasks seen in the latest battles are skipped while
     there is another choice, so two quick battles in a row differ. */
  function pickQuickBattle(tasks, agents, recentTaskIds, taskId, rand) {
    var r = rand || Math.random;
    var pool = agents.filter(function (a) { return a.enabled !== false; }).slice();
    if (pool.length < 2) return null;
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    var task = null;
    if (taskId != null) {
      task = tasks.filter(function (t) { return String(t.id) === String(taskId); })[0] || null;
    } else {
      var recent = {};
      (recentTaskIds || []).forEach(function (id) { recent[String(id)] = true; });
      var curated = tasks.filter(function (t) { return !t.submitted; });
      var fresh = curated.filter(function (t) { return !recent[String(t.id)]; });
      var from = fresh.length ? fresh : curated;
      task = from[Math.floor(r() * from.length)];
    }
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

  /* Fastest correct answer among battle states: the time and the task, never the agent,
     so a blind battle stays blind. */
  function fastestSolve(metas) {
    var best = null;
    metas.forEach(function (m) {
      if (!m || !m.battle) return;
      (m.participants || []).forEach(function (p) {
        if (!p.score || p.score.check_passed !== true || !p.duration_ms) return;
        if (!best || p.duration_ms < best.ms) best = { ms: p.duration_ms, title: m.battle.task.title, id: m.battle.id };
      });
    });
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

  /* race clock: 7421 ms -> "00:07.42" */
  function fmtClock(ms) {
    var cs = Math.max(0, Math.floor(ms / 10));
    var m = Math.floor(cs / 6000);
    var sec = Math.floor(cs / 100) % 60;
    var hund = cs % 100;
    return (m < 10 ? "0" : "") + m + ":" + (sec < 10 ? "0" : "") + sec + "." + (hund < 10 ? "0" : "") + hund;
  }

  /* ---------- count-up numbers ---------- */
  function countUp(node, value, format, delay) {
    var f = format || function (v) { return int.format(Math.round(v)); };
    if (reduced || !window.requestAnimationFrame || !value) { node.textContent = f(value); return; }
    var dur = 900;
    var start = null;
    node.textContent = f(0);
    function frame(now) {
      if (start === null) start = now + (delay || 0);
      var t = Math.min(1, Math.max(0, (now - start) / dur));
      node.textContent = f(value * (1 - Math.pow(1 - t, 3)));
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ---------- hero facts: from GET /api/stats (T-312-b) ---------- */
  var FACTS = [["battles", "battles run"], ["votes", "votes cast"], ["tasks", "tasks"], ["agents", "agents"],
    ["categories", "categories"], ["tools", "tools"]];

  /* a quick battle seats up to four agents; the hero and its note say how many the catalog
     actually has (never "four" with only two or three enabled) */
  var COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four"];
  function renderLaneCount(agentCount) {
    if (agentCount == null || agentCount < 2) return;
    var word = COUNT_WORDS[Math.min(4, agentCount)];
    var note = $("qbNoteCount");
    if (note) note.textContent = word.toLowerCase();
  }

  /* the hero count is the number of lanes in the replay on screen, so the headline never
     claims four agents over a three-lane race */
  function renderHeroLanes(laneCount) {
    var hero = $("heroLaneCount");
    if (hero && laneCount >= 2) hero.textContent = COUNT_WORDS[Math.min(4, laneCount)];
  }

  function renderFacts(facts) {
    renderLaneCount(facts.agents);
    var factsEl = $("heroFacts");
    if (!factsEl) return;
    factsEl.textContent = "";
    FACTS.filter(function (f) { return facts[f[0]] != null; }).slice(0, 4).forEach(function (f, i) {
      var li = el("li");
      var num = el("strong");
      li.appendChild(num);
      li.appendChild(document.createTextNode(" " + f[1]));
      factsEl.appendChild(li);
      countUp(num, facts[f[0]], null, i * 80);
    });
  }

  /* The old way, kept as the fallback: count the same numbers from the catalog lists */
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
  var statsReady = api.fetchJson("/api/stats").then(function (body) {
    renderFacts(body.stats);
    return body.stats;
  }).catch(function () {
    return Promise.all([api.loadTasks(), api.loadAgents()]).then(function (d) {
      renderFacts(countFacts(d[0], d[1]));
      return null;
    });
  }).catch(function () {
    /* both failed: leave the facts out, the lists below already show the error */
    return null;
  });

  /* ---------- broadcast ticker ---------- */
  var tickerEl = $("ticker");
  var trackEl = $("tickerTrack");
  var tickerPause = $("tickerPause");

  /* [label, value, count, format, sub] per item; only items with data make the feed */
  function tickerItems(d) {
    var items = [];
    var s = d.stats || {};
    if (s.battles != null) items.push(["Battles run", null, s.battles]);
    if (s.votes != null) items.push(["Blind votes", null, s.votes]);
    var lead = d.rows && d.rows[0];
    if (lead) items.push(["Leader", lead.name, lead.elo, null, "Elo"]);
    if (d.rival) {
      items.push(["Closest rivalry", d.rival.a.display_name + " " + d.rival.aWins + "–" + d.rival.bWins + " " + d.rival.b.display_name]);
    }
    if (d.fastest) {
      items.push(["Fastest solve", null, d.fastest.ms / 1000, function (v) { return v.toFixed(2) + "s"; }, d.fastest.title]);
    }
    var rows = (d.rows || []).filter(function (r) { return r.battles >= 10; });
    if (rows.length) {
      var wr = rows.slice().sort(function (a, b) { return b.winRate - a.winRate; })[0];
      items.push(["Best win rate", wr.name, wr.winRate, function (v) { return v.toFixed(1) + "%"; }]);
      var fast = rows.slice().sort(function (a, b) { return a.avgTime - b.avgTime; })[0];
      items.push(["Quickest on average", fast.name, fast.avgTime, function (v) { return v.toFixed(1) + "s"; }]);
    }
    if (s.enabled_agents != null) items.push(["Agents on the grid", null, s.enabled_agents]);
    if (s.tasks != null) items.push(["Tasks", null, s.tasks]);
    return items;
  }

  function buildTickerCopy(items, hidden) {
    var copy = el("div", "tk-copy");
    if (hidden) copy.setAttribute("aria-hidden", "true");
    items.forEach(function (it, i) {
      var item = el("span", "tk-item lane-" + "abcd".charAt(i % 4));
      item.appendChild(el("span", "tk-sep"));
      item.appendChild(el("span", "tk-label", it[0]));
      if (it[1]) item.appendChild(el("span", "tk-name", it[1]));
      if (it[2] != null) {
        var num = el("span", "tk-num font-mono");
        item.appendChild(num);
        countUp(num, it[2], it[3], i * 90);
      }
      if (it[4]) item.appendChild(el("span", "tk-sub", it[4]));
      copy.appendChild(item);
    });
    return copy;
  }

  function renderTicker(d) {
    if (!trackEl) return;
    var items = tickerItems(d);
    trackEl.textContent = "";
    if (!items.length) {
      trackEl.appendChild(el("span", "tk-item tk-wait", "The feed starts after the first battle."));
      return;
    }
    trackEl.appendChild(buildTickerCopy(items, false));
    if (reduced) { tickerEl.classList.add("is-static"); return; }
    /* a second copy makes the loop seamless; screen readers only get the first */
    trackEl.appendChild(buildTickerCopy(items, true));
    requestAnimationFrame(function () {
      var w = trackEl.firstChild.getBoundingClientRect().width;
      trackEl.style.setProperty("--tk-dur", Math.max(20, w / 60).toFixed(1) + "s");
      tickerEl.classList.add("is-rolling");
    });
  }

  if (tickerPause) {
    if (reduced) tickerPause.classList.add("d-none");
    tickerPause.addEventListener("click", function () {
      var paused = tickerEl.classList.toggle("is-paused");
      tickerPause.setAttribute("aria-label", paused ? "Play the stats feed" : "Pause the stats feed");
      tickerPause.firstElementChild.className = paused ? "bi bi-play-fill" : "bi bi-pause-fill";
    });
  }

  function loadTicker(rows, battles) {
    var ids = battles.slice(0, 8).map(function (b) { return battleNumber(b.id); }).filter(Boolean);
    var metas = Promise.all(ids.map(function (id) {
      return api.fetchJson("/api/battles/" + id).catch(function () { return null; });
    }));
    var matrix = api.fetchJson("/api/leaderboard/matrix").catch(function () { return null; });
    metas.then(function (m) { startPreview(battles, m); });
    Promise.all([statsReady, matrix, metas]).then(function (d) {
      var rival = closestRivalry(d[1]);
      renderTicker({ stats: d[0], rows: rows, rival: rival, fastest: fastestSolve(d[2]) });
      renderRival(rival, rows);
    });
  }

  /* ---------- today in the arena: champion, podium, closest rivalry ---------- */
  function agentLink(row, cls) {
    var a = el("a", cls, row.name);
    a.href = row.agentId ? "/agents/" + row.agentId : "/leaderboard";
    return a;
  }

  function renderChampion(rows) {
    var card = $("champCard");
    if (!card) return;
    card.textContent = "";
    var c = rows[0];
    card.style.setProperty("--chip", c.color);
    var head = el("div", "champ-head");
    head.appendChild(el("span", "aa-label champ-kicker", "Champion"));
    head.appendChild(el("span", "champ-flag"));
    card.appendChild(head);
    card.appendChild(agentLink(c, "champ-name"));
    card.appendChild(el("div", "champ-sub font-mono", c.provider + " · " + c.battles + " battles"));

    var elo = el("div", "champ-elo");
    var num = el("span", "champ-elo-num font-mono");
    elo.appendChild(num);
    elo.appendChild(el("span", "champ-elo-unit", "Elo"));
    card.appendChild(elo);
    countUp(num, c.elo);

    /* the 95% interval on a scale that also holds the runner-up, so the overlap shows */
    if (c.eloLow != null && c.eloHigh != null) {
      var second = rows[1];
      var lo = Math.min(c.eloLow, second && second.eloLow != null ? second.eloLow : c.eloLow) - 10;
      var hi = Math.max(c.eloHigh, second && second.eloHigh != null ? second.eloHigh : c.eloHigh) + 10;
      var pct = function (v) { return ((v - lo) / (hi - lo) * 100).toFixed(1) + "%"; };
      var wh = el("div", "champ-whisker");
      wh.setAttribute("aria-hidden", "true");
      var bar = el("span", "champ-ci");
      bar.style.left = pct(c.eloLow);
      bar.style.right = (100 - parseFloat(pct(c.eloHigh))).toFixed(1) + "%";
      wh.appendChild(bar);
      var dot = el("span", "champ-dot");
      dot.style.left = pct(c.elo);
      wh.appendChild(dot);
      if (second && second.eloLow != null) {
        var bar2 = el("span", "champ-ci is-second");
        bar2.style.left = pct(second.eloLow);
        bar2.style.right = (100 - parseFloat(pct(second.eloHigh))).toFixed(1) + "%";
        bar2.style.setProperty("--chip2", second.color);
        wh.appendChild(bar2);
      }
      card.appendChild(wh);
      card.appendChild(el("div", "champ-ci-text font-mono", "95% interval " + int.format(c.eloLow) + "–" + int.format(c.eloHigh) +
        (second && second.eloLow != null ? " · dashed: " + second.name : "")));
    }

    var facts = el("dl", "champ-facts");
    [["Record", c.wins + "-" + c.losses + "-" + c.ties], ["Win rate", c.winRate.toFixed(1) + "%"],
      ["Avg score", c.avgScore == null ? "–" : c.avgScore.toFixed(1)], ["Avg time", c.avgTime.toFixed(1) + "s"]
    ].forEach(function (f) {
      var d = el("div");
      d.appendChild(el("dt", null, f[0]));
      d.appendChild(el("dd", "font-mono", f[1]));
      facts.appendChild(d);
    });
    card.appendChild(facts);

    var second2 = rows[1];
    if (second2) {
      var gap = c.elo - second2.elo;
      var note = gap <= 0 ? "Level on Elo with " + second2.name
        : "Leads " + second2.name + " by " + gap + " Elo";
      if (c.rankLow != null && c.rankHigh != null && c.rankHigh > c.rankLow) {
        note += "; rank " + c.rankLow + "–" + c.rankHigh + " at 95%, so P1 is not settled";
      }
      card.appendChild(el("p", "champ-note", note));
    }
  }

  function renderPodium(rows) {
    var list = $("podium");
    if (!list) return;
    list.textContent = "";
    rows.slice(0, 3).forEach(function (r, i) {
      var li = el("li", "podium-step podium-p" + (i + 1));
      li.style.setProperty("--chip", r.color);
      li.style.setProperty("--i", String(i));
      var who = el("div", "podium-who");
      who.appendChild(agentLink(r, "podium-name"));
      var elo = el("span", "podium-elo font-mono");
      who.appendChild(elo);
      countUp(elo, r.elo, function (v) { return int.format(Math.round(v)); }, 200 + i * 120);
      who.appendChild(el("span", "podium-gap font-mono", i === 0 ? "Leader" : "−" + int.format(rows[0].elo - r.elo)));
      li.appendChild(who);
      var block = el("div", "podium-block");
      block.appendChild(el("span", "podium-pos", String(i + 1)));
      block.appendChild(el("span", "podium-wr font-mono", r.winRate.toFixed(0) + "% wins"));
      li.appendChild(block);
      list.appendChild(li);
    });
    if (!reduced && "IntersectionObserver" in window) {
      list.classList.add("is-waiting");
      var io = new IntersectionObserver(function (entries) {
        if (entries[0].isIntersecting) { list.classList.remove("is-waiting"); list.classList.add("is-up"); io.disconnect(); }
      }, { threshold: 0.3 });
      io.observe(list);
    }
  }

  function renderRival(rival, rows) {
    var card = $("rivalCard");
    if (!card) return;
    card.textContent = "";
    card.appendChild(el("span", "aa-label", "Closest rivalry"));
    if (!rival) {
      card.appendChild(el("p", "rival-empty", "No two agents have met in a vote yet."));
      return;
    }
    var vs = el("div", "rival-vs");
    [[rival.a, rival.aWins], [rival.b, rival.bWins]].forEach(function (side, i) {
      var s = el("div", "rival-side" + (i ? " is-right" : ""));
      s.style.setProperty("--chip", side[0].color);
      var name = el("a", "rival-name", side[0].display_name);
      name.href = "/agents/" + side[0].agent_id;
      s.appendChild(name);
      var n = el("span", "rival-score");
      s.appendChild(n);
      countUp(n, side[1], function (v) { return String(Math.round(v)); }, 300);
      vs.appendChild(s);
      if (!i) vs.appendChild(el("span", "rival-dash", "–"));
    });
    card.appendChild(vs);
    var eloOf = {};
    (rows || []).forEach(function (r) { eloOf[r.agentId] = r.elo; });
    if (eloOf[rival.a.agent_id] != null && eloOf[rival.b.agent_id] != null) {
      var elos = el("div", "rival-elo font-mono");
      elos.appendChild(el("span", null, int.format(eloOf[rival.a.agent_id]) + " Elo"));
      elos.appendChild(el("span", null, int.format(eloOf[rival.b.agent_id]) + " Elo"));
      card.appendChild(elos);
    }
    var bar = el("div", "rival-bar");
    bar.setAttribute("aria-hidden", "true");
    var total = rival.aWins + rival.bWins + rival.ties || 1;
    [[rival.aWins, rival.a.color], [rival.ties, null], [rival.bWins, rival.b.color]].forEach(function (p) {
      if (!p[0]) return;
      var seg = el("span", p[1] ? null : "is-tie");
      seg.style.flexGrow = String(p[0] / total);
      if (p[1]) seg.style.background = p[1];
      bar.appendChild(seg);
    });
    card.appendChild(bar);
    var note = rival.games + (rival.games === 1 ? " blind vote" : " blind votes") + " between them";
    if (rival.ties) note += ", " + rival.ties + (rival.ties === 1 ? " tie" : " ties");
    note += rival.aWins === rival.bWins ? ". Dead level." : ". One vote apart could flip it.";
    card.appendChild(el("p", "rival-note", note));
    var link = el("a", "aa-label home-more", "Head to head");
    link.href = "/leaderboard";
    card.appendChild(link);
  }

  /* ---------- latest battles: each row opens that battle's replay, or runs its task again ---------- */
  var recentTaskIds = [];

  function renderLatest(battles) {
    var latestEl = $("latestBattlesList");
    if (!latestEl) return;
    battles.slice(0, 6).forEach(function (b) {
      var category = api.categoryLabels[b.category] || b.category;
      var li = el("li", "latest-item");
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

      var again = el("button", "btn btn-outline-secondary btn-sm latest-again");
      again.type = "button";
      again.setAttribute("aria-label", "Run this task again with four new agents: " + b.task_title);
      again.appendChild(el("i", "bi bi-arrow-repeat"));
      again.firstChild.setAttribute("aria-hidden", "true");
      again.appendChild(el("span", null, "Run this task"));
      again.addEventListener("click", function () { quickBattle({ taskId: b.task_id, rerun: true }); });
      li.appendChild(again);
      latestEl.appendChild(li);
    });
  }

  function loadLists() {
    var latestEl = $("latestBattlesList");
    var podiumEl = $("podium");
    api.showLoading(podiumEl, "Loading the top agents…");
    api.showLoading(latestEl, "Loading the latest battles…");
    Promise.all([api.loadLeaderboard("all"), api.fetchJson("/api/battles")]).then(function (d) {
      if (podiumEl) podiumEl.textContent = "";
      if (latestEl) latestEl.textContent = "";
      var rows = d[0];
      var battles = d[1].battles;
      recentTaskIds = battles.slice(0, 6).map(function (b) { return b.task_id; });
      if (rows.length) { renderChampion(rows); renderPodium(rows); }
      else api.showEmpty(podiumEl, "No agent has a rating yet.", { href: "/arena", label: "Start a battle" });
      if (battles.length) renderLatest(battles);
      else api.showEmpty(latestEl, "No battles yet. Be the first to start one.", { href: "/arena", label: "Start a battle" });
      loadTicker(rows, battles);
    }).catch(function () {
      /* one failed request must not leave the lists silently empty */
      api.showError(podiumEl, "Could not load the top agents.", loadLists);
      api.showError(latestEl, "Could not load the latest battles.", loadLists);
      renderTicker({ stats: null, rows: [] });
      startPreview([]);
    });
  }

  /* ---------- Quick battle: draw a grid, fill the four lanes, then hand over to the battle
     page, whose start lights (S-10) are the one start sequence (R-05) ---------- */
  var qbBtn = $("quickBattle");
  var overlay = $("qbOverlay");
  var qb = { busy: false, target: null, ready: false, timers: [], opener: null };

  function qbSet(id, text) { var n = $(id); if (n) n.textContent = text; }

  function qbGo() {
    if (qb.target && qb.ready) window.location.href = qb.target;
  }

  function qbReset() {
    qb.timers.forEach(clearTimeout);
    qb.timers = [];
    qb.busy = false;
    qb.target = null;
    qb.ready = false;
    if (overlay) { overlay.hidden = true; overlay.classList.remove("is-open", "is-go"); }
    document.body.classList.remove("qb-locked");
    if (qbBtn) qbBtn.disabled = false;
    document.querySelectorAll(".latest-again").forEach(function (b) { b.disabled = false; });
  }

  function qbLights(n) {
    var lights = overlay.querySelectorAll(".qb-lights span");
    Array.prototype.forEach.call(lights, function (l, i) { l.classList.toggle("is-on", i < n); });
  }

  function showGrid(pick) {
    var grid = $("qbGrid");
    grid.textContent = "";
    pick.agents.forEach(function (a, i) {
      var label = "ABCD".charAt(i);
      var li = el("li", "qb-slot lane-" + label.toLowerCase());
      li.style.setProperty("--i", String(i));
      li.appendChild(el("span", "lane-tag", label));
      li.appendChild(el("span", "qb-slot-name", "Agent " + label));
      li.appendChild(el("span", "qb-slot-seal font-mono", "name sealed until you vote"));
      grid.appendChild(li);
    });
    var cat = api.categoryLabels[pick.task.categoryKey] || pick.task.category;
    qbSet("qbTitle", pick.task.title);
    qbSet("qbMeta", cat + " · " + pick.task.difficulty + " · " + pick.agents.length +
      " agents drawn from " + pick.poolSize + " on the grid");
  }

  function runSequence() {
    if (reduced) { qb.ready = true; qbSet("qbStatus", "Starting the battle…"); return; }
    [1, 2, 3, 4].forEach(function (n) {
      qb.timers.push(setTimeout(function () { qbLights(n); qbSet("qbStatus", "Lane " + "ABCD".charAt(n - 1) + " on the grid"); }, 420 + n * 230));
    });
    qb.timers.push(setTimeout(function () {
      overlay.classList.add("is-go");
      qbSet("qbStatus", "Grid set. To the start line.");
      qb.ready = true;
      qbGo();
    }, 420 + 5 * 230 + 120));
  }

  function quickBattle(opts) {
    opts = opts || {};
    if (qb.busy || !overlay) return;
    qb.busy = true;
    qb.opener = document.activeElement;
    if (qbBtn) qbBtn.disabled = true;
    document.querySelectorAll(".latest-again").forEach(function (b) { b.disabled = true; });
    qbSet("qbMode", (opts.rerun ? "Run this task" : "Quick battle") + " · blind");
    qbSet("qbTitle", "Drawing the grid…");
    qbSet("qbMeta", "");
    qbSet("qbStatus", "Picking a task and the agents");
    $("qbGrid").textContent = "";
    qbLights(0);
    overlay.hidden = false;
    document.body.classList.add("qb-locked");
    requestAnimationFrame(function () { overlay.classList.add("is-open"); });
    $("qbSkip").focus();

    Promise.all([api.loadTasks(), api.loadAgents()]).then(function (d) {
      var pick = pickQuickBattle(d[0], d[1], recentTaskIds, opts.taskId, Math.random);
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
      qb.target = "/battle/" + body.battle_id;
      qbGo();
    }).catch(function (err) {
      var back = qb.opener;
      qbReset();
      if (back && back.focus) back.focus();
      api.showToast(err.message || "Could not start the battle.", "danger");
    });
  }

  function qbSkip() {
    if (!qb.busy) return;
    qb.ready = true;
    qbSet("qbStatus", "Starting the battle…");
    qbGo();
  }

  if (qbBtn) qbBtn.addEventListener("click", function () { quickBattle({}); });
  if (overlay) {
    $("qbSkip").addEventListener("click", qbSkip);
    overlay.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); qbSkip(); }
      if (e.key === "Tab") { e.preventDefault(); $("qbSkip").focus(); }  /* one control: keep focus inside */
    });
  }
  /* Q starts a quick battle from anywhere on the page, unless the visitor is typing */
  document.addEventListener("keydown", function (e) {
    if ((e.key !== "q" && e.key !== "Q") || e.ctrlKey || e.metaKey || e.altKey || qb.busy) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    quickBattle({});
  });
  /* back from the battle page can restore this page from the bfcache mid-sequence */
  window.addEventListener("pageshow", function (e) { if (e.persisted) qbReset(); });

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
  var raceEl = $("pvRace");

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

  /* the race strip: one track per lane, the car moves one notch per step and crosses the
     chequered line when the agent finishes; rows re-order by the live running order */
  function buildRace(labels, maxSteps) {
    raceEl.textContent = "";
    raceEl.style.setProperty("--rows", String(labels.length));
    labels.forEach(function (label, i) {
      var row = el("li", "rs-row lane-" + label.toLowerCase());
      row.style.setProperty("--pos", String(i));
      var pos = el("span", "rs-pos", "P" + (i + 1));
      row.appendChild(pos);
      row.appendChild(el("span", "lane-tag", label));
      var track = el("div", "rs-track");
      track.style.setProperty("--max", String(maxSteps));
      var fill = el("span", "rs-fill");
      var car = el("span", "rs-car");
      track.appendChild(fill);
      track.appendChild(car);
      row.appendChild(track);
      var time = el("span", "rs-time tabular-nums", "\u2013");
      row.appendChild(time);
      raceEl.appendChild(row);
      var lane = pv.lanes[label];
      lane.race = { row: row, pos: pos, track: track, time: time };
    });
  }

  function setProgress(lane, p) {
    if (!lane.race) return;
    lane.race.track.style.setProperty("--p", String(Math.max(0, Math.min(1, p))));
  }

  function reorder() {
    var labels = Object.keys(pv.lanes);
    var order = raceOrder(labels.map(function (label) {
      var l = pv.lanes[label];
      return { label: label, state: l.out ? "out" : l.done ? "done" : "run", n: l.n, ms: l.ms };
    }));
    order.forEach(function (label, i) {
      var r = pv.lanes[label].race;
      if (!r) return;
      r.row.style.setProperty("--pos", String(i));
      r.pos.textContent = pv.lanes[label].out ? "OUT" : "P" + (i + 1);
      r.row.classList.toggle("is-p1", i === 0 && !pv.lanes[label].out);
    });
  }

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
      pv.lanes[label] = { root: lane, time: time, state: state, steps: steps, meter: meter, list: list, final: final, n: 0, running: false, ms: 0, done: false, out: false };
    });
    raceEl.classList.remove("is-classified");
    buildRace(labels, maxSteps);
  }

  function setLaneState(lane, cls, text) {
    lane.root.classList.remove("is-running", "is-done", "is-error");
    if (cls) lane.root.classList.add(cls);
    lane.state.textContent = text;
    lane.done = cls === "is-done";
    lane.out = cls === "is-error";
    if (lane.race) {
      lane.race.row.classList.remove("is-running", "is-done", "is-error");
      if (cls) lane.race.row.classList.add(cls);
      if (lane.done) setProgress(lane, 1);
    }
    reorder();
  }

  function setSteps(lane, n) {
    lane.n = Math.max(lane.n, n);
    lane.steps.textContent = "Step " + lane.n + "/" + pv.maxSteps;
    Array.prototype.forEach.call(lane.meter.children, function (seg, i) {
      seg.classList.toggle("is-on", i < lane.n);
    });
    /* a running car never reaches the line on steps alone: only a final answer crosses it */
    if (!lane.done) setProgress(lane, Math.min(lane.n / pv.maxSteps, 0.92));
    reorder();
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
    clockEl.textContent = fmtClock(v);
    Object.keys(pv.lanes).forEach(function (label) {
      var lane = pv.lanes[label];
      if (lane.running) {
        lane.time.textContent = fmt(v);
        if (lane.race) lane.race.time.textContent = fmt(v);
      }
    });
  }

  /* after the judge, the strip turns into the classification: order by final score, and a
     lane whose answer failed the check is shown as disqualified however fast it finished */
  function classify(byLabel) {
    var labels = Object.keys(pv.lanes).filter(function (l) { return byLabel[l]; });
    labels.sort(function (x, y) { return byLabel[y].final_score - byLabel[x].final_score || (x < y ? -1 : 1); });
    labels.forEach(function (label, i) {
      var r = pv.lanes[label].race;
      if (!r) return;
      var dsq = byLabel[label].check_passed === false;
      r.row.style.setProperty("--pos", String(i));
      r.row.classList.toggle("is-dsq", dsq);
      r.row.classList.toggle("is-p1", i === 0 && !dsq);
      r.pos.textContent = dsq ? "DSQ" : "P" + (i + 1);
    });
    raceEl.classList.add("is-classified");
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
    classify(byLabel);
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
      lane.ms = ev.duration_ms || 0;
      lane.time.textContent = fmt(lane.ms);
      if (lane.race) lane.race.time.textContent = fmt(lane.ms);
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
    renderHeroLanes(labels.length);
    pv.maxSteps = maxSteps;
    buildLanes(labels, maxSteps);
    body.classList.remove("is-fading");
    judge.classList.remove("is-done");
    judgeText.textContent = "Waiting for every agent to finish…";
    clockEl.textContent = fmtClock(0);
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
      lane.ms = p.duration_ms || 0;
      lane.time.textContent = fmt(lane.ms);
      lane.race.time.textContent = fmt(lane.ms);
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

  function startPreview(battles, metas) {
    if (!root || started) return;
    started = true;
    pv.ids = battles.slice(0, 3).map(function (b) { return battleNumber(b.id); }).filter(Boolean);
    /* the loop prefers full grids among the latest battles: four racing lanes say more than two */
    var full = (metas || []).filter(function (m) { return m && m.battle && m.battle.status === "finished"; });
    if (full.length) {
      full.sort(function (x, y) { return y.participants.length - x.participants.length; });
      pv.ids = full.slice(0, 3).map(function (m) { return m.battle.id; });
    }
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
