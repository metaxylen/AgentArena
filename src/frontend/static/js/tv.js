/* AgentArena — Arena TV (tv.html, S-11)

   A self-running presentation for the projector and for a screen left on in a corridor. One
   1920x1080 stage, scaled to the window, plays four segments on a loop:
     1. battle     a finished battle replayed with its two to four agents: a slate, the S-10
                   start lights, the race (running order, finish flags, lower thirds)
                   at a readable pace, the staged judge verdict, then the names turn over
     2. results    the judge's pick with its answer and score, and every agent's result beside it
     3. standings  the leaderboard as a timing tower with sparklines, and the Elo history chart
     4. h2h        the closest rivalry among the leaders and the win matrix
   Scene changes are a lane-colour stripe wipe; under prefers-reduced-motion they are cuts.
   The ticker runs under the standings and the head to head only.

   What is reused: battle-broadcast.js stages the race (startLights, race, verdict, flip, count),
   elo-history.js draws the chart and the sparklines, main.js does the requests.
   The TV never creates battles (that would use up the visitor's hourly limit and inflate the
   battle count): it replays finished battles from GET /api/battles/history, and the corner bug
   says Replay. Nothing it does moves the Elo.

   Keys: Space pauses (every timer here runs on a clock that stops; the wipe, the start lights and
   the verdict finish first and then hold), N skips to the next scene,
   F toggles full screen, Esc leaves. ?pace=0.5 halves every hold (for rehearsals). */
