/* AgentArena — battle replay with a speed slider (replay.js, S-04)

   The page reads the finished battle's whole event list once (the stream at ?speed=1000 sends
   every event within a fraction of a second) and plays it back on its own clock. Every event
   carries `duration_ms`, the agent time since the start, so the replay applies the events up to
   the clock's position. The speed slider (0.25x to 8x) changes the pace at once; the timeline
   seeks, and seeking back rebuilds the lanes from the first event.

   Names come from GET /api/battles/<id>, which stays blind until this visitor voted on the
   battle page. Model output goes into the page with textContent only.
*/
(function () {
  "use strict";

  var page = document.getElementById("replayPage");
  if (!page) return;
  var battleId = page.dataset.battleId;

  var SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
  var nf = new Intl.NumberFormat("en-US");
  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var meta = null;       /* task, max steps and the names (when this visitor voted) */
  var labels = [];
  var events = [];
  var total = 0;         /* agent ms of the last event */
  var next = 0;          /* index of the first event not applied yet */
  var pos = 0;           /* the replay clock, in agent ms */
  var speed = 1;
  var playing = false;
  var lastFrame = null;
  var laneState = {};
  var activeMobileLane = null;

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function icon(className) {
    var i = el("i", className);
    i.setAttribute("aria-hidden", "true");
    return i;
  }

  function seconds(ms) {
    return (ms / 1000).toFixed(2) + "s";
  }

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

  /* ---------- lanes (the battle page's markup and classes, battle.css) ---------- */

  function identity(label) {
    var p = meta.participants[label];
    return p && p.display_name ? p : null;
  }

  function buildRaceRow(label) {
    var row = el("div", "race-track-row lane-" + label.toLowerCase());
    row.id = "raceRow-" + label;
    var nameCol = el("div", "race-name");
    var tag = el("span", "lane-tag", label);
    tag.setAttribute("aria-hidden", "true");
    nameCol.appendChild(tag);
    nameCol.appendChild(el("span", null, identity(label) ? identity(label).display_name : "Agent " + label));
    var track = el("div", "race-track");
    track.style.setProperty("--n", String(meta.maxSteps));
    var fill = el("div", "race-fill lane-" + label.toLowerCase());
    fill.id = "raceFill-" + label;
    track.appendChild(fill);
    var count = el("div", "race-count tabular-nums font-mono", "0 / " + meta.maxSteps);
    count.id = "raceCount-" + label;
    var time = el("div", "race-time tabular-nums font-mono", "0.00s");
    time.id = "raceTime-" + label;
    row.appendChild(nameCol);
    row.appendChild(track);
    row.appendChild(count);
    row.appendChild(time);
    return row;
  }

  function buildTab(label, idx) {
    var li = el("li");
    var btn = el("button", "lane-tab");
    btn.type = "button";
    btn.dataset.lane = label;
    btn.setAttribute("aria-pressed", idx === 0 ? "true" : "false");
    btn.setAttribute("aria-controls", "lane-" + label);
    var top = el("span", "d-inline-flex align-items-center gap-1");
    var tag = el("span", "lane-tag lane-" + label.toLowerCase(), label);
    tag.setAttribute("aria-hidden", "true");
    top.appendChild(tag);
    var name = el("span");
    name.appendChild(el("span", "tab-word", "Agent "));
    name.appendChild(document.createTextNode(label));
    top.appendChild(name);
    var st = el("span", "tab-status", "Waiting");
    st.id = "tabStatus-" + label;
    btn.appendChild(top);
    btn.appendChild(st);
    btn.addEventListener("click", function () { selectMobileLane(label); });
    li.appendChild(btn);
    return li;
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

  function buildLane(label, idx) {
    var who = identity(label);
    var lane = el("section", "battle-lane lane-" + label.toLowerCase() + (label === activeMobileLane || (!activeMobileLane && idx === 0) ? " is-mobile-active" : ""));
    lane.id = "lane-" + label;
    lane.dataset.lane = label;
    lane.setAttribute("aria-labelledby", "laneName-" + label);

    var header = el("div", "lane-header");
    var ident = el("div", "lane-identity");
    var nameWrap = el("div", "lane-name-wrap");
    var tag = el("span", "lane-tag lane-tag-lg", label);
    tag.setAttribute("aria-hidden", "true");
    nameWrap.appendChild(tag);
    var textWrap = el("div");
    textWrap.style.minWidth = "0";
    var nameRow = el("div", "lane-name-row");
    var nameEl = el("h2", "lane-name", who ? who.display_name : "Agent " + label);
    nameEl.id = "laneName-" + label;
    var crownSlot = el("span", "d-inline-flex");
    crownSlot.id = "laneCrownSlot-" + label;
    nameRow.appendChild(nameEl);
    nameRow.appendChild(crownSlot);
    textWrap.appendChild(nameRow);
    textWrap.appendChild(el("span", "lane-model-sub", who ? who.model : "Identity hidden until you vote"));
    nameWrap.appendChild(textWrap);
    var pill = el("span", "status-pill aa-badge-neutral", "Waiting");
    pill.id = "laneStatus-" + label;
    ident.appendChild(nameWrap);
    ident.appendChild(pill);

    var metrics = el("div", "lane-metrics tabular-nums");
    [["Time", "laneTime-", "0.00s"], ["Steps", "laneSteps-", "0"], ["Tokens", "laneTokens-", "0"], ["Cost", "laneCost-", "$0.0000"]].forEach(function (m) {
      var cell = el("div");
      cell.appendChild(el("span", null, m[0]));
      var val = el("span", "lane-metric-val font-mono", m[2]);
      val.id = m[1] + label;
      cell.appendChild(val);
      metrics.appendChild(cell);
    });

    var score = el("div", "lane-score");
    score.appendChild(el("span", "lane-score-label", "Score"));
    var scoreVal = el("span", "lane-score-val font-mono tabular-nums is-pending", "Pending");
    scoreVal.id = "laneScoreVal-" + label;
    score.appendChild(scoreVal);

    header.appendChild(ident);
    header.appendChild(metrics);
    header.appendChild(score);

    var timeline = el("div", "lane-timeline");
    timeline.id = "laneTimeline-" + label;
    timeline.tabIndex = 0;
    timeline.setAttribute("role", "region");
    timeline.setAttribute("aria-label", "Steps of Agent " + label);
    var wait = el("div", "lane-wait", "Waiting for the first step…");
    wait.id = "laneWait-" + label;
    timeline.appendChild(wait);

    lane.appendChild(header);
    lane.appendChild(timeline);
    return lane;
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
    labels.forEach(function (label, idx) {
      laneState[label] = { status: "Waiting", steps: 0, tokens: 0, cost: 0, durationMs: 0, running: false };
      race.appendChild(buildRaceRow(label));
      tabs.appendChild(buildTab(label, idx));
      grid.appendChild(buildLane(label, idx));
    });
    if (activeMobileLane) selectMobileLane(activeMobileLane);
    next = 0;
  }

  /* ---------- step cards ---------- */

  function cardHead(leftIcon, leftText, rightText) {
    var head = el("div", "step-card-head");
    var left = el("span");
    left.appendChild(icon(leftIcon + " me-1"));
    left.appendChild(document.createTextNode(leftText));
    head.appendChild(left);
    if (rightText) head.appendChild(el("span", "tabular-nums font-mono", rightText));
    return head;
  }

  function codeBlock(text, label) {
    var pre = el("pre", "step-pre font-mono", text || "");
    pre.tabIndex = 0;
    pre.setAttribute("role", "region");
    pre.setAttribute("aria-label", label);
    return pre;
  }

  function stepCard(ev) {
    var card = el("div", "step-card");
    if (ev.type === "model_call") {
      card.classList.add("step-card-thinking");
      card.appendChild(cardHead("bi bi-chat-left-text", "Thinking · Step " + ev.step,
        nf.format(ev.input_tokens || 0) + " in / " + nf.format(ev.output_tokens || 0) + " out"));
      card.appendChild(el("p", "step-text" + (ev.text ? "" : " text-muted-custom"), ev.text || "No text, the model went straight to a tool call."));
    } else if (ev.type === "tool_call") {
      card.classList.add("step-card-tool");
      card.appendChild(cardHead(ev.tool === "python_exec" ? "bi bi-terminal" : "bi bi-calculator", "Calls " + ev.tool, "Step " + ev.step));
      card.appendChild(codeBlock(ev.arguments, "Arguments for " + ev.tool));
    } else if (ev.type === "tool_result") {
      var failed = ev.ok === false;
      card.classList.add("step-card-result");
      if (failed) card.classList.add("is-error");
      card.appendChild(cardHead(failed ? "bi bi-x-circle text-danger" : "bi bi-check2-circle text-success", (failed ? "Failed: " : "Result: ") + ev.tool, ""));
      card.appendChild(codeBlock(ev.output == null || ev.output === "" ? "(no output)" : String(ev.output), "Output of " + ev.tool));
    } else if (ev.type === "agent_finished" && ev.status === "limit") {
      card.classList.add("step-card-limit");
      card.appendChild(cardHead("bi bi-sign-stop", "Step limit", seconds(ev.duration_ms || 0)));
      card.appendChild(el("p", "step-final-answer is-empty", "No final answer"));
    } else if (ev.type === "agent_finished") {
      card.classList.add("step-card-final");
      card.appendChild(cardHead("bi bi-flag-fill", "Final answer", seconds(ev.duration_ms || 0)));
      card.appendChild(el("div", "step-final-answer font-mono" + (ev.final_answer ? "" : " is-empty"), ev.final_answer || "(empty answer)"));
    } else if (ev.type === "agent_error") {
      card.classList.add("step-card-error");
      card.appendChild(cardHead("bi bi-exclamation-triangle-fill", "Agent stopped", seconds(ev.duration_ms || 0)));
      card.appendChild(el("p", "step-text", ev.error || ev.text || "Agent execution failed."));
    } else {
      return null;
    }
    return card;
  }

  function appendCard(label, card, follow) {
    var timeline = $("laneTimeline-" + label);
    var wait = $("laneWait-" + label);
    if (wait) wait.remove();
    timeline.appendChild(card);
    if (follow) timeline.scrollTop = timeline.scrollHeight;
  }

  /* ---------- applying events ---------- */

  function pillClass(status) {
    return { Done: "status-finished", Error: "status-error", "Step limit": "status-limit", Running: "status-running" }[status] || "aa-badge-neutral";
  }

  function drawLane(label) {
    var st = laneState[label];
    var pill = $("laneStatus-" + label);
    pill.className = "status-pill " + pillClass(st.status);
    pill.textContent = st.status;
    $("tabStatus-" + label).textContent = st.status;
    $("laneSteps-" + label).textContent = String(st.steps);
    $("laneTokens-" + label).textContent = nf.format(st.tokens);
    $("laneCost-" + label).textContent = usd.format(st.cost);
    $("raceFill-" + label).style.setProperty("--p", String(Math.min(100, Math.round((st.steps / meta.maxSteps) * 100))));
    $("raceCount-" + label).textContent = st.steps + " / " + meta.maxSteps;
    $("raceRow-" + label).dataset.status = st.status;
    drawLaneTime(label);
  }

  function drawLaneTime(label) {
    var st = laneState[label];
    var ms = st.running ? pos : st.durationMs;
    $("laneTime-" + label).textContent = seconds(ms);
    $("raceTime-" + label).textContent = seconds(ms);
  }

  function crownSvg() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "lane-crown is-shown");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Winner");
    [["M2 1h1.5v14H2z", "currentColor"], ["M3.5 2h2.75v2.33H3.5zM9 2h2.75v2.33H9zM6.25 4.33H9v2.34H6.25zM11.75 4.33h2.75v2.34h-2.75zM3.5 6.67h2.75V9H3.5zM9 6.67h2.75V9H9z", "currentColor"]].forEach(function (d) {
      var path = document.createElementNS(ns, "path");
      path.setAttribute("d", d[0]);
      path.setAttribute("fill", d[1]);
      svg.appendChild(path);
    });
    var frame = document.createElementNS(ns, "path");
    frame.setAttribute("d", "M3.5 2h11v7h-11z");
    frame.setAttribute("fill", "none");
    frame.setAttribute("stroke", "currentColor");
    svg.appendChild(frame);
    return svg;
  }

  function apply(ev, follow) {
    if (ev.type === "judge_result") {
      ev.verdicts.forEach(function (v) {
        var val = $("laneScoreVal-" + v.label);
        if (!val) return;
        val.classList.remove("is-pending");
        val.textContent = v.final_score.toFixed(1);
      });
      if (ev.winner_label && $("lane-" + ev.winner_label)) {
        $("lane-" + ev.winner_label).classList.add("is-winner");
        $("laneCrownSlot-" + ev.winner_label).appendChild(crownSvg());
      }
      return;
    }
    var label = ev.participant_label;
    var st = label && laneState[label];
    if (!st) return;
    if (ev.step != null) st.steps = Math.max(st.steps, ev.step);
    if (ev.type === "model_call") st.tokens += (ev.input_tokens || 0) + (ev.output_tokens || 0);
    if (ev.type === "agent_finished" && st.tokens === 0) st.tokens = (ev.input_tokens || 0) + (ev.output_tokens || 0);
    if (ev.cost_usd != null) st.cost = Math.max(st.cost, ev.cost_usd);
    if (ev.type === "agent_started") {
      st.status = "Running";
      st.running = true;
    } else if (ev.type === "agent_finished" || ev.type === "agent_error") {
      st.status = ev.type === "agent_error" ? "Error" : ev.status === "limit" ? "Step limit" : "Done";
      st.running = false;
      st.durationMs = ev.duration_ms || pos;
      if (ev.status === "limit") st.steps = Math.max(st.steps, ev.steps || 0);
    }
    var card = stepCard(ev);
    if (card) appendCard(label, card, follow);
    drawLane(label);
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
    if (playing) window.requestAnimationFrame(frame);
  }

  function setPlaying(on) {
    playing = on;
    lastFrame = null;
    var btn = $("replayPlay");
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.querySelector("i").className = on ? "bi bi-pause-fill" : "bi bi-play-fill";
    btn.querySelector("span").textContent = on ? "Pause" : "Play";
    if (on) {
      setStatus("Playing", "status-running");
      window.requestAnimationFrame(frame);
    } else if (pos < total) {
      setStatus("Paused", "aa-badge-neutral");
    }
  }

  function setSpeed(index) {
    speed = SPEEDS[index];
    var text = speed + "×";
    $("replaySpeedOut").textContent = text;
    $("replaySpeed").setAttribute("aria-valuetext", speed + " times");
    $("replaySpeed").style.setProperty("--fill", (index / (SPEEDS.length - 1)) * 100 + "%");
    try { localStorage.setItem("aa-replay-speed", String(index)); } catch (e) { /* private mode */ }
  }

  function wireControls() {
    var play = $("replayPlay");
    var restart = $("replayRestart");
    var seekEl = $("replaySeek");
    var speedEl = $("replaySpeed");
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
    speedEl.addEventListener("input", function () { setSpeed(Number(speedEl.value)); });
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
    $("battleTaskCategory").textContent = category;
    $("battleTaskCategory").className = "aa-badge " + window.AgentArena.getCategoryBadgeClass(category);
    $("battleTaskDifficulty").textContent = difficulty;
    $("battleTaskDifficulty").className = "aa-badge " + window.AgentArena.getDifficultyBadgeClass(difficulty);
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
      showHeader();
      return fetch("/api/battles/" + battleId + "/stream?speed=1000").then(function (res) {
        if (!res.ok) throw new Error("Request failed (" + res.status + ")");
        return res.text();
      }).then(function (body) { start(state, body); });
    }).catch(function (err) {
      window.AgentArena.showError(stateBox(), "The replay could not be loaded. " + err.message, load);
    });
  }

  var saved = null;
  try { saved = localStorage.getItem("aa-replay-speed"); } catch (e) { /* private mode */ }
  if (saved !== null && SPEEDS[Number(saved)] !== undefined) $("replaySpeed").value = saved;
  setSpeed(Number($("replaySpeed").value));
  load();
})();
