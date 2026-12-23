/* AgentArena — the battle page as a live broadcast (battle-broadcast.js, S-10)

   battle.js owns the data; this file only stages it. battle.js calls window.AgentArena.broadcast:
     startLights(stage)        five red lights, then "lights out"; resolves when the race may start
     race(ev, laneState, name) after every lane event: running order (FLIP), finish flags, callouts
                               (callouts only where the page has #bcLowerThirds: Arena TV)
     count(node, to, fmt)      a number that counts up to its new value
     verdict(rows, name)       the staged judge verdict over a dimmed board; resolves when it is done
     flip(node, apply, delay)  turns a name block over and swaps its text at the edge
     reset()                   a replay: clears every timer and overlay
   With prefers-reduced-motion every piece has a static equivalent: the start is skipped (no plate),
   numbers jump to their value, rows swap without moving and the verdict is not staged.
*/
(function () {
  "use strict";

  var AA = window.AgentArena = window.AgentArena || {};
  var EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

  /* ---------- pure helpers (tested in Node) ---------- */

  /* the race clock: M:SS.t */
  function clockText(ms) {
    var t = Math.max(0, Math.floor((ms || 0) / 100));
    var s = Math.floor(t / 10);
    var sec = s % 60;
    return Math.floor(s / 60) + ":" + (sec < 10 ? "0" : "") + sec + "." + (t % 10);
  }

  /* when each of the five lights comes on and when they all go out, in ms from the start */
  function lightsSchedule() {
    return { on: [260, 640, 1020, 1400, 1780], out: 2160, end: 2500 };
  }

  /* Running order: finished lanes in finish order, then running lanes by steps, then lanes that
     stopped (error or step limit). Ties keep the previous order, so the tower never jitters. */
  function raceOrder(states, prev) {
    function group(s) {
      if (s.status === "Done") return 0;
      return s.status === "Error" || s.status === "Step limit" ? 2 : 1;
    }
    return prev.slice().sort(function (x, y) {
      var a = states[x];
      var b = states[y];
      var g = group(a) - group(b);
      if (g) return g;
      if (group(a) === 0 && a.finish !== b.finish) return a.finish - b.finish;
      if (group(a) !== 0 && a.steps !== b.steps) return b.steps - a.steps;
      return prev.indexOf(x) - prev.indexOf(y);
    });
  }

  /* the verdict is read out from last place to the winner */
  function revealOrder(rows) {
    return rows.slice().sort(function (a, b) { return b.pos - a.pos; });
  }

  function signed(n) {
    return (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n);
  }

  function easeOut(p) {
    return 1 - Math.pow(1 - p, 3);
  }

  /* ---------- small DOM helpers ---------- */

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function reduced() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function typing(t) {
    return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  function say(text) {
    var live = $("liveAnnouncer");
    if (live) live.textContent = text;
  }

  var timers = [];
  function later(fn, ms) {
    var id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  }

  /* ---------- counting numbers ---------- */

  function count(node, to, fmt, opts) {
    if (!node) return;
    opts = opts || {};
    var from = node._bcVal != null ? node._bcVal : (opts.from || 0);
    node._bcVal = to;
    if (node._bcRaf) cancelAnimationFrame(node._bcRaf);
    node._bcRaf = null;
    if (reduced() || from === to) { node.textContent = fmt(to); return; }
    var dur = opts.ms || 420;
    var start = null;
    function frame(now) {
      if (start === null) start = now + (opts.delay || 0);
      var p = Math.min(1, Math.max(0, (now - start) / dur));
      node.textContent = fmt(from + (to - from) * easeOut(p));
      node._bcRaf = p < 1 ? requestAnimationFrame(frame) : null;
    }
    node._bcRaf = requestAnimationFrame(frame);
  }

  /* ---------- 1. the start: five red lights ---------- */

  var lights = null;

  function endLights() {
    if (!lights) return;
    document.removeEventListener("keydown", lights.onKey, true);
    lights.timers.forEach(clearTimeout);
    lights.stage.classList.remove("bc-gridding");
    if (lights.node.parentNode) lights.node.remove();
    lights = null;
  }

  function startLights(stage) {
    endLights();
    if (!stage) return Promise.resolve();
    if (reduced()) {
      /* the static equivalent (R-05): no plate over the running order, the race starts at once
         and the status pill and the live region say so */
      say("The race is on.");
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var gantry = el("div", "bc-gantry");
      gantry.setAttribute("role", "group");
      gantry.setAttribute("aria-label", "Race start");
      var plate = el("div", "bc-gantry-plate");
      var label = el("span", "bc-gantry-label", "Formation");
      var row = el("div", "bc-lights");
      row.setAttribute("aria-hidden", "true");
      var pods = [];
      for (var i = 0; i < 5; i++) {
        var pod = el("span", "bc-pod");
        pod.appendChild(el("i"));
        pod.appendChild(el("i"));
        row.appendChild(pod);
        pods.push(pod);
      }
      var skip = el("button", "bc-skip");
      skip.type = "button";
      skip.appendChild(document.createTextNode("Skip start "));
      skip.appendChild(el("kbd", null, "Esc"));
      plate.appendChild(label);
      plate.appendChild(row);
      plate.appendChild(skip);
      gantry.appendChild(plate);
      stage.appendChild(gantry);

      var state = { node: gantry, stage: stage, timers: [], onKey: null, done: false };
      lights = state;

      function go() {
        if (state.done) return;
        state.done = true;
        state.timers.forEach(clearTimeout);
        pods.forEach(function (p) { p.classList.remove("is-on"); });
        gantry.classList.add("is-out");
        label.textContent = "Lights out";
        stage.classList.remove("bc-gridding");
        stage.classList.add("bc-launch");
        say("Lights out. The race is on.");
        resolve();
        state.timers.push(setTimeout(function () { stage.classList.remove("bc-launch"); }, 900));
        state.timers.push(setTimeout(function () { if (lights === state) endLights(); }, 360));
      }

      state.onKey = function (e) {
        if (state.done || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
        var onPage = e.target === document.body || e.target === skip;
        if (e.key === "Escape" || (onPage && (e.key === " " || e.key === "Enter"))) {
          e.preventDefault();
          e.stopPropagation();
          go();
        }
      };
      document.addEventListener("keydown", state.onKey, true);
      skip.addEventListener("click", go);

      stage.classList.add("bc-gridding");
      say("The race is about to start.");
      var plan = lightsSchedule();
      plan.on.forEach(function (ms, idx) {
        state.timers.push(setTimeout(function () {
          pods[idx].classList.add("is-on");
          gantry.setAttribute("data-lit", String(idx + 1));
          label.textContent = "Lights " + (idx + 1) + " / 5";
        }, ms));
      });
      state.timers.push(setTimeout(go, plan.out));
    });
  }

  /* ---------- 2. the live race ---------- */

  var race = null;

  function newRace() {
    race = { order: null, finish: {}, finished: 0, firstTool: false, leadCalls: 0, lowerQueue: [], lowerBusy: false };
  }
  newRace();

  function stateFor(laneState) {
    var states = {};
    Object.keys(laneState).forEach(function (l) {
      states[l] = { status: laneState[l].status, steps: laneState[l].steps, finish: race.finish[l] || 0 };
    });
    return states;
  }

  function moveRows(order, prev) {
    var wrap = $("raceBarTracks");
    if (!wrap) return;
    var rows = order.map(function (l) { return $("raceRow-" + l); }).filter(Boolean);
    var tops = rows.map(function (r) { return r.getBoundingClientRect().top; });
    rows.forEach(function (r) { wrap.appendChild(r); });
    rows.forEach(function (r, i) {
      var label = order[i];
      var pos = $("racePos-" + label);
      if (pos) pos.textContent = "P" + (i + 1);
      var gained = prev.indexOf(label) > i;
      if (!gained) return;
      r.classList.remove("bc-gain");
      void r.offsetWidth;
      r.classList.add("bc-gain");
      later(function () { r.classList.remove("bc-gain"); }, 1100);
    });
    if (reduced() || !rows[0] || !rows[0].animate) return;
    rows.forEach(function (r, i) {
      var dy = tops[i] - r.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) return;
      r.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }],
        { duration: 520, easing: EASE });
    });
  }

  function stamp(label, finished, pos) {
    var text = finished ? "P" + pos : "DNF";
    [["raceRow-", "bc-stamp-sm"], ["lane-", "bc-stamp-lg"]].forEach(function (spot) {
      var host = $(spot[0] + label);
      if (!host || host.querySelector(".bc-stamp")) return;
      /* the big stamp is Arena TV's; the battle page keeps only the flag in the running order */
      if (spot[1] === "bc-stamp-lg" && !host.classList.contains("tv-lane")) return;
      var s = el("span", "bc-stamp " + spot[1] + (finished ? (pos === 1 ? " is-p1" : "") : " is-dnf"));
      s.setAttribute("aria-hidden", "true");
      if (finished) s.appendChild(el("span", "bc-check"));
      var words = el("span", "bc-stamp-words");
      words.appendChild(el("span", "bc-stamp-kicker", finished ? "Finish" : "Stopped"));
      words.appendChild(el("strong", null, text));
      s.appendChild(words);
      host.appendChild(s);
    });
  }

  /* lower-third callouts, one at a time */
  function lowerThird(item) {
    if (race.lowerQueue.length >= 2) race.lowerQueue.shift();
    race.lowerQueue.push(item);
    if (!race.lowerBusy) nextLowerThird();
  }

  function nextLowerThird() {
    var item = race.lowerQueue.shift();
    var host = $("bcLowerThirds");
    if (!item || !host) { race.lowerBusy = false; return; }
    race.lowerBusy = true;
    var card = el("div", "bc-lt lane-" + item.label.toLowerCase());
    var tag = el("span", "bc-lt-tag", item.label);
    tag.setAttribute("aria-hidden", "true");
    var body = el("span", "bc-lt-body");
    body.appendChild(el("span", "bc-lt-kicker", item.kicker));
    body.appendChild(el("strong", "bc-lt-title", item.title));
    card.appendChild(tag);
    card.appendChild(body);
    if (item.meta) card.appendChild(el("span", "bc-lt-meta font-mono tabular-nums", item.meta));
    host.textContent = "";
    host.appendChild(card);
    later(function () { card.classList.add("is-out"); }, 2000);
    later(function () { card.remove(); nextLowerThird(); }, 2300);
  }

  function onRace(ev, laneState, nameOf) {
    var label = ev.participant_label;
    if (!label || !laneState[label]) return;
    var secs = function (ms) { return (ms / 1000).toFixed(2) + "s"; };
    if (ev.type === "agent_finished" && ev.status !== "limit") {
      race.finished += 1;
      race.finish[label] = race.finished;
      stamp(label, true, race.finished);
      if (race.finished === 1) {
        lowerThird({ label: label, kicker: "First to finish", title: nameOf(label) + " takes the flag", meta: secs(ev.duration_ms || 0) });
      }
    } else if (ev.type === "agent_error" || (ev.type === "agent_finished" && ev.status === "limit")) {
      stamp(label, false, 0);
    }
    if (ev.type === "tool_call" && !race.firstTool) {
      race.firstTool = true;
      lowerThird({ label: label, kicker: "First tool call", title: nameOf(label) + " · " + ev.tool, meta: secs(ev.duration_ms || 0) });
    }

    var labels = Object.keys(laneState);
    var prev = race.order || labels;
    var order = raceOrder(stateFor(laneState), prev);
    var changed = order.join() !== prev.join();
    if (changed || !race.order) moveRows(order, prev);
    /* a real overtake only: the old leader had already taken a step */
    if (changed && order[0] !== prev[0] && laneState[order[0]].status === "Running" &&
        laneState[prev[0]].steps > 0 && race.leadCalls < 2) {
      race.leadCalls += 1;
      lowerThird({ label: order[0], kicker: "New leader", title: nameOf(order[0]) + " takes P1 from " + nameOf(prev[0]),
        meta: "step " + laneState[order[0]].steps });
    }
    race.order = order;
  }

  /* ---------- 3. the verdict ---------- */

  var verdictState = null;

  /* the one way a verdict board goes, read out or cut short: its key listener, its timers and
     its node go with it and the waiting caller is let go. `now` skips the leaving fade */
  function endVerdict(now) {
    if (!verdictState) return;
    var v = verdictState;
    verdictState = null;
    document.removeEventListener("keydown", v.onKey, true);
    v.timers.forEach(clearTimeout);
    if (now === true) {
      v.node.remove();
    } else {
      v.node.classList.add("is-leaving");
      setTimeout(function () { v.node.remove(); }, reduced() ? 0 : 280);
    }
    document.body.classList.remove("bc-verdict-open");
    v.finish();
  }

  function flagWinner(label) {
    var lane = $("lane-" + label);
    if (lane && !lane.querySelector(".bc-flag")) {
      var flag = el("span", "bc-flag");
      flag.setAttribute("aria-hidden", "true");
      lane.appendChild(flag);
    }
    var row = $("raceRow-" + label);
    if (row) row.classList.add("bc-winner");
  }

  function verdictRow(r, nameOf) {
    var row = el("div", "bc-vrow lane-" + r.label.toLowerCase() + (r.isWinner ? " is-winner" : ""));
    row.appendChild(el("span", "bc-vpos font-mono", "P" + r.pos));
    var tag = el("span", "lane-tag", r.label);
    tag.setAttribute("aria-hidden", "true");
    row.appendChild(tag);
    var who = el("span", "bc-vwho");
    who.appendChild(el("strong", null, nameOf(r.label)));
    if (r.passed !== null) {
      who.appendChild(el("span", "bc-vcheck" + (r.passed === false ? " is-fail" : ""),
        r.passed ? "Check passed" : "Check failed"));
    }
    row.appendChild(who);
    var bars = el("span", "bc-vbars");
    bars.setAttribute("aria-hidden", "true");
    var parts = r.part ? [["correct", 70], ["speed", 15], ["cost", 15]] : [["total", 100]];
    parts.forEach(function (p) {
      var track = el("span", "bc-vbar bc-vbar-" + p[0]);
      track.style.setProperty("--w", String(p[1]));
      var fill = el("i");
      var value = r.part ? r.part[p[0]] : r.score;
      fill.style.setProperty("--p", String(Math.max(0, Math.min(1, value / p[1]))));
      track.appendChild(fill);
      bars.appendChild(track);
    });
    row.appendChild(bars);
    var score = el("strong", "bc-vscore font-mono tabular-nums", "0.0");
    row.appendChild(score);
    row._score = score;
    return row;
  }

  function clearLowerThirds() {
    race.lowerQueue = [];
    var host = $("bcLowerThirds");
    if (host) host.textContent = "";
  }

  function verdict(rows, winner, nameOf) {
    endVerdict();
    clearLowerThirds();
    if (!rows.length) return Promise.resolve();
    if (reduced()) {
      if (winner) flagWinner(winner);
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var node = el("div", "bc-verdict");
      node.setAttribute("role", "region");
      node.setAttribute("aria-label", "Judge's verdict");
      var board = el("div", "bc-board");
      var head = el("div", "bc-board-head");
      var titles = el("div");
      titles.appendChild(el("span", "bc-kicker", "Judge's verdict"));
      titles.appendChild(el("h2", "bc-board-title", "Classification"));
      head.appendChild(titles);
      var legend = el("span", "bc-legend aa-label", "70 correct · 15 speed · 15 cost");
      head.appendChild(legend);
      var skip = el("button", "bc-skip");
      skip.type = "button";
      skip.appendChild(document.createTextNode("Skip "));
      skip.appendChild(el("kbd", null, "Esc"));
      head.appendChild(skip);
      board.appendChild(head);
      var list = el("div", "bc-vlist");
      var built = {};
      rows.forEach(function (r) {
        var row = verdictRow(r, nameOf);
        built[r.label] = row;
        list.appendChild(row);
      });
      board.appendChild(list);
      var foot = el("div", "bc-board-foot");
      foot.appendChild(el("span", "bc-verdict-line", winner ? "" : "No clear winner: top two scores within half a point"));
      board.appendChild(foot);
      node.appendChild(board);
      document.body.appendChild(node);
      document.body.classList.add("bc-verdict-open");

      var v = { node: node, timers: [], onKey: null, finish: resolve };
      verdictState = v;
      v.onKey = function (e) {
        if (e.key === "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        endVerdict();
      };
      document.addEventListener("keydown", v.onKey, true);
      skip.addEventListener("click", endVerdict);
      node.addEventListener("click", function (e) { if (e.target === node) endVerdict(); });

      /* quick through the field, then a held breath before first place */
      var t = 300;
      var line = foot.querySelector(".bc-verdict-line");
      var readOut = revealOrder(rows);
      readOut.forEach(function (r, i) {
        var last = i === readOut.length - 1;
        if (i) t += last ? 1000 : 480;
        if (last && i && winner) {
          v.timers.push(setTimeout(function () {
            line.classList.add("is-waiting");
            line.textContent = "And the judge's pick is\u2026";
          }, t - 850));
        }
        v.timers.push(setTimeout(function () {
          var row = built[r.label];
          row.classList.add("is-in");
          count(row._score, r.score, function (x) { return (Math.round(x * 10) / 10).toFixed(1); }, { ms: 450, from: 0 });
        }, t));
      });
      if (winner && built[winner]) {
        t += 200;
        v.timers.push(setTimeout(function () {
          built[winner].classList.add("is-flagged");
          board.classList.add("has-winner");
          line.classList.remove("is-waiting");
          line.textContent = nameOf(winner) + " is the judge's pick";
          flagWinner(winner);
        }, t));
      }
      v.timers.push(setTimeout(endVerdict, t + 2100));
    });
  }

  /* ---------- 4. the reveal ---------- */

  function flip(node, apply, delay) {
    if (!node || reduced() || !node.animate) { apply(); return; }
    later(function () {
      var out = node.animate([{ transform: "perspective(500px) rotateX(0)" }, { transform: "perspective(500px) rotateX(90deg)" }],
        { duration: 170, easing: "ease-in", fill: "forwards" });
      out.onfinish = function () {
        apply();
        out.cancel();
        node.animate([{ transform: "perspective(500px) rotateX(-90deg)" }, { transform: "perspective(500px) rotateX(0)" }],
          { duration: 300, easing: EASE });
      };
    }, delay || 0);
  }

  function reset() {
    endLights();
    endVerdict(true);
    timers.forEach(clearTimeout);
    timers = [];
    clearLowerThirds();
    newRace();
  }

  AA.broadcast = {
    clockText: clockText,
    raceOrder: raceOrder,
    signed: signed,
    count: count,
    startLights: startLights,
    race: onRace,
    verdict: verdict,
    flip: flip,
    reset: reset
  };
})();