(function () {
  "use strict";

  /* ---------- pure helpers (run in Node by tests/test_tv_mode.py) ---------- */

  var ORDER = ["battle", "results", "standings", "h2h"];

  function nextScene(name) {
    var i = ORDER.indexOf(name);
    return ORDER[(i + 1) % ORDER.length];
  }

  /* a recorded agent with too few votes has no place in the standings */
  function ranked(body) {
    return Object.assign({}, body, { rows: (body.rows || []).filter(function (r) { return !r.unranked; }) });
  }

  /* A finished battle to replay, from the history list (newest first). Side-by-side battles show
     the agent names, so they come first, then the others this visitor may see named; the one shown
     last is skipped while there is another.
     The TV never creates a battle: that would use up the visitor's hourly limit. */
  function pickReplay(battles, lastId, rand) {
    battles = battles.filter(function (b) { return !b.recorded; }); /* shown as "Scripted demo" here */
    var r = rand || Math.random;
    var all = (battles || []).filter(function (b) { return b && b.status !== "pending" && (b.participants || []).length >= 2; });
    var side = all.filter(function (b) { return b.mode === "side"; });
    var named = all.filter(function (b) { return b.participants.every(function (p) { return p && p.display_name; }); });
    var pool = side.length ? side : named.length ? named : all;
    var fresh = pool.filter(function (b) { return b.id !== lastId; });
    var from = fresh.length ? fresh : pool;
    if (!from.length) return null;
    return from[Math.floor(r() * from.length)];
  }

  /* Real ms per agent ms, so the slowest finish lands at about `targetMs` on screen. A quick
     battle is slowed down to be read, a long one sped up, both within limits. */
  function racePace(events, targetMs) {
    var end = 0;
    (events || []).forEach(function (ev) {
      if (ev.type === "agent_finished" || ev.type === "agent_error") end = Math.max(end, ev.duration_ms || 0);
    });
    if (!end) return 1;
    return Math.min(8, Math.max(0.5, targetMs / end));
  }

  /* When each event is shown, in ms from lights out: agent events on the stretched agent clock,
     then short fixed beats for the judge, so the wait for the verdict never drags. */
  function eventTimes(events, pace) {
    var last = 0;
    return (events || []).map(function (ev) {
      var at;
      if (ev.type === "judging_started") at = last + 700;
      else if (ev.type === "judge_result") at = last + 1100;
      else if (ev.type === "battle_finished") at = last + 150;
      else at = Math.max(last, (ev.duration_ms || 0) * pace);
      last = at;
      return Math.round(at);
    });
  }

  /* The featured rivalry: among the first `top` agents of the board, the pair that met most,
     the closer record breaking a tie. Null when no pair has met. */
  function featuredRivalry(matrix, top) {
    var agents = (matrix && matrix.agents) || [];
    var cells = (matrix && matrix.cells) || [];
    var n = Math.min(agents.length, top || agents.length);
    var best = null;
    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        var c = cells[i] && cells[i][j];
        if (!c || !c.games) continue;
        var gap = Math.abs(c.wins - c.losses) / c.games;
        if (!best || c.games > best.games || (c.games === best.games && gap < best.gap)) {
          best = { a: agents[i], b: agents[j], aWins: c.wins, bWins: c.losses, ties: c.ties, games: c.games, gap: gap };
        }
      }
    }
    if (best) delete best.gap;
    return best;
  }

  /* The ticker: [label, value] pairs from /api/stats and the leaderboard rows */
  function tickerItems(stats, rows) {
    var items = [];
    var s = stats || {};
    var fixed = function (v) { return v == null ? "–" : Number(v).toFixed(1); };
    rows = rows || [];
    if (rows[0]) items.push(["Leader", rows[0].display_name + " " + rows[0].elo + " Elo"]);
    if (s.battles != null) items.push(["Battles run", String(s.battles)]);
    if (s.votes != null) items.push(["Blind votes", String(s.votes)]);
    var played = rows.filter(function (r) { return r.battles >= 10; });
    if (played.length) {
      var wr = played.slice().sort(function (a, b) { return b.win_rate - a.win_rate; })[0];
      items.push(["Best win rate", wr.display_name + " " + fixed(wr.win_rate) + "%"]);
      var fast = played.slice().sort(function (a, b) { return a.avg_duration_ms - b.avg_duration_ms; })[0];
      items.push(["Quickest on average", fast.display_name + " " + (fast.avg_duration_ms / 1000).toFixed(1) + "s"]);
      var acc = played.slice().sort(function (a, b) { return b.avg_score - a.avg_score; })[0];
      items.push(["Highest judge score", acc.display_name + " " + fixed(acc.avg_score)]);
    }
    if (s.enabled_agents != null) items.push(["Agents on the grid", String(s.enabled_agents)]);
    if (s.tasks != null) items.push(["Tasks", String(s.tasks)]);
    items.push(["Arena TV", "exhibition battles, no votes, the Elo does not move"]);
    return items;
  }

  function wallClock(d) {
    function two(n) { return (n < 10 ? "0" : "") + n; }
    return two(d.getHours()) + ":" + two(d.getMinutes()) + ":" + two(d.getSeconds());
  }

  /* ---------- page ---------- */

  var root = document.getElementById("tvRoot");
  if (!root) return;

  var AA = window.AgentArena || {};
  var bc = AA.broadcast || null;
  var eh = AA.eloHistory || null;
  var reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var params = new URLSearchParams(window.location.search);
  var PACE = Math.min(4, Math.max(0.25, parseFloat(params.get("pace")) || 1));
  var HOLD = { slate: 3200, reveal: 2200, results: 9000, standings: 12000, h2h: 10000 };
  var RACE_MS = 15000 * Math.max(0.6, PACE);
  var EVENT_TYPES = ["battle_started", "agent_started", "model_call", "tool_call", "tool_result",
    "agent_finished", "agent_error", "judging_started", "judge_result", "battle_finished"];
  var CATEGORY = { math: "Math", code: "Code", file_qa: "File QA", reasoning: "Reasoning", arena_hard: "Arena Hard" };
  var nf = new Intl.NumberFormat("en-US");

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function say(text) {
    var live = $("liveAnnouncer");
    if (live) live.textContent = text;
  }

  function secs(ms) { return (ms / 1000).toFixed(2) + "s"; }
  function usd(n) { return "$" + (n || 0).toFixed(4); }
  function pts(n) { return (Math.round(n * 10) / 10).toFixed(1); }
  function isDark() { return document.documentElement.getAttribute("data-bs-theme") === "dark"; }
  function ink(color) { return eh ? eh.laneInk(color || "#8D8F95", isDark()) : (color || "currentColor"); }

  /* ---------- the stage: 1920x1080, scaled to the window ---------- */

  var stage = $("tvStage");
  /* a phone held upright: the stage is redrawn as a tall 520px-wide page (tv.css, .is-portrait)
     that is scaled to the screen width and as tall as the screen allows, with a bar at the
     bottom for the touch controls. Nothing is rotated. */
  var BAR = 72;
  var PORTRAIT_W = 520;
  var stageW = 1920;
  function fit() {
    var portrait = window.innerWidth < 768 && window.innerHeight > window.innerWidth;
    root.classList.toggle("is-portrait", portrait);
    var s;
    if (portrait) {
      s = window.innerWidth / PORTRAIT_W;
      stageW = PORTRAIT_W;
      stage.style.setProperty("--tv-w", PORTRAIT_W + "px");
      stage.style.setProperty("--tv-h", Math.floor((window.innerHeight - BAR) / s) + "px");
    } else {
      s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
      stageW = 1920;
      stage.style.removeProperty("--tv-w");
      stage.style.removeProperty("--tv-h");
    }
    stage.style.setProperty("--tv-scale", String(s));
  }
  fit();
  window.addEventListener("resize", fit);

  /* ---------- a clock that stops while paused; every wait in the show runs on it ---------- */

  var paused = false;
  var pausedAt = 0;
  var pausedTotal = 0;
  var waits = [];

  function now() { return (paused ? pausedAt : performance.now()) - pausedTotal; }

  function newToken() {
    var tok = { cancelled: false };
    tok.done = new Promise(function (resolve) { tok.cancel = function () { tok.cancelled = true; resolve(); }; });
    return tok;
  }

  function sleep(ms, tok) {
    return new Promise(function (resolve) {
      waits.push({ due: now() + Math.max(0, ms), resolve: resolve, tok: tok });
    });
  }

  function pump() {
    var t = now();
    waits = waits.filter(function (w) {
      if ((w.tok && w.tok.cancelled) || (!paused && w.due <= t)) { w.resolve(); return false; }
      return true;
    });
  }
  setInterval(pump, 40);

  function hold(ms) { return ms * PACE; }

  /* the show runs unattended: a request that never answers must not stop the loop, nor pile up
     behind it. `ask` gets the options to fetch with; after `ms` the request is aborted */
  function within(ask, ms) {
    var abort = new AbortController();
    var timer;
    return new Promise(function (resolve, reject) {
      timer = setTimeout(function () { abort.abort(); reject(new Error("timeout")); }, ms || 8000);
      ask({ signal: abort.signal }).then(resolve, reject);
    }).finally(function () { clearTimeout(timer); });
  }
  function get(url) { return within(function (options) { return AA.fetchJson(url, options); }); }

  /* ---------- corner bug, rail, ticker, hint ---------- */

  function tickClock() { $("tvClock").textContent = wallClock(new Date()); }
  tickClock();
  setInterval(tickClock, 1000);

  var onAir = "live";
  function setOnAir(kind) {
    onAir = kind;
    renderOnAir();
  }
  function renderOnAir() {
    var box = $("tvOnAir");
    var state = paused || pausePending ? "paused" : onAir;
    box.className = "tv-bug-live is-" + state;
    $("tvOnAirText").textContent = state === "paused" ? "Paused" : state === "replay" ? "Replay" : "Live";
  }

  function setRail(seg, ms) {
    document.querySelectorAll("#tvRail li").forEach(function (li) {
      var on = li.dataset.seg === seg;
      li.classList.toggle("is-on", on);
      if (on) {
        li.setAttribute("aria-current", "step");
        var bar = li.querySelector("i");
        bar.style.animation = "none";
        void bar.offsetWidth;
        bar.style.animation = "";
        bar.style.setProperty("--tv-hold", (ms || 0) + "ms");
        li.classList.toggle("is-timed", !!ms);
      } else {
        li.removeAttribute("aria-current");
        li.classList.remove("is-timed");
      }
    });
  }

  function renderTicker(items) {
    var track = $("tvTickerTrack");
    track.textContent = "";
    function copy(hidden) {
      var c = el("div", "tv-ticker-copy");
      if (hidden) c.setAttribute("data-copy", "2");
      items.forEach(function (it, i) {
        var item = el("span", "tv-tick lane-" + "abcd".charAt(i % 4));
        item.appendChild(el("i"));
        item.appendChild(el("span", "tv-tick-label", it[0]));
        item.appendChild(el("span", "tv-tick-value", it[1]));
        c.appendChild(item);
      });
      return c;
    }
    track.appendChild(copy(false));
    if (reduced) { track.classList.add("is-static"); return; }
    track.appendChild(copy(true));
    var w = track.firstChild.scrollWidth;
    track.style.setProperty("--tk-dur", Math.max(30, w / 90).toFixed(1) + "s");
    track.classList.add("is-rolling");
  }

  function loadTicker() {
    return Promise.all([
      get("/api/stats").catch(function () { return {}; }),
      get("/api/leaderboard").then(ranked).catch(function () { return { rows: [] }; })
    ]).then(function (d) { renderTicker(tickerItems(d[0].stats, d[1].rows)); });
  }

  var hint = $("tvHint");
  var hintTimer = null;
  function showHint() {
    hint.classList.add("is-shown");
    root.classList.remove("is-idle");
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () {
      hint.classList.remove("is-shown");
      root.classList.add("is-idle");
    }, 3800);
  }
  document.addEventListener("pointermove", showHint);

  /* ---------- the wipe ---------- */

  var LABELS = { battle: "Race", results: "Result", standings: "Standings", h2h: "Head to head" };
  var scenes = {
    battle: $("tvSceneBattle"),
    results: $("tvSceneResults"),
    standings: $("tvSceneStandings"),
    h2h: $("tvSceneH2H")
  };
  var shown = null;
  var wiping = false;       /* a wipe is on screen: a pause waits until it has cleared */
  var setPiece = false;     /* the start lights or the verdict, which run on their own timers */
  var pausePending = false;

  function show(name) {
    Object.keys(scenes).forEach(function (k) {
      var on = k === name;
      scenes[k].classList.toggle("is-active", on);
      if (on) scenes[k].removeAttribute("aria-hidden");
      else scenes[k].setAttribute("aria-hidden", "true");
    });
    shown = name;
    stage.setAttribute("data-scene", name);
  }

  /* the lane stripes lead, the graphite panel covers the stage, the new scene is put in place
     under it, the trailing stripes clear. Resolves once the new scene is in view. */
  function wipe(name, label, swap) {
    var wipeEl = $("tvWipe");
    $("tvWipeLabel").textContent = label || LABELS[name] || "";
    var band = wipeEl.querySelector(".tv-wipe-band");
    /* a scene that cannot be drawn is reported to the loop, after the stage is clear again */
    var failed = null;
    function put() {
      try { swap(); } catch (err) { failed = err; }
      show(name);
    }
    function settled() { return failed ? Promise.reject(failed) : Promise.resolve(); }
    if (reduced || !band || !band.animate || shown === null) {
      put();
      return settled();
    }
    return new Promise(function (resolve) {
      wiping = true;
      wipeEl.classList.add("is-on");
      /* the band is 3020px: 4 stripes, the 2300px panel, 4 stripes (tv.css). At -550px the
         skewed panel covers the whole stage (1920px, or 520px in portrait). */
      var anim = band.animate([
        { transform: "translateX(-3020px)", easing: "cubic-bezier(0.55, 0, 0.35, 1)" },
        { transform: "translateX(-550px)", offset: 0.42 },
        { transform: "translateX(-550px)", offset: 0.58, easing: "cubic-bezier(0.65, 0, 0.45, 1)" },
        { transform: "translateX(" + stageW + "px)" }
      ], { duration: 1500 });
      var swapped = false;
      var over = false;
      function half() {
        if (swapped) return;
        swapped = true;
        put();
      }
      function end() {
        if (over) return;
        over = true;
        half();
        wipeEl.classList.remove("is-on");
        wiping = false;
        resolve();
        applyPendingPause();
      }
      setTimeout(half, 750);
      anim.onfinish = end;
      anim.oncancel = end;
      setTimeout(end, 2500); /* an animation that reports neither still has to let the show go on */
    }).then(settled);
  }

  /* ---------- 1. the battle ---------- */

  var current = null;       /* the battle on screen: id, meta, lanes, verdicts */
  var lastBattleId = null;
  var laneState = {};
  var revealed = false;

  function nameOf(label) {
    var p = current && current.lanes[label];
    return revealed && p && p.display_name ? p.display_name : "Agent " + label;
  }

  function categoryName(key) { return CATEGORY[key] || String(key || "").replace(/_/g, " "); }

  /* an existing finished battle, replayed from the read APIs only (GET): the TV must not create
     battles, they would burn the visitor's hourly limit and inflate "Battles run" */
  function prepareBattle() {
    return get("/api/battles/history?status=finished&limit=40").then(function (h) {
      var pick = pickReplay(h.battles, lastBattleId, Math.random);
      if (!pick) throw new Error("nothing to show");
      return { id: pick.id, replay: true };
    }).then(function (b) {
      return get("/api/battles/" + b.id).then(function (meta) {
        var lanes = {};
        meta.participants.forEach(function (p) { lanes[p.label] = p; });
        return { id: b.id, replay: b.replay, meta: meta, task: meta.battle.task, maxSteps: meta.battle.max_steps || 8,
          labels: meta.participants.map(function (p) { return p.label; }), lanes: lanes, verdicts: null, winner: null,
          /* a blind battle this screen never voted on has no names to turn over */
          named: meta.participants.every(function (p) { return !!p.display_name; }),
          kind: meta.battle.mode === "side" ? "side by side" : "blind battle" };
      });
    });
  }

  function openEvents(id) {
    var q = { list: [], finished: false, failed: false };
    var src = new EventSource("/api/battles/" + id + "/stream?speed=50");
    EVENT_TYPES.forEach(function (type) {
      src.addEventListener(type, function (e) {
        var ev = JSON.parse(e.data);
        ev.type = type;
        q.list.push(ev);
        if (type === "battle_finished") { q.finished = true; src.close(); }
      });
    });
    src.onerror = function () { if (!q.finished) { q.failed = true; src.close(); } };
    q.close = function () { src.close(); };
    return q;
  }

  function renderSlate(b) {
    var t = b.task;
    $("tvSlateKicker").textContent = (b.replay ? "Replay · " : "Up next · ") + "Battle " + b.id + " · " +
      categoryName(t.category) + " · " + (t.difficulty ? t.difficulty.charAt(0).toUpperCase() + t.difficulty.slice(1) : "");
    $("tvSlateTitle").textContent = t.title;
    $("tvSlatePrompt").textContent = t.prompt || "";
    var grid = $("tvSlateGrid");
    grid.textContent = "";
    grid.dataset.lanes = String(b.labels.length);
    b.labels.forEach(function (label, i) {
      var cell = el("div", "tv-slate-lane lane-" + label.toLowerCase());
      cell.style.setProperty("--i", String(i));
      cell.appendChild(el("span", "tv-tag", label));
      var who = el("span", "tv-slate-who");
      who.appendChild(el("strong", null, "Agent " + label));
      who.appendChild(el("span", null, b.named ? "Hidden until the verdict" : "Name stays hidden"));
      cell.appendChild(who);
      grid.appendChild(cell);
    });
    $("tvSceneBattle").classList.add("is-slate");
  }

  function buildRace(b) {
    revealed = false;
    laneState = {};
    var tracks = $("raceBarTracks");
    var lanes = $("tvLanes");
    tracks.textContent = "";
    lanes.textContent = "";
    lanes.dataset.lanes = String(b.labels.length);
    $("tvRaceKicker").textContent = (b.replay ? "Replay · " : "") + "Battle " + b.id + " · " + categoryName(b.task.category) + " · " + b.kind;
    $("tvRaceTitle").textContent = b.task.title;
    $("tvRaceClock").textContent = bc ? bc.clockText(0) : "0.00s";
    setStatus("Grid", "is-grid");
    b.labels.forEach(function (label, i) {
      laneState[label] = { status: "Waiting", steps: 0, tokens: 0, cost: 0, durationMs: 0, running: false };
      var lc = "lane-" + label.toLowerCase();
      var row = el("div", "race-track-row tv-row " + lc);
      row.id = "raceRow-" + label;
      var pos = el("span", "race-pos tv-pos font-mono", "P" + (i + 1));
      pos.id = "racePos-" + label;
      row.appendChild(pos);
      var who = el("span", "tv-who");
      who.id = "raceNameCol-" + label;
      who.appendChild(el("span", "tv-tag", label));
      var names = el("span", "tv-names");
      var name = el("strong", "tv-name", "Agent " + label);
      name.id = "raceName-" + label;
      names.appendChild(name);
      var model = el("span", "tv-model");
      model.id = "raceModel-" + label;
      names.appendChild(model);
      who.appendChild(names);
      row.appendChild(who);
      var track = el("span", "race-track tv-track");
      var fill = el("i");
      fill.id = "raceFill-" + label;
      track.appendChild(fill);
      for (var s = 1; s < b.maxSteps; s++) {
        var tick = el("b");
        tick.style.left = (s / b.maxSteps * 100) + "%";
        track.appendChild(tick);
      }
      row.appendChild(track);
      [["raceSteps-", "0/" + b.maxSteps], ["raceTok-", "0"], ["raceCost-", usd(0)], ["raceTime-", "0.00s"]].forEach(function (c) {
        var cell = el("span", "tv-num font-mono tabular-nums", c[1]);
        cell.id = c[0] + label;
        row.appendChild(cell);
      });
      tracks.appendChild(row);

      var lane = el("section", "battle-lane tv-lane " + lc);
      lane.id = "lane-" + label;
      var head = el("div", "tv-lane-head");
      head.appendChild(el("span", "tv-tag", label));
      var ln = el("strong", "tv-lane-name", "Agent " + label);
      ln.id = "laneName-" + label;
      head.appendChild(ln);
      var st = el("span", "tv-lane-status", "Waiting");
      st.id = "laneStatus-" + label;
      head.appendChild(st);
      lane.appendChild(head);
      var feed = el("ol", "tv-feed");
      feed.id = "laneFeed-" + label;
      lane.appendChild(feed);
      lanes.appendChild(lane);
      setLaneText(label, "On the grid", "Waiting for lights out");
    });
  }

  function setStatus(text, cls) {
    var s = $("tvRaceStatus");
    s.textContent = text;
    s.className = "tv-race-status " + (cls || "");
  }

  /* the lane's feed: the newest step in full, earlier ones as one muted line each */
  function setLaneText(label, kicker, text, cls) {
    var feed = $("laneFeed-" + label);
    if (!feed) return;
    var item = el("li", "tv-feed-item" + (cls ? " " + cls : ""));
    item.appendChild(el("span", "tv-lane-kicker", kicker));
    item.appendChild(el("p", "tv-lane-text", String(text || "").replace(/\s+/g, " ").trim()));
    feed.appendChild(item);
    /* fewer lanes leave a shorter tower and taller cards, with room for one more step */
    var keep = current && current.labels.length <= 2 ? 3 : 2;
    while (feed.children.length > keep) feed.removeChild(feed.firstChild);
  }

  function updateLane(label) {
    var st = laneState[label];
    var max = current.maxSteps;
    var fill = $("raceFill-" + label);
    if (fill) fill.style.setProperty("--p", String(Math.min(1, st.steps / max)));
    $("raceSteps-" + label).textContent = st.steps + "/" + max;
    var num = function (id, v, f) { var n = $(id); if (!n) return; if (bc) bc.count(n, v, f); else n.textContent = f(v); };
    num("raceTok-" + label, st.tokens, function (v) { return nf.format(Math.round(v)); });
    num("raceCost-" + label, st.cost, usd);
    $("raceTime-" + label).textContent = secs(st.durationMs);
    var row = $("raceRow-" + label);
    if (row) row.dataset.status = st.status;
    var pill = $("laneStatus-" + label);
    if (pill) {
      pill.textContent = st.place ? "Finished P" + st.place : st.status;
      pill.className = "tv-lane-status is-" + st.status.toLowerCase().replace(/\s+/g, "-");
    }
  }

  function placeOf(label) {
    var n = 0;
    Object.keys(laneState).forEach(function (l) { if (laneState[l].place) n += 1; });
    return laneState[label].place || n + 1;
  }

  function applyEvent(ev) {
    if (ev.type === "battle_started") { setStatus("Racing", "is-live"); return; }
    if (ev.type === "judging_started") { setStatus("Judging", "is-judging"); say("All agents are done. The judge is scoring the answers."); return; }
    if (ev.type === "judge_result") {
      current.verdicts = ev.verdicts;
      current.winner = ev.winner_label;
      setStatus("Verdict", "is-done");
      return;
    }
    if (ev.type === "battle_finished") { setStatus("Finished", "is-done"); return; }
    var label = ev.participant_label;
    var st = label && laneState[label];
    if (!st) return;
    if (ev.step != null) st.steps = Math.max(st.steps, ev.step);
    /* both engines send the agent's running total, so the latest figure is shown, never a sum */
    var total = (ev.input_tokens || 0) + (ev.output_tokens || 0);
    if ((ev.type === "model_call" || ev.type === "agent_finished") && total) st.tokens = total;
    if (ev.cost_usd != null) st.cost = Math.max(st.cost, ev.cost_usd);
    if (ev.type === "agent_started") {
      st.status = "Running";
      st.running = true;
      setLaneText(label, "Reading the task", current.task.title);
    } else if (ev.type === "model_call") {
      setLaneText(label, "Thinking · step " + ev.step, ev.text || "Straight to a tool call");
    } else if (ev.type === "tool_call") {
      setLaneText(label, "Calls " + ev.tool + " · step " + ev.step, ev.arguments, "is-code");
    } else if (ev.type === "tool_result") {
      setLaneText(label, (ev.ok === false ? "Failed: " : "Result: ") + ev.tool, ev.output == null ? "(no output)" : ev.output, "is-code" + (ev.ok === false ? " is-bad" : ""));
    } else if (ev.type === "agent_finished") {
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
      if (ev.status === "limit") {
        st.status = "Step limit";
        setLaneText(label, "Step limit", "No final answer after " + current.maxSteps + " steps", "is-bad");
      } else {
        st.status = "Done";
        st.place = placeOf(label);
        setLaneText(label, "Final answer · " + secs(st.durationMs), ev.final_answer || "(empty answer)", "is-final");
      }
    } else if (ev.type === "agent_error") {
      st.status = "Error";
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
      setLaneText(label, "Stopped", ev.error || "The agent stopped with an error", "is-bad");
    }
    updateLane(label);
    if (bc) bc.race(ev, laneState, nameOf);
  }

  /* plays the buffered stream on the TV's own clock; resolves after the judge's result */
  async function playRace(q, tok) {
    var waited = now();
    while (!q.finished && !q.failed && now() - waited < 1500 && !tok.cancelled) await sleep(50, tok);
    var pace = q.finished ? racePace(q.list, RACE_MS) : 1;
    var t0 = now();
    var i = 0;
    var times = [];
    var raceEnd = null;
    var progress = now();    /* a stream that stays open but says nothing ends the race */
    var clock = setInterval(function () {
      if (paused) return;
      var agentMs = raceEnd != null ? raceEnd : (now() - t0) / pace;
      Object.keys(laneState).forEach(function (l) {
        var st = laneState[l];
        if (!st.running) return;
        st.durationMs = agentMs;
        var t = $("raceTime-" + l);
        if (t) t.textContent = secs(agentMs);
      });
      $("tvRaceClock").textContent = bc ? bc.clockText(agentMs) : secs(agentMs);
    }, 50);
    try {
      for (;;) {
        if (tok.cancelled) {
          for (; i < q.list.length; i++) applyEvent(q.list[i]);
          break;
        }
        if (times.length < q.list.length) times = eventTimes(q.list, pace);
        if (i < q.list.length) {
          var due = times[i] - (now() - t0);
          if (due <= 0) {
            var ev = q.list[i++];
            progress = now();
            if (ev.type === "judging_started") {
              raceEnd = Math.max.apply(null, Object.keys(laneState).map(function (l) { return laneState[l].durationMs; }));
            }
            applyEvent(ev);
            if (ev.type === "judge_result") break;
            continue;
          }
          await sleep(Math.min(due, 120), tok);
          continue;
        }
        if (q.finished || q.failed || now() - progress > 20000) break;
        await sleep(100, tok);
      }
    } finally {
      clearInterval(clock);
      if (raceEnd != null) $("tvRaceClock").textContent = bc ? bc.clockText(raceEnd) : secs(raceEnd);
    }
  }

  function verdictRows() {
    var v = (current.verdicts || []).slice().sort(function (a, b) { return b.final_score - a.final_score; });
    return v.map(function (x, i) {
      return { label: x.label, pos: i + 1, score: x.final_score, part: null, passed: x.check_passed, isWinner: x.label === current.winner };
    });
  }

  /* the S-10 verdict is appended to <body>; it is moved onto the stage so it scales with it */
  async function stageVerdict(tok) {
    if (!bc || !current.verdicts) return;
    setPiece = true;
    var p = bc.verdict(verdictRows(), current.winner, nameOf);
    var board = document.querySelector("body > .bc-verdict");
    if (board) stage.appendChild(board);
    await Promise.race([p, tok.done]);
    setPiece = false;
    if (!pausePending || tok.cancelled || !board) { applyPendingPause(); return; }
    /* a pause during the read-out: the module takes its board away, so a copy of the finished
       classification stays up until the show goes on */
    var held = board.cloneNode(true);
    held.classList.remove("is-leaving");
    stage.appendChild(held);
    applyPendingPause();
    await sleep(0, tok);
    held.remove();
  }

  function revealNames() {
    if (!current.named) return;
    revealed = true;
    current.labels.forEach(function (label, i) {
      var p = current.lanes[label];
      if (!p || !p.display_name) return;
      var apply = function () {
        $("raceName-" + label).textContent = p.display_name;
        var m = $("raceModel-" + label);
        m.textContent = (p.provider || "") + " · " + (p.model || "");
        m.classList.add("is-known");
      };
      var lane = function () { var n = $("laneName-" + label); if (n) n.textContent = p.display_name; };
      if (bc) {
        bc.flip($("raceNameCol-" + label), apply, i * 180);
        bc.flip($("laneName-" + label), lane, i * 180 + 80);
      } else {
        apply();
        lane();
      }
    });
    say("The names: " + current.labels.map(function (l) { return "Agent " + l + " was " + nameOf(l); }).join(", ") + ".");
  }

  async function sceneBattle(tok) {
    var b;
    try {
      b = await prepareBattle();
    } catch (err) {
      current = null;
      $("tvSlateTitle").textContent = "No battle to show right now";
      $("tvSlatePrompt").textContent = "The arena is warming up. The standings follow.";
      await sleep(hold(4000), tok);
      return;
    }
    current = b;
    lastBattleId = b.id;
    setOnAir(b.replay ? "replay" : "live");
    $("tvBattleNo").textContent = "Battle " + b.id;
    if (bc) bc.reset();
    renderSlate(b);
    buildRace(b);
    if (paused) settle();    /* paused during the wipe: the cards are drawn after it */
    say((b.replay ? "Replay of battle " : "Battle ") + b.id + ": " + b.task.title + ". " + b.labels.length + " agents, " + b.kind + ".");
    var q = openEvents(b.id);
    try {
      await sleep(hold(HOLD.slate), tok);
      $("tvSceneBattle").classList.remove("is-slate");
      if (!tok.cancelled && bc) {
        await sleep(450, tok);
        setPiece = true;
        await Promise.race([bc.startLights($("tvSceneBattle")), tok.done]);
        setPiece = false;
        applyPendingPause();
        var gantry = document.querySelector("#tvSceneBattle .bc-gantry");
        if (tok.cancelled && gantry) gantry.remove();
      }
      await playRace(q, tok);
      if (!tok.cancelled) await stageVerdict(tok);
      if (bc && tok.cancelled) bc.reset();
      revealNames();
      if (!tok.cancelled) await sleep(hold(HOLD.reveal), tok);
    } finally {
      q.close();
    }
  }

  /* ---------- 2. results ---------- */

  /* the same result words as the battle page's cards */
  function resultWord(v) {
    if (v.check_passed === null) return { cls: "is-judged", text: "Judged " + (v.judge_score || 0) + "/10" };
    return v.check_passed ? { cls: "is-pass", text: "Passed" } : { cls: "is-fail", text: "Failed" };
  }

  function answerOf(label) {
    var p = current.lanes[label] || {};
    return String(p.final_answer || "No final answer").replace(/\s+/g, " ").trim();
  }

  function renderResults() {
    var box = scenes.results;
    box.textContent = "";
    if (!current || !current.verdicts) return false;
    var rows = current.verdicts.slice().sort(function (a, b) { return b.final_score - a.final_score; });
    var win = current.winner;
    var top = win ? rows.filter(function (r) { return r.label === win; })[0] : null;

    var hero = el("div", "tv-res-hero" + (top ? " lane-" + top.label.toLowerCase() : ""));
    hero.appendChild(el("span", "tv-res-flag"));
    hero.appendChild(el("span", "tv-kicker", "Battle " + current.id + " · " + current.task.title));
    if (top) {
      var p = current.lanes[top.label];
      var st = laneState[top.label] || {};
      var word = resultWord(top);
      var shownName = p.display_name || "Agent " + top.label;
      hero.appendChild(el("span", "tv-res-pick", "Judge’s pick"));
      hero.appendChild(el("h2", "tv-res-name" + (shownName.length > 14 ? " is-long" : ""), shownName));
      hero.appendChild(el("span", "tv-res-model font-mono", (p.provider || "") + " · " + (p.model || "")));
      hero.appendChild(el("strong", "tv-res-word " + word.cls, word.text));
      hero.appendChild(el("p", "tv-res-answer font-mono", answerOf(top.label)));
      var score = el("div", "tv-res-score");
      var num = el("strong", "font-mono tabular-nums", "0.0");
      score.appendChild(num);
      score.appendChild(el("span", null, "/ 100"));
      hero.appendChild(score);
      if (bc) bc.count(num, top.final_score, pts, { from: 0, ms: 900, delay: reduced ? 0 : 500 });
      else num.textContent = pts(top.final_score);
      var facts = el("dl", "tv-res-facts");
      [["Time", secs(st.durationMs || p.duration_ms || 0)],
        ["Steps", String(st.steps || p.steps || 0)],
        ["Cost", usd(st.cost || p.cost_usd || 0)]].forEach(function (f) {
        var d = el("div");
        d.appendChild(el("dt", null, f[0]));
        d.appendChild(el("dd", "font-mono tabular-nums", f[1]));
        facts.appendChild(d);
      });
      hero.appendChild(facts);
      if (top.reason) hero.appendChild(el("p", "tv-res-reason", "Judge: " + top.reason));
    } else {
      hero.appendChild(el("span", "tv-res-pick", "Verdict"));
      hero.appendChild(el("h2", "tv-res-name", "No clear winner"));
      hero.appendChild(el("p", "tv-res-reason", "Top two scores within half a point"));
    }
    box.appendChild(hero);

    var list = el("ol", "tv-res-list");
    list.setAttribute("aria-label", "Classification");
    list.appendChild(el("li", "tv-res-listhead aa-label", "Final score · 70 correct, 15 speed, 15 cost"));
    rows.forEach(function (r, i) {
      var p = current.lanes[r.label] || {};
      var li = el("li", "tv-res-row lane-" + r.label.toLowerCase() + (r.label === win ? " is-winner" : ""));
      li.style.setProperty("--i", String(i));
      li.appendChild(el("span", "tv-res-pos", "P" + (i + 1)));
      li.appendChild(el("span", "tv-tag", r.label));
      var who = el("span", "tv-res-who");
      who.appendChild(el("strong", null, p.display_name || "Agent " + r.label));
      var line = el("span", "tv-res-line");
      var res = resultWord(r);
      line.appendChild(el("b", "tv-res-check " + res.cls, res.text));
      line.appendChild(el("span", "font-mono", answerOf(r.label)));
      who.appendChild(line);
      var bar = el("span", "tv-res-bar");
      var fill = el("i");
      fill.style.setProperty("--p", String(Math.max(0, Math.min(1, r.final_score / 100))));
      bar.appendChild(fill);
      who.appendChild(bar);
      li.appendChild(who);
      li.appendChild(el("span", "tv-res-val font-mono tabular-nums", pts(r.final_score)));
      list.appendChild(li);
    });
    box.appendChild(list);
    box.appendChild(el("p", "tv-res-note", "A replay: the TV takes no vote and the Elo does not move."));
    return top ? (current.lanes[top.label].display_name || "Agent " + top.label) : "";
  }

  async function sceneResults(tok) {
    if (resultsFor === false) return;
    var who = resultsFor;
    say(who ? who + " is the judge's pick in battle " + current.id + "." : "Battle " + current.id + ": no clear winner.");
    await sleep(hold(HOLD.results), tok);
  }

  var resultsFor = false;   /* drawn under the wipe; the winner's name for the announcement */

  /* ---------- 3. standings ---------- */

  var standings = null;

  function loadStandings() {
    return Promise.all([
      get("/api/leaderboard").then(ranked),
      eh ? within(function (options) { return eh.load("all", options); }).catch(function () { return null; }) : null,
      get("/api/stats").catch(function () { return {}; })
    ]).then(function (d) { standings = { rows: d[0].rows || [], history: d[1], stats: d[2].stats || {} }; return standings; });
  }

  function renderStandings(data) {
    var list = $("tvStandingsRows");
    list.textContent = "";
    var votes = data.stats.votes;
    $("tvStandingsSub").textContent = votes != null ? "Elo from " + nf.format(votes) + " blind votes and the seeded season" : "";
    var byslug = {};
    ((data.history && data.history.agents) || []).forEach(function (a) { byslug[a.slug] = a; });
    /* every agent: the rows share the height, and a long board drops the record line */
    list.classList.toggle("is-long", data.rows.length > 8);
    data.rows.forEach(function (r, i) {
      var li = el("li", "tv-st-row" + (i === 0 ? " is-leader" : ""));
      li.style.setProperty("--i", String(i));
      li.style.setProperty("--agent", ink(r.color));
      li.appendChild(el("span", "tv-st-pos", String(i + 1)));
      li.appendChild(el("span", "tv-st-chip"));
      var who = el("span", "tv-st-who");
      who.appendChild(el("strong", null, r.display_name));
      who.appendChild(el("span", null, r.wins + "W " + r.losses + "L " + r.ties + "T · " + (r.win_rate == null ? "–" : r.win_rate.toFixed(0)) + "% wins"));
      li.appendChild(who);
      var hist = byslug[r.slug];
      if (eh && hist) {
        var spark = eh.sparkline(hist, { width: 150, height: 44, count: 30 });
        spark.removeAttribute("tabindex");
        li.appendChild(spark);
      } else {
        li.appendChild(el("span"));
      }
      var elo = el("span", "tv-st-elo font-mono tabular-nums");
      elo.appendChild(el("strong", null, nf.format(r.elo)));
      if (r.elo_ci_low != null) elo.appendChild(el("span", null, nf.format(r.elo_ci_low) + "–" + nf.format(r.elo_ci_high)));
      li.appendChild(elo);
      list.appendChild(li);
    });
    var box = $("tvEloChart");
    box.textContent = "";
    if (eh && data.history) {
      /* the chart is zoomed for the room (tv.css), so its height is asked for in chart units */
      var zoom = parseFloat(window.getComputedStyle(box).zoom) || 1;
      var room = box.parentNode.clientHeight - box.offsetTop * zoom - 28;
      var height = Math.max(180, Math.floor(room / zoom));
      var api = eh.chart(box, data.history, { height: height, drawFrom: reduced ? null : data.history.seed_rounds, delay: 900 });
      box.querySelectorAll("[tabindex]").forEach(function (n) { n.removeAttribute("tabindex"); });
      return api;
    }
    return null;
  }

  async function sceneStandings(tok) {
    var data = standings;
    if (!data) return;
    say("Standings. " + data.rows.slice(0, 3).map(function (r, i) { return (i + 1) + ". " + r.display_name + ", " + r.elo + " Elo"; }).join("; ") + ".");
    await sleep(hold(HOLD.standings), tok);
  }

  /* ---------- 4. head to head ---------- */

  function renderH2H(matrix) {
    var box = $("tvRivalry");
    var grid = $("tvMatrix");
    box.textContent = "";
    grid.textContent = "";
    var rival = featuredRivalry(matrix, 5);
    if (!rival) {
      box.appendChild(el("p", "tv-h2h-empty", "No pair has met in a voted battle yet."));
      return null;
    }
    $("tvH2HSub").textContent = "Blind votes only · the pair among the leaders that met most";
    var games = rival.games;
    function side(agent, wins, cls) {
      var s = el("div", "tv-rv-side " + cls);
      s.style.setProperty("--agent", ink(agent.color));
      s.appendChild(el("span", "tv-rv-chip"));
      s.appendChild(el("strong", "tv-rv-name", agent.display_name));
      s.appendChild(el("span", "tv-rv-rate font-mono tabular-nums", "won " + Math.round(wins / games * 100) + "%"));
      return s;
    }
    var face = el("div", "tv-rv-face");
    face.appendChild(side(rival.a, rival.aWins, "is-a"));
    var mid = el("div", "tv-rv-score font-mono tabular-nums");
    var a = el("strong", null, "0");
    var b = el("strong", null, "0");
    mid.appendChild(a);
    mid.appendChild(el("span", null, "–"));
    mid.appendChild(b);
    face.appendChild(mid);
    face.appendChild(side(rival.b, rival.bWins, "is-b"));
    box.appendChild(face);
    var whole = function (v) { return String(Math.round(v)); };
    if (bc) {
      bc.count(a, rival.aWins, whole, { from: 0, ms: 900, delay: reduced ? 0 : 900 });
      bc.count(b, rival.bWins, whole, { from: 0, ms: 900, delay: reduced ? 0 : 900 });
    } else { a.textContent = rival.aWins; b.textContent = rival.bWins; }
    var tug = el("div", "tv-rv-tug");
    tug.setAttribute("aria-hidden", "true");
    [["is-a", rival.aWins, rival.a], ["is-t", rival.ties, null], ["is-b", rival.bWins, rival.b]].forEach(function (s) {
      var seg = el("span", s[0]);
      seg.style.flexGrow = String(s[1] || 0.0001);
      if (s[2]) seg.style.setProperty("--agent", ink(s[2].color));
      tug.appendChild(seg);
    });
    box.appendChild(tug);
    box.appendChild(el("p", "tv-rv-line", games + " meetings · " + rival.ties + (rival.ties === 1 ? " tie" : " ties")));

    var n = Math.min(5, matrix.agents.length);
    var table = el("table", "tv-mx");
    table.appendChild(el("caption", "tv-kicker", "Row agent's win rate against the column agent, a tie counts half · top " + n));
    var head = el("tr");
    head.appendChild(el("th"));
    for (var c = 0; c < n; c++) {
      var th = el("th", "tv-mx-col");
      th.scope = "col";
      th.style.setProperty("--agent", ink(matrix.agents[c].color));
      th.appendChild(el("span", null, matrix.agents[c].display_name));
      head.appendChild(th);
    }
    table.appendChild(head);
    for (var r = 0; r < n; r++) {
      var tr = el("tr");
      tr.style.setProperty("--i", String(r));
      var rh = el("th", "tv-mx-row", matrix.agents[r].display_name);
      rh.scope = "row";
      rh.style.setProperty("--agent", ink(matrix.agents[r].color));
      tr.appendChild(rh);
      for (var k = 0; k < n; k++) {
        var cell = matrix.cells[r] && matrix.cells[r][k];
        var td = el("td", "tv-mx-cell");
        if (r === k) td.classList.add("is-self");
        else if (!cell || cell.win_rate == null) { td.classList.add("is-none"); td.textContent = "–"; }
        else {
          td.style.setProperty("--w", String(cell.win_rate / 100));
          td.classList.add(cell.win_rate > 50 ? "is-up" : cell.win_rate < 50 ? "is-down" : "is-even");
          td.appendChild(el("strong", "font-mono tabular-nums", Math.round(cell.win_rate) + "%"));
          td.appendChild(el("span", "font-mono", cell.wins + "–" + cell.losses));
        }
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    grid.appendChild(table);
    return rival;
  }

  var matrixData = null;

  async function sceneH2H(tok) {
    if (!matrixData) return;
    var rival = featuredRivalry(matrixData, 5);
    if (rival) say("Head to head: " + rival.a.display_name + " " + rival.aWins + ", " + rival.b.display_name + " " + rival.bWins + ".");
    await sleep(hold(HOLD.h2h), tok);
  }

  /* ---------- the loop ---------- */

  var token = null;
  var SCENES = { battle: sceneBattle, results: sceneResults, standings: sceneStandings, h2h: sceneH2H };

  /* what has to be on the stage before the wipe uncovers it */
  function prepare(name) {
    if (name === "results") return Promise.resolve(current && current.verdicts ? "ok" : null);
    if (name === "standings") return loadStandings().then(function () { return "ok"; }).catch(function () { return null; });
    if (name === "h2h") {
      return get("/api/leaderboard/matrix").then(function (m) { matrixData = m; return "ok"; }).catch(function () { return null; });
    }
    return Promise.resolve("ok");
  }

  function paint(name) {
    if (name === "results") resultsFor = renderResults();
    else if (name === "standings") renderStandings(standings);
    else if (name === "h2h") renderH2H(matrixData);
    else if (name === "battle") {
      $("tvSceneBattle").classList.add("is-slate");
      $("tvSlateKicker").textContent = "Up next";
      $("tvSlateTitle").textContent = "Drawing the grid…";
      $("tvSlatePrompt").textContent = "";
      $("tvSlateGrid").textContent = "";
    }
  }

  /* one scene, start to finish. Anything that goes wrong in it (an answer with a figure missing,
     a chart that cannot be drawn) costs that scene and never the loop */
  async function play(scene) {
    if (!(await prepare(scene))) return;
    /* paused while the scene was loading: what is on screen stays until the show goes on */
    while (paused) await sleep(0);
    token = newToken();
    var tok = token;
    setRail(scene, 0);
    try {
      await wipe(scene, LABELS[scene], function () { paint(scene); });
      /* refreshed while it is hidden under the race, so it never jumps on screen */
      if (scene === "battle") loadTicker().catch(function () {});
      var timed = { results: HOLD.results, standings: HOLD.standings, h2h: HOLD.h2h }[scene];
      setRail(scene, timed ? hold(timed) : 0);
      await SCENES[scene](tok);
    } catch (err) {
      await sleep(1500, tok);
    }
  }

  async function run() {
    var name = "battle";
    for (;;) {
      await play(name);
      name = nextScene(name);
    }
  }

  /* ---------- keys ---------- */

  /* rows and cards still on their way in are put where they belong, so a pause never holds a
     half-drawn screen; the segment rail keeps its place */
  function settle() {
    if (!stage.getAnimations) return;
    stage.getAnimations({ subtree: true }).forEach(function (a) {
      var timing = a.effect && a.effect.getComputedTiming();
      if (timing && isFinite(timing.endTime) && a.animationName !== "tvHold") a.finish();
    });
  }

  function renderPause() {
    var pb = $("tvTouchPause");
    if (pb) pb.textContent = paused || pausePending ? "Play" : "Pause";
    renderOnAir();
  }

  function applyPendingPause() {
    if (!pausePending) return;
    pausePending = false;
    setPaused(true);
  }

  function setPaused(value) {
    /* a pause during the wipe would freeze the stripes over the whole stage, and the start lights
       and the verdict cannot be stopped halfway: it starts once they are done (a second press,
       or Next, cancels it) */
    if (value && (wiping || setPiece)) { pausePending = !pausePending; renderPause(); return; }
    pausePending = false;
    if (value === paused) { renderPause(); return; }
    if (value) { pausedAt = performance.now(); paused = true; settle(); }
    else { pausedTotal += performance.now() - pausedAt; paused = false; }
    root.classList.toggle("is-paused", paused);
    renderPause();
    say(paused ? "Paused." : "Playing.");
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) { if (document.exitFullscreen) document.exitFullscreen(); }
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
  }

  /* window, capture phase: ahead of the S-10 handlers on document, which would take
     Space and Escape for the start lights and the verdict */
  window.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key;
    var handled = true;
    if (k === " " || k === "Spacebar" || k === "k" || k === "K") setPaused(!(paused || pausePending));
    else if (k === "n" || k === "N" || k === "ArrowRight") {
      /* during a wipe the next scene is already on its way: skipping it unseen would be a jump */
      pausePending = false;
      if (paused) setPaused(false); else renderPause();
      if (!wiping) { if (token) token.cancel(); pump(); }
    }
    else if (k === "f" || k === "F") toggleFullscreen();
    else if (k === "Escape") { window.location.href = "/"; }
    else handled = false;
    showHint();
    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  /* touch controls: the same actions as the keys */
  document.querySelectorAll("#tvTouchbar button[data-key]").forEach(function (b) {
    b.addEventListener("click", function () {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: b.getAttribute("data-key") }));
    });
  });

  showHint();
  run();
})();
