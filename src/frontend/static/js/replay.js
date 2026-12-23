/* AgentArena — battle replay at a chosen speed (replay.js, S-04)

   The page reads the finished battle's whole event list once (the stream at ?speed=1000 sends
   every event within a fraction of a second) and plays it back on its own clock. Every event
   carries `duration_ms`, the agent time since the start, so the replay applies the events up to
   the clock's position. The speed buttons (0.5x to 8x) change the pace at once; the timeline
   seeks, and seeking back rebuilds the lanes from the first event.

   Names come from GET /api/battles/<id>, which stays blind until this visitor voted on the
   battle page. Model output goes into the page with textContent only.
*/
(function () {
  "use strict";

  var page = document.getElementById("replayPage");
  if (!page) return;
  var battleId = page.dataset.battleId;

  var SPEEDS = [0.5, 1, 2, 4, 8];
  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var lanes = window.AgentArena.lanes;
  var bc = window.AgentArena.broadcast || null;
  var order = [];        /* the running order, as on the battle page */

  var meta = null;       /* task, max steps and the names (when this visitor voted) */
  var labels = [];
  var events = [];
  var total = 0;         /* agent ms of the last event */
  var next = 0;          /* index of the first event not applied yet */
  var pos = 0;           /* the replay clock, in agent ms */
  var speed = 1;
  var playing = false;
  var lastFrame = null;
  var frameId = 0;       /* the one pending animation frame */
  var laneState = {};
  var activeMobileLane = null;

  function $(id) { return document.getElementById(id); }

  var el = lanes.el;
  var seconds = lanes.seconds;

  function announce(text) {
    var live = $("liveAnnouncer");
    if (live) live.textContent = text;
  }

  /* ---------- reading the events ---------- */

  /* The stream body as a list of {type, ...data}, in order. */
  function parseSse(text) {
    var out = [];
    text.split("\n\n").forEach(function (block) {
      var type = null;
      var data = null;
      block.split("\n").forEach(function (line) {
        if (line.indexOf("event: ") === 0) type = line.slice(7);
        else if (line.indexOf("data: ") === 0) data = JSON.parse(line.slice(6));
      });
      if (type && data) {
        data.type = type;
        out.push(data);
      }
    });
    return out;
  }

  /* ---------- lanes (race-lanes.js, the battle page's markup and classes) ---------- */

  function identity(label) {
    var p = meta.participants[label];
    return p && p.display_name ? p : null;
  }

  function laneName(label) {
    var who = identity(label);
    return who ? who.display_name : "Agent " + label;
  }

  function selectMobileLane(label) {
    activeMobileLane = label;
    document.querySelectorAll("#laneMobileTabs .lane-tab").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.lane === label ? "true" : "false");
    });
    document.querySelectorAll("#battleLanesGrid .battle-lane").forEach(function (lane) {
      lane.classList.toggle("is-mobile-active", lane.dataset.lane === label);
    });
  }

  /* Back to the start: empty lanes, nothing applied. */
  function resetLanes() {
    var race = $("raceBarTracks");
    var tabs = $("laneMobileTabs");
    var grid = $("battleLanesGrid");
    race.textContent = "";
    tabs.textContent = "";
    grid.textContent = "";
    grid.dataset.lanes = String(labels.length);
    laneState = {};
    order = labels.slice();
    labels.forEach(function (label, idx) {
      laneState[label] = { status: "Waiting", steps: 0, tokens: 0, cost: 0, durationMs: 0, running: false, finish: 0 };
      race.appendChild(lanes.towerRow(label, laneName(label), meta.maxSteps, idx + 1));
      tabs.appendChild(lanes.tab(label, idx === 0, selectMobileLane));
      grid.appendChild(lanes.lane(label, laneName(label), idx === 0));
    });
    if (activeMobileLane) selectMobileLane(activeMobileLane);
    next = 0;
  }

  /* ---------- applying events ---------- */

  var money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var nf = new Intl.NumberFormat("en-US");

  function drawLane(label) {
    var st = laneState[label];
    lanes.setStatus(label, st.status);
    $("laneTokens-" + label).textContent = nf.format(st.tokens);
    $("raceCost-" + label).textContent = money.format(st.cost);
    $("raceFill-" + label).style.setProperty("--p", String(Math.min(100, Math.round((st.steps / meta.maxSteps) * 100))));
    drawLaneTime(label);
  }

  function drawLaneTime(label) {
    var st = laneState[label];
    $("raceTime-" + label).textContent = seconds(st.running ? pos : st.durationMs);
  }

  function drawOrder() {
    if (!bc) return;
    order = bc.raceOrder(laneState, order);
    var wrap = $("raceBarTracks");
    order.forEach(function (label, i) {
      var row = $("raceRow-" + label);
      if (wrap.children[i] !== row) wrap.insertBefore(row, wrap.children[i] || null);
      $("racePos-" + label).textContent = "P" + (i + 1);
    });
  }

  function apply(ev, follow) {
    if (ev.type === "judge_result") {
      ev.verdicts.forEach(function (v) {
        var pill = $("laneStatus-" + v.label);
        if (pill) {
          /* shown only now: until the verdict the large words already say what the lane does */
          pill.textContent += ", " + v.final_score.toFixed(1);
          pill.classList.add("is-scored");
        }
      });
      if (ev.winner_label && $("lane-" + ev.winner_label)) {
        var lane = $("lane-" + ev.winner_label);
        lane.classList.add("is-winner");
        $("laneName-" + ev.winner_label).parentNode.appendChild(crownSvg());
      }
      return;
    }
    var label = ev.participant_label;
    var st = label && laneState[label];
    if (!st) return;
    if (ev.step != null) st.steps = Math.max(st.steps, ev.step);
    st.tokens = lanes.tokenTotal(st.tokens, ev);
    if (ev.cost_usd != null) st.cost = Math.max(st.cost, ev.cost_usd);
    if (ev.type === "agent_started") {
      st.status = "Running";
      st.running = true;
    } else if (ev.type === "agent_finished" || ev.type === "agent_error") {
      st.status = ev.type === "agent_error" ? "Error" : ev.status === "limit" ? "Step limit" : "Done";
      st.running = false;
      st.durationMs = ev.duration_ms || pos;
      if (ev.status === "limit") st.steps = Math.max(st.steps, ev.steps || 0);
      else if (st.status === "Done") {
        st.finish = 1 + labels.filter(function (l) { return laneState[l].finish; }).length;
      }
    }
    lanes.addStep(label, ev, meta.maxSteps, follow);
    drawLane(label);
    drawOrder();
  }

  /* ---------- the clock ---------- */

  function setStatus(text, cls) {
    var pill = $("battleStatusPill");
    pill.className = "status-pill " + cls;
    pill.textContent = "";
    if (cls === "status-running") {
      var dot = el("span", "dot-live");
      dot.setAttribute("aria-hidden", "true");
      pill.appendChild(dot);
    }
    pill.appendChild(document.createTextNode(text));
  }

  function crownSvg() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "lane-crown");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Winner");
    var flag = document.createElementNS(ns, "path");
    flag.setAttribute("d", "M2 1h1.5v14H2zM3.5 2h2.75v2.33H3.5zM9 2h2.75v2.33H9zM6.25 4.33H9v2.34H6.25zM11.75 4.33h2.75v2.34h-2.75zM3.5 6.67h2.75V9H3.5zM9 6.67h2.75V9H9z");
    flag.setAttribute("fill", "currentColor");
    svg.appendChild(flag);
    return svg;
  }

  function drawClock() {
    $("battleClockVal").textContent = seconds(pos);
    var seek = $("replaySeek");
    seek.value = String(total ? Math.round((pos / total) * 1000) : 0);
    seek.style.setProperty("--fill", seek.value / 10 + "%");
    seek.setAttribute("aria-valuetext", seconds(pos) + " of " + seconds(total));
    labels.forEach(drawLaneTime);
  }

  /* Move the clock to `t` (agent ms): back means rebuild from the start, forward applies the
     events in between. Only a live forward move follows the newest card. */
  function seek(t, follow) {
    t = Math.max(0, Math.min(total, t));
    if (t < pos) resetLanes();
    pos = t;
    while (next < events.length && events[next].duration_ms <= pos) {
      apply(events[next], follow);
      next += 1;
    }
    drawClock();
    if (pos >= total) finish();
    else if (!playing) $("replayPlay").querySelector("span").textContent = "Play";
  }

  function finish() {
    var judged = events.filter(function (e) { return e.type === "judge_result"; })[0];
    setPlaying(false);
    setStatus("Finished", "status-finished");
    $("replayPlay").querySelector("span").textContent = "Replay";
    if (judged && judged.winner_label) announce("Replay finished. The judge picked Agent " + judged.winner_label + ".");
  }

  function frame(now) {
    if (!playing) return;
    if (lastFrame !== null) seek(pos + (now - lastFrame) * speed, true);
    lastFrame = now;
    if (playing) frameId = window.requestAnimationFrame(frame);
  }

  function setPlaying(on) {
    playing = on;
    lastFrame = null;
    window.cancelAnimationFrame(frameId);  /* Restart while playing must not add a second loop */
    var btn = $("replayPlay");
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.querySelector("i").className = on ? "bi bi-pause-fill" : "bi bi-play-fill";
    btn.querySelector("span").textContent = on ? "Pause" : "Play";
    if (on) {
      setStatus("Playing", "status-running");
      frameId = window.requestAnimationFrame(frame);
    } else if (pos < total) {
      setStatus("Paused", "aa-badge-neutral");
    }
  }

  function setSpeed(value) {
    speed = value;
    document.querySelectorAll("#replaySpeed button").forEach(function (b) {
      var on = Number(b.dataset.speed) === value;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    try { localStorage.setItem("aa-replay-rate", String(value)); } catch (e) { /* private mode */ }
  }

  function wireControls() {
    var play = $("replayPlay");
    var restart = $("replayRestart");
    var seekEl = $("replaySeek");
    play.disabled = false;
    restart.disabled = false;
    seekEl.disabled = false;

    play.addEventListener("click", function () {
      if (pos >= total) seek(0, false);
      setPlaying(!playing);
    });
    restart.addEventListener("click", function () {
      seek(0, false);
      setPlaying(true);
    });
    seekEl.addEventListener("input", function () {
      seek((Number(seekEl.value) / 1000) * total, false);
      if (!playing && pos < total) setStatus("Paused", "aa-badge-neutral");
    });
  }

  /* ---------- loading ---------- */

  function stateBox() {
    var box = $("battleStateBox");
    box.hidden = false;
    return box;
  }

  function showHeader() {
    var task = meta.task;
    var category = window.AgentArena.categoryLabels[task.category] || task.category;
    var difficulty = task.difficulty.charAt(0).toUpperCase() + task.difficulty.slice(1);
    $("battleTaskTitle").textContent = task.title;
    document.title = task.title + " — Replay — AgentArena";
    $("battleTaskPrompt").textContent = task.prompt;
    syncPrompt();
    $("battleTaskCategory").textContent = category;
    $("battleTaskCategory").hidden = false;
    $("battleTaskDifficulty").textContent = difficulty;
    $("battleTaskDifficulty").hidden = false;
    $("raceMax").textContent = "Steps used, max " + meta.maxSteps;
  }

  function start(state, body) {
    events = parseSse(body);
    total = events.length ? events[events.length - 1].duration_ms : 0;
    $("replayTotal").textContent = " / " + seconds(total);
    var box = $("battleStateBox");
    box.textContent = "";
    box.hidden = true;
    resetLanes();
    pos = 0;
    drawClock();
    wireControls();
    if (!reduced) setPlaying(true);
  }

  function notFinished() {
    var box = stateBox();
    box.textContent = "";
    var note = el("div", "aa-state aa-state-empty");
    note.appendChild(document.createTextNode("This battle has not finished yet, so there is nothing to replay. "));
    var link = el("a", null, "Watch it live");
    link.href = "/battle/" + battleId;
    note.appendChild(link);
    box.appendChild(note);
    $("battleTaskTitle").textContent = meta.task.title;
    setStatus("Not finished", "aa-badge-neutral");
  }

  function nothingToReplay() {
    var box = stateBox();
    box.textContent = "";
    box.appendChild(el("div", "aa-state aa-state-empty",
      "The demo cannot answer your own task, so there is nothing to replay."));
    $("battleTaskTitle").textContent = meta.task.title;
    setStatus("Not scored", "aa-badge-neutral");
  }

  function load() {
    window.AgentArena.showLoading(stateBox(), "Loading the replay…");
    window.AgentArena.fetchJson("/api/battles/" + battleId).then(function (state) {
      meta = { task: state.battle.task, maxSteps: state.battle.max_steps, participants: {} };
      labels = [];
      state.participants.forEach(function (p) {
        labels.push(p.label);
        meta.participants[p.label] = { display_name: p.display_name, model: p.model };
      });
      activeMobileLane = labels[0];
      if (state.battle.status !== "finished") return notFinished();
      if (state.battle.unscripted) return nothingToReplay();
      showHeader();
      return fetch("/api/battles/" + battleId + "/stream?speed=1000").then(function (res) {
        if (!res.ok) throw new Error("Request failed (" + res.status + ")");
        return res.text();
      }).then(function (body) { start(state, body); });
    }).catch(function (err) {
      window.AgentArena.showError(stateBox(), "The replay could not be loaded. " + err.message, load);
    });
  }

  /* bound once: a retried load runs showHeader again */
  var syncPrompt = lanes.promptToggle($("battleTaskPrompt"), $("promptToggle"));
  document.querySelectorAll("#replaySpeed button").forEach(function (b) {
    b.addEventListener("click", function () { setSpeed(Number(b.dataset.speed)); });
  });
  var saved = null;
  try { saved = Number(localStorage.getItem("aa-replay-rate")); } catch (e) { /* private mode */ }
  setSpeed(SPEEDS.indexOf(saved) !== -1 ? saved : 1);
  load();
})();
