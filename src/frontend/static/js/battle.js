/* AgentArena — live battle (Server-Sent Events), race bar and blind voting (battle.js)

   The page opens EventSource("/api/battles/<id>/stream") and draws every event as it arrives.
   "Replay" and "2x speed" open the stream again from the start (?speed=2 halves the waiting).
   Votes go to POST /api/battles/<id>/vote; the answer names the agents behind the lanes.
*/
(function () {
  "use strict";

  var page = document.getElementById("battlePage");
  if (!page) return;
  var battleId = page.dataset.battleId;

  var meta = null;      /* task, lanes and (after voting) agent names, from GET /api/battles/<id> */
  var labels = [];
  var participantIds = {};  /* lane label -> participant id, needed for the vote */
  var source = null;    /* the open EventSource */
  var timeScale = 2.2;  /* real ms per agent ms, announced by battle_started */
  var TICK_MS = 80;
  var CONNECT_TIMEOUT_MS = 10000;  /* T-503: no first event by then means the stream never connected */
  var connectTimer = null;

  var nf = new Intl.NumberFormat("en-US");
  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var laneColors = { A: "var(--lane-a)", B: "var(--lane-b)", C: "var(--lane-c)", D: "var(--lane-d)" };

  var speedMultiplier = 1;
  var tickTimer = null;
  var activeMobileLane = null;
  var hasVoted = false;
  var voting = false;
  var revealed = false;
  var winnerLabel = null;
  var finalScores = {};  /* lane label -> final score from judge_result, for the share card */
  var checkResults = {};  /* lane label -> check_passed from judge_result (true, false or null) */
  var eloBefore = null;
  var eloReady = null;   /* the read of eloBefore, a promise */  /* display name -> Elo before the vote, read when the verdict arrives */
  var judgedShown = false;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* S-10: the broadcast layer (battle-broadcast.js); the page still works without it */
  var bc = window.AgentArena.broadcast || null;
  var runId = 0;  /* a replay during the start lights must not open the older run's stream */

  var t0 = 0;
  var battleDone = false;
  var laneState = {};

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function icon(className) {
    var i = document.createElement("i");
    i.className = className;
    i.setAttribute("aria-hidden", "true");
    return i;
  }

  function announce(text) {
    var live = $("liveAnnouncer");
    if (live) live.textContent = text;
  }

  function seconds(ms) {
    return (ms / 1000).toFixed(2) + "s";
  }

  /* S-10: a number that counts up to its new value (or is just written without broadcast.js) */
  function setNum(node, value, fmt) {
    if (!node) return;
    if (bc) bc.count(node, value, fmt);
    else node.textContent = fmt(value);
  }

  function tokensText(n) { return nf.format(Math.round(n)); }
  function costText(n) { return usd.format(n); }

  /* the lane's name as the audience may see it: "Agent A" until the reveal */
  function displayName(label) {
    var info = meta && meta.participants[label];
    return revealed && info ? info.realName : "Agent " + label;
  }

  /* ---------- state ---------- */

  function resetState() {
    laneState = {};
    labels.forEach(function (label) {
      laneState[label] = { status: "Waiting", steps: 0, tokens: 0, cost: 0, durationMs: 0, running: false };
    });
    hasVoted = false;
    revealed = false;
    battleDone = false;
    judgedShown = false;
    winnerLabel = null;
    finalScores = {};
    checkResults = {};
    eloBefore = null;
    eloReady = null;
    if (bc) bc.reset();
    document.dispatchEvent(new CustomEvent("aa:battle-reset"));
  }

  function closeStream() {
    if (source) { source.close(); source = null; }
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  /* the lane clocks run on the agents' own time: real time divided by the stream's time scale */
  function virtualNow() {
    return (performance.now() - t0) / timeScale;
  }

  /* ---------- header, status, clock ---------- */

  function setBattleStatus(text, cls) {
    var pill = $("battleStatusPill");
    if (!pill) return;
    pill.className = "status-pill " + cls;
    pill.textContent = "";
    var dot = el("span", "dot-live");
    dot.setAttribute("aria-hidden", "true");
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(text));
  }

  function setClock(ms) {
    var c = $("battleClockVal");
    if (c) c.textContent = bc ? bc.clockText(ms) : seconds(ms);
  }

  function tick() {
    var v = virtualNow();
    if (!battleDone) setClock(v);
    labels.forEach(function (label) {
      var st = laneState[label];
      if (st.running) {
        st.durationMs = v;
        var timeEl = $("laneTime-" + label);
        if (timeEl) timeEl.textContent = seconds(v);
        var raceTime = $("raceTime-" + label);
        if (raceTime) raceTime.textContent = seconds(v);
      }
    });
  }

  /* ---------- race bar and lane metrics ---------- */

  function updateRaceBar(label) {
    var st = laneState[label];
    var fill = $("raceFill-" + label);
    var count = $("raceCount-" + label);
    if (fill) fill.style.setProperty("--p", String(Math.min(100, Math.round((st.steps / meta.maxSteps) * 100))));
    if (count) count.textContent = st.steps + " / " + meta.maxSteps;
    var time = $("raceTime-" + label);
    if (time) time.textContent = seconds(st.durationMs);
    setNum($("raceTok-" + label), st.tokens, tokensText);
    setNum($("raceCost-" + label), st.cost, costText);
    var row = $("raceRow-" + label);
    if (row) row.dataset.status = st.status;
  }

  function pillClassFor(status) {
    if (status === "Done") return "status-finished";
    if (status === "Error") return "status-error";
    if (status === "Step limit") return "status-limit";
    if (status === "Running") return "status-running";
    return "aa-badge-neutral";
  }

  function updateLaneMetrics(label) {
    var st = laneState[label];
    var statusEl = $("laneStatus-" + label);
    var tabStatus = $("tabStatus-" + label);

    if (statusEl) {
      statusEl.className = "status-pill " + pillClassFor(st.status);
      statusEl.textContent = st.status;
    }
    if (tabStatus) tabStatus.textContent = st.status;

    var timeEl = $("laneTime-" + label);
    if (timeEl) timeEl.textContent = seconds(st.durationMs);
    var stepsEl = $("laneSteps-" + label);
    if (stepsEl) stepsEl.textContent = String(st.steps);
    setNum($("laneTokens-" + label), st.tokens, tokensText);
    setNum($("laneCost-" + label), st.cost, costText);

    updateRaceBar(label);
  }

  /* ---------- step cards ---------- */

  function appendStepCard(label, card) {
    var timeline = $("laneTimeline-" + label);
    if (!timeline) return;
    var wait = $("laneWait-" + label);
    if (wait) wait.remove();
    var nearBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 80;
    timeline.appendChild(card);
    /* follow the newest step, unless the reader scrolled up to look at an earlier one */
    if (nearBottom) {
      timeline.scrollTo({ top: timeline.scrollHeight, behavior: reduced ? "auto" : "smooth" });
    }
  }

  /* The footer note is a child of the lane, below the scrolling timeline, so it stays pinned to the
     lane's bottom edge (see .lane-rest in battle.css). */
  function setRest(label, iconClass, text) {
    var lane = $("lane-" + label);
    if (!lane) return;
    var rest = $("laneRest-" + label);
    if (!rest) {
      rest = el("div", "lane-rest");
      rest.id = "laneRest-" + label;
      lane.appendChild(rest);
    }
    rest.textContent = "";
    rest.appendChild(icon(iconClass));
    rest.appendChild(document.createTextNode(text));
  }

  function ordinal(n) {
    return n + (n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th");
  }

  function updateRestNotes() {
    var finished = labels.filter(function (l) { return laneState[l].status === "Done"; })
      .sort(function (x, y) { return laneState[x].durationMs - laneState[y].durationMs; });
    var anyRunning = labels.some(function (l) { return laneState[l].status === "Running" || laneState[l].status === "Waiting"; });
    labels.forEach(function (label) {
      var st = laneState[label];
      if (st.status === "Done") {
        if (battleDone || judgedShown) {
          /* race position and answer quality are separate facts: say both, so a wrong answer that
             crossed the line first never reads like a win */
          var verdictWord = checkResults[label] === false ? " \u00b7 answer wrong" : checkResults[label] === true ? " \u00b7 answer correct" : "";
          setRest(label, checkResults[label] === false ? "bi bi-x-circle" : "bi bi-stopwatch",
            "Crossed the line " + ordinal(finished.indexOf(label) + 1) + " of " + labels.length + verdictWord + " \u00b7 " + seconds(st.durationMs));
        } else if (anyRunning) {
          setRest(label, "bi bi-hourglass-split", "Done. Waiting for the other agents\u2026");
        } else {
          setRest(label, "bi bi-hourglass-split", "Done. Waiting for the judge\u2026");
        }
      } else if (st.status === "Error") {
        setRest(label, "bi bi-exclamation-circle", "Stopped after " + seconds(st.durationMs));
      } else if (st.status === "Step limit") {
        setRest(label, "bi bi-sign-stop", "Stopped at the step limit after " + seconds(st.durationMs));
      }
    });
  }

  function cardHead(leftIcon, leftText, rightText, rightMono) {
    var head = el("div", "step-card-head");
    var left = el("span");
    left.appendChild(icon(leftIcon + " me-1"));
    left.appendChild(document.createTextNode(leftText));
    head.appendChild(left);
    if (rightText) head.appendChild(el("span", "tabular-nums" + (rightMono ? " font-mono" : ""), rightText));
    return head;
  }

  function codeBlock(text, ariaLabel) {
    var pre = el("pre", "step-pre font-mono", text || "");
    pre.tabIndex = 0;
    pre.setAttribute("role", "region");
    pre.setAttribute("aria-label", ariaLabel);
    return pre;
  }

  function buildStepCard(ev) {
    var card = el("div");

    if (ev.type === "model_call") {
      card.className = "step-card step-card-thinking";
      card.appendChild(cardHead("bi bi-chat-left-text", "Thinking · Step " + ev.step,
        nf.format(ev.input_tokens || 0) + " in / " + nf.format(ev.output_tokens || 0) + " out", true));
      var body = el("p", "step-text", ev.text || "No text, the model went straight to a tool call.");
      if (!ev.text) body.classList.add("text-muted-custom");
      card.appendChild(body);
      if (ev.text && ev.text.length > 240) {
        body.classList.add("is-clamped");
        var more = el("button", "step-more", "Show more");
        more.type = "button";
        more.setAttribute("aria-expanded", "false");
        more.addEventListener("click", function () {
          var open = body.classList.toggle("is-clamped") === false;
          more.textContent = open ? "Show less" : "Show more";
          more.setAttribute("aria-expanded", open ? "true" : "false");
        });
        card.appendChild(more);
      }
      return card;
    }

    if (ev.type === "tool_call") {
      card.className = "step-card step-card-tool";
      card.appendChild(cardHead(ev.tool === "python_exec" ? "bi bi-terminal" : "bi bi-calculator",
        "Calls " + ev.tool, "Step " + ev.step, false));
      card.appendChild(codeBlock(ev.arguments, "Arguments for " + ev.tool));
      return card;
    }

    if (ev.type === "tool_result") {
      var failed = ev.ok === false;
      card.className = "step-card step-card-result" + (failed ? " is-error" : "");
      var out = ev.output == null ? "" : String(ev.output);
      var size = out.length > 400 ? nf.format(out.length) + " chars" : "";
      var head = cardHead(failed ? "bi bi-x-circle text-danger" : "bi bi-check2-circle text-success",
        (failed ? "Failed: " : "Result: ") + ev.tool, size, true);
      card.appendChild(head);
      card.appendChild(codeBlock(out || "(no output)", "Output of " + ev.tool));
      return card;
    }

    if (ev.type === "agent_finished" && ev.status === "limit") {
      /* T-410: the agent used every step without a final answer (docs/contracts.md) */
      card.className = "step-card step-card-limit";
      var limitHead = cardHead("bi bi-sign-stop", "Step limit", seconds(ev.duration_ms || 0), true);
      card.appendChild(limitHead);
      card.appendChild(el("p", "step-final-answer is-empty", "No final answer"));
      card.appendChild(el("p", "step-text mb-0", "Stopped after " + (ev.steps || meta.maxSteps) + " of " + meta.maxSteps + " steps."));
      return card;
    }

    if (ev.type === "agent_finished") {
      card.className = "step-card step-card-final";
      card.appendChild(cardHead("bi bi-flag-fill", "Final answer", seconds(ev.duration_ms || 0), true));
      var empty = !ev.final_answer;
      card.appendChild(el("div", "step-final-answer font-mono" + (empty ? " is-empty" : ""),
        empty ? "(empty answer)" : ev.final_answer));
      return card;
    }

    if (ev.type === "agent_error") {
      card.className = "step-card step-card-error";
      card.appendChild(cardHead("bi bi-exclamation-triangle-fill", "Agent stopped", seconds(ev.duration_ms || 0), true));
      card.appendChild(el("p", "step-text", ev.error || ev.text || "Agent execution failed."));
      return card;
    }

    return null;
  }

  /* ---------- verdict ---------- */

  /* the winner's mark: a small chequered flag */
  function crownSvg() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "lane-crown");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Winner");
    var pole = document.createElementNS(ns, "path");
    pole.setAttribute("d", "M2 1h1.5v14H2z");
    pole.setAttribute("fill", "currentColor");
    svg.appendChild(pole);
    var frame = document.createElementNS(ns, "path");
    frame.setAttribute("d", "M3.5 2h11v7h-11z");
    frame.setAttribute("fill", "none");
    frame.setAttribute("stroke", "currentColor");
    frame.setAttribute("stroke-width", "1");
    svg.appendChild(frame);
    var checks = document.createElementNS(ns, "path");
    checks.setAttribute("d", "M3.5 2h2.75v2.33H3.5zM9 2h2.75v2.33H9zM6.25 4.33H9v2.34H6.25zM11.75 4.33h2.75v2.34h-2.75zM3.5 6.67h2.75V9H3.5zM9 6.67h2.75V9H9z");
    checks.setAttribute("fill", "currentColor");
    svg.appendChild(checks);
    return svg;
  }

  /* passed is true, false, or null when only the judge scores the task (no automatic check) */
  function checkBadge(passed) {
    if (passed === null) return { cls: "aa-badge-neutral", icon: "bi bi-hammer", text: "Judge scored" };
    return passed
      ? { cls: "aa-badge-pass", icon: "bi bi-check-lg", text: "Check passed" }
      : { cls: "aa-badge-fail", icon: "bi bi-x-lg", text: "Check failed" };
  }

  /* The 70/15/15 split of each final score, worked out the way scoring.py does it: correctness
     from the check (or judge_score / 10 on judge-only tasks), speed and cost against the fastest
     and cheapest correct agent. Returns null for a lane whose sum does not match the judge's
     final score, so the page never shows a split the server did not use. */
  function scoreBreakdown(verdicts) {
    var parts = {};
    var right = labels.filter(function (l) {
      var v = verdicts[l];
      var st = laneState[l];
      if (!v || st.status === "Error" || st.status === "Step limit") return false;
      return v.passed === null ? (v.judgeScore || 0) >= 8 : v.passed === true;
    });
    var fastest = Math.min.apply(null, right.map(function (l) { return laneState[l].durationMs; }));
    var cheapest = Math.min.apply(null, right.map(function (l) { return laneState[l].cost; }));
    labels.forEach(function (l) {
      var v = verdicts[l];
      if (!v) return;
      var st = laneState[l];
      var c = 0;
      if (st.status !== "Error" && st.status !== "Step limit") {
        c = v.passed === null ? Math.min(Math.max((v.judgeScore || 0) / 10, 0), 1) : (v.passed ? 1 : 0);
      }
      var isRight = right.indexOf(l) !== -1;
      var speed = isRight && st.durationMs > 0 ? fastest / st.durationMs : 0;
      var cost = !isRight ? 0 : st.cost === cheapest ? 1 : (cheapest && st.cost ? cheapest / st.cost : 0);
      var p = { correct: 70 * c, speed: 15 * speed, cost: 15 * cost };
      parts[l] = Math.abs(p.correct + p.speed + p.cost - v.score) <= 0.3 ? p : null;
    });
    return parts;
  }

  function buildVerdictRow(label, pos, verdict, part, isWinner) {
    var row = el("div", "verdict-row lane-" + label.toLowerCase() + (isWinner ? " is-winner" : ""));
    row.dataset.lane = label;

    row.appendChild(el("span", "verdict-pos font-mono tabular-nums", String(pos)));
    var tag = el("span", "lane-tag", label);
    tag.setAttribute("aria-hidden", "true");
    row.appendChild(tag);

    var who = el("div", "verdict-who");
    var nameLine = el("div", "verdict-name-line");
    var known = revealed && meta.participants[label];
    var name = el("strong", "verdict-name", known ? known.realName + " (Agent " + label + ")" : "Agent " + label);
    name.id = "verdictName-" + label;
    nameLine.appendChild(name);
    if (isWinner) {
      var pick = el("span", "verdict-pick");
      pick.appendChild(crownSvg());
      pick.appendChild(document.createTextNode("Judge's pick"));
      nameLine.appendChild(pick);
    }
    who.appendChild(nameLine);
    var check = checkBadge(verdict.passed);
    var badge = el("span", "aa-badge " + check.cls);
    badge.appendChild(icon(check.icon));
    badge.appendChild(document.createTextNode(check.text));
    var sub = el("div", "verdict-sub");
    sub.appendChild(badge);
    if (verdict.reason) sub.appendChild(el("span", "verdict-reason", verdict.reason));
    who.appendChild(sub);
    row.appendChild(who);

    [["correct", 70, "Correctness", "Correct"], ["speed", 15, "Speed", "Speed"], ["cost", 15, "Cost", "Cost"]].forEach(function (c) {
      var cell = el("span", "verdict-part part-" + c[0] + " font-mono tabular-nums", part ? points(part[c[0]]) : "\u2013");
      cell.setAttribute("data-label", c[2]);
      cell.setAttribute("data-short", c[3]);
      cell.title = c[2] + " points, out of " + c[1];
      row.appendChild(cell);
    });

    var final = el("div", "verdict-final");
    final.appendChild(el("span", "verdict-score font-mono tabular-nums", points(verdict.score)));
    var track = el("div", "score-bar-track");
    track.setAttribute("aria-hidden", "true");
    if (part) {
      [["correct", "is-correct"], ["speed", "is-speed"], ["cost", "is-cost"]].forEach(function (c) {
        var seg = el("span", "score-bar-fill " + c[1]);
        seg.style.setProperty("--p", String(part[c[0]]));
        track.appendChild(seg);
      });
    } else {
      var fill = el("span", "score-bar-fill is-correct");
      fill.style.setProperty("--p", String(verdict.score));
      track.appendChild(fill);
    }
    final.appendChild(track);
    row.appendChild(final);

    var side = meta.mode === "side";
    var elo = el("span", "verdict-elo font-mono tabular-nums is-pending", side ? "\u2013" : "vote");
    elo.id = "eloDelta-" + label;
    elo.title = side ? "Side-by-side battles take no vote and do not change the Elo" : "The Elo change shows after your vote";
    row.appendChild(elo);
    return row;
  }

  function points(n) {
    return (Math.round(n * 10) / 10).toFixed(1);
  }

  /* T-508: the Elo change of a vote, from the leaderboard before and after it */
  function eloSnapshot() {
    return window.AgentArena.loadLeaderboard("all").then(function (rows) {
      var map = {};
      rows.forEach(function (r) { map[r.name] = r.elo; });
      return map;
    });
  }

  function showEloDeltas(after) {
    if (!eloBefore) return;
    labels.forEach(function (label) {
      var info = meta.participants[label];
      var cell = $("eloDelta-" + label);
      if (!info || !cell || eloBefore[info.realName] == null || after[info.realName] == null) return;
      var d = after[info.realName] - eloBefore[info.realName];
      var tone = d > 0 ? "is-up" : d < 0 ? "is-down" : "is-flat";
      var fmt = function (x) { return (d > 0 ? "+" : d < 0 ? "\u2212" : "\u00b1") + Math.abs(Math.round(x)); };
      cell.className = "verdict-elo font-mono tabular-nums " + tone;
      cell.title = "Elo " + eloBefore[info.realName] + " \u2192 " + after[info.realName];
      if (!bc) { cell.textContent = fmt(d); return; }
      /* S-10: the change counts up, in the table and next to the revealed name */
      bc.count(cell, d, fmt, { from: 0, ms: 900, delay: 550 });
      var scoreLabel = $("lane-" + label) && $("lane-" + label).querySelector(".lane-score-label");
      if (!scoreLabel || $("laneElo-" + label)) return;
      var chip = el("span", "bc-elo-chip font-mono tabular-nums " + tone);
      chip.title = cell.title;
      var num = el("span", null, fmt(0));
      num.id = "laneElo-" + label;
      chip.appendChild(num);
      chip.appendChild(el("span", "bc-elo-unit", " Elo"));
      scoreLabel.appendChild(chip);
      bc.count(num, d, fmt, { from: 0, ms: 900, delay: 550 });
    });
  }

  function renderResultsPanel(ev) {
    var panel = $("resultsPanel");
    var scoresWrap = $("judgeScoresWrap");
    if (!panel || !scoresWrap) return;
    scoresWrap.textContent = "";
    scoresWrap.dataset.lanes = String(labels.length);
    winnerLabel = ev.winner_label;
    judgedShown = true;
    var verdicts = {};
    ev.verdicts.forEach(function (v) {
      verdicts[v.label] = { score: v.final_score, passed: v.check_passed, judgeScore: v.judge_score, reason: v.reason };
      finalScores[v.label] = v.final_score;
      checkResults[v.label] = v.check_passed;
    });

    labels.forEach(function (label) {
      var verdict = verdicts[label];
      if (!verdict) return;
      var isWinner = ev.winner_label === label;

      /* lane header: score row, crown, winner outline */
      var scoreVal = $("laneScoreVal-" + label);
      if (scoreVal) {
        scoreVal.textContent = verdict.score + " / 100";
        scoreVal.classList.remove("is-pending");
      }
      var scoreBadge = $("laneScoreBadge-" + label);
      if (scoreBadge) {
        scoreBadge.textContent = "";
        var check = checkBadge(verdict.passed);
        scoreBadge.className = "aa-badge " + check.cls;
        scoreBadge.appendChild(icon(check.icon));
        scoreBadge.appendChild(document.createTextNode(check.text));
      }
      if (isWinner) {
        var laneEl = $("lane-" + label);
        if (laneEl) laneEl.classList.add("is-winner");
        var crownSlot = $("laneCrownSlot-" + label);
        if (crownSlot && !crownSlot.firstChild) {
          var crown = crownSvg();
          crown.classList.add("is-shown");
          crownSlot.appendChild(crown);
        }
      }
    });

    var parts = scoreBreakdown(verdicts);
    var order = labels.filter(function (l) { return verdicts[l]; })
      .sort(function (x, y) { return verdicts[y].score - verdicts[x].score; });
    order.forEach(function (label, pos) {
      scoresWrap.appendChild(buildVerdictRow(label, pos + 1, verdicts[label], parts[label], ev.winner_label === label));
    });

    panel.classList.remove("d-none");
    panel.classList.add("results-in");
    var dock = $("voteDock");
    var side = meta.mode === "side";
    var showDock = function () {
      if (!dock || side) return;
      dock.classList.remove("d-none");
      if (bc) dock.classList.add("bc-dock-in");
    };
    /* S-10: the verdict is staged over the dimmed board first; the vote dock slides in after it */
    if (bc) {
      bc.verdict(order.map(function (label, pos) {
        var v = verdicts[label];
        return { label: label, pos: pos + 1, score: v.score, part: parts[label], passed: v.passed, isWinner: ev.winner_label === label };
      }), ev.winner_label, displayName).then(showDock);
    } else {
      showDock();
    }
    var sideNote = $("sideNote");
    if (sideNote) sideNote.hidden = !side;
    if (!side && !meta.voted && !hasVoted) {
      /* castVote waits for this read, so "before" is always read before the vote lands */
      eloReady = eloSnapshot().then(function (map) { eloBefore = map; }).catch(function () { eloBefore = null; });
    }
    var link = $("verdictLink");
    if (link) link.classList.remove("d-none");
    updateRestNotes();
    var winnerName = !winnerLabel ? null : revealed ? meta.participants[winnerLabel].realName : "Agent " + winnerLabel;
    announce("Judging finished. " + (winnerName ? "The judge picked " + winnerName + "." : "The judge found no clear winner.") +
      (hasVoted || side ? "" : " Cast your vote below."));
    if (!winnerName) {
      var verdictHeading = $("verdictHeading");
      if (verdictHeading) verdictHeading.textContent = "Judge verdict: no clear winner";
    }
  }

  /* ---------- reveal and vote ---------- */

  function setIdentity(label, who) {
    meta.participants[label] = { label: label, realName: who.display_name, model: who.model, provider: who.provider };
  }

  /* S-10: with `animate` (a fresh vote) each lane turns over in turn, and the real name lands
     at the edge of the turn */
  function revealAgentIdentities(animate) {
    revealed = true;
    labels.forEach(function (label, idx) {
      var info = meta.participants[label];
      if (!info) return;
      var identityEl = $("laneIdentity-" + label);
      var lane = function () {
        var nameEl = $("laneName-" + label);
        if (nameEl) { nameEl.textContent = info.realName; nameEl.title = info.realName; }
        var modelEl = $("laneModel-" + label);
        if (modelEl) {
          modelEl.textContent = info.provider + " \u00b7 " + info.model;
          modelEl.title = info.provider + " \u00b7 " + info.model;
          modelEl.classList.add("font-mono");
        }
      };
      var race = function () {
        var raceNameEl = $("raceName-" + label);
        if (raceNameEl) raceNameEl.textContent = info.realName;
        var raceNameCol = $("raceNameCol-" + label);
        if (raceNameCol) raceNameCol.title = info.realName;
      };
      var verdict = function () {
        var verdictName = $("verdictName-" + label);
        if (verdictName) verdictName.textContent = info.realName + " (Agent " + label + ")";
      };
      if (animate && bc) {
        var delay = idx * 180;
        bc.flip(identityEl && identityEl.querySelector(".lane-name-wrap"), lane, delay);
        bc.flip($("raceNameCol-" + label), race, delay + 60);
        bc.flip($("verdictName-" + label), verdict, delay + 120);
        return;
      }
      if (animate && identityEl) {
        identityEl.classList.remove("is-flipping");
        void identityEl.offsetWidth;
        identityEl.classList.add("is-flipping");
      }
      lane();
      race();
      verdict();
    });
  }

  /* Shows the result of a vote: buttons locked, names revealed, a status line.
     `already` is true when the visitor voted earlier (page reload or replay). */
  function showVoted(choice, already) {
    hasVoted = true;
    meta.voted = true;
    var dock = $("voteDock");
    if (dock) dock.classList.add("is-done");
    if (already) {
      labels.forEach(function (label) {
        var cell = $("eloDelta-" + label);
        if (cell) { cell.textContent = "\u2013"; cell.title = "Voted earlier"; }
      });
    }
    var buttons = $("voteButtons").querySelectorAll("button");
    buttons.forEach(function (b) {
      /* aria-disabled, not disabled: a disabled button drops keyboard focus to <body> */
      b.setAttribute("aria-disabled", "true");
      if (choice && b.dataset.value === choice) {
        b.classList.add("is-picked");
        b.insertBefore(icon("bi bi-check-lg"), b.firstChild);
      }
    });
    revealAgentIdentities(!already);

    var feedback = $("voteFeedback");
    if (feedback) {
      var text;
      if (already) {
        text = "You already voted on this battle. The real model behind each lane is shown above.";
      } else {
        var picked = choice === "tie" ? "a tie" : meta.participants[choice].realName + " (Agent " + choice + ")";
        text = "Vote recorded for " + picked + ". The real model behind each lane is now shown above. The leaderboard has been updated.";
      }
      feedback.textContent = "";
      feedback.appendChild(icon("bi bi-check-circle-fill"));
      feedback.appendChild(el("span", null, text));
      feedback.classList.remove("d-none");
    }
    /* No toast here: the role="status" feedback line above announces the vote itself */
    if (!already) showAgreement(choice);
    publishResult();
  }

  /* T-419: names are revealed and the verdict is in, so share.js may show the result card */
  function publishResult() {
    if (!revealed || !judgedShown) return;
    document.dispatchEvent(new CustomEvent("aa:battle-result", {
      detail: {
        battleId: battleId,
        task: { title: meta.task.title, category: meta.task.category },
        winnerLabel: winnerLabel,
        rows: labels.map(function (label) {
          var info = meta.participants[label] || {};
          return { label: label, name: info.realName, score: finalScores[label] };
        })
      }
    }));
  }

  /* T-410: one line under the reveal comparing the vote with the judge's pick (winner_label of
     judge_result; null means the judge found no clear winner, which counts as a tie) */
  function agreementText(choice, judgeLabel) {
    var yours = choice === "tie" ? "Tie" : "Agent " + choice;
    var judges = judgeLabel ? "Agent " + judgeLabel : "Tie";
    var agreed = choice === "tie" ? !judgeLabel : choice === judgeLabel;
    return "Your vote: " + yours + " \u00b7 Judge's pick: " + judges + " \u00b7 You " +
      (agreed ? "agreed" : "disagreed") + " with the judge";
  }

  function showAgreement(choice) {
    var line = $("voteAgreement");
    if (!line) return;
    var text = agreementText(choice, winnerLabel);
    line.textContent = text;
    line.classList.remove("d-none");
    announce(text + ".");
  }

  /* T-604-B: when the vote differs from the judge's pick, say that Elo follows votes (the vote
     response carries each lane's Elo move) */
  function explainEloMove(choice, reveal) {
    var line = $("voteAgreement");
    if (!line || !reveal || choice === "tie" || !winnerLabel || choice === winnerLabel) return;
    var move = {};
    reveal.forEach(function (r) { move[r.label] = r.elo_change; });
    if (move[choice] == null || move[winnerLabel] == null) return;
    var fmt = function (n) { return (n > 0 ? "+" : n < 0 ? "\u2212" : "\u00b1") + Math.abs(n); };
    line.textContent += ". Elo follows human votes, not the judge: Agent " + choice + " " + fmt(move[choice]) +
      ", the judge's pick (Agent " + winnerLabel + ") " + fmt(move[winnerLabel]);
  }

  function castVote(choice) {
    if (hasVoted || voting) return;
    voting = true;
    var participantId = choice === "tie" ? null : participantIds[choice];
    (eloReady || Promise.resolve()).then(function () {
      return window.AgentArena.fetchJson("/api/battles/" + battleId + "/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participant_id: participantId })
      });
    }).then(function (body) {
      body.reveal.forEach(function (r) { setIdentity(r.label, r); });
      showVoted(choice, false);
      explainEloMove(choice, body.reveal);
      try { sessionStorage.setItem("aa-voted-battle", JSON.stringify({ battle: battleId, at: Date.now() })); } catch (e) { /* S-09: no arrival animation */ }
      return eloSnapshot().then(showEloDeltas).catch(function () { return null; });
    }).catch(function (err) {
      window.AgentArena.showToast(err.message, "danger");
    }).then(function () { voting = false; });
  }

  function setupVoteBox() {
    var voteButtons = $("voteButtons");
    var voteFeedback = $("voteFeedback");
    if (!voteButtons) return;
    voteButtons.textContent = "";
    if (voteFeedback) {
      voteFeedback.classList.add("d-none");
      voteFeedback.textContent = "";
    }
    var agreement = $("voteAgreement");
    if (agreement) {
      agreement.classList.add("d-none");
      agreement.textContent = "";
    }

    var choices = labels.map(function (l) { return { value: l, text: "Agent " + l, dot: "lane-dot-" + l.toLowerCase() }; });
    choices.push({ value: "tie", text: "Tie", dot: null });

    choices.forEach(function (choice, idx) {
      var btn = el("button", "vote-btn");
      btn.type = "button";
      btn.dataset.value = choice.value;
      /* T-410: 1-4 vote for lane A-D, 0 or T for a tie; the hint is visual, aria-keyshortcuts tells screen readers */
      var keys = choice.value === "tie" ? "0 T" : String(idx + 1);
      btn.setAttribute("aria-keyshortcuts", keys);
      if (choice.dot) {
        var t = el("span", "lane-tag lane-" + choice.value.toLowerCase(), choice.value);
        t.setAttribute("aria-hidden", "true");
        btn.appendChild(t);
      } else {
        btn.appendChild(el("span", "lane-tag lane-tie", "="));
      }
      btn.appendChild(el("span", "vote-text", choice.text));
      var kbd = el("kbd", "vote-kbd", choice.value === "tie" ? "0" : String(idx + 1));
      kbd.setAttribute("aria-hidden", "true");
      btn.appendChild(kbd);
      btn.addEventListener("click", function () { castVote(choice.value); });
      voteButtons.appendChild(btn);
    });
  }

  /* Vote shortcuts: only while the vote box is on screen, before voting, and never while the
     visitor types in a field or holds a modifier (Ctrl+1 switches browser tabs) */
  document.addEventListener("keydown", function (e) {
    if (hasVoted || voting || e.ctrlKey || e.metaKey || e.altKey) return;
    if (meta && meta.mode === "side") return;
    var panel = $("resultsPanel");
    if (!panel || panel.classList.contains("d-none")) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var choice = null;
    if (e.key === "0" || e.key === "t" || e.key === "T") choice = "tie";
    else if (/^[1-4]$/.test(e.key) && labels[Number(e.key) - 1]) choice = labels[Number(e.key) - 1];
    if (!choice) return;
    e.preventDefault();
    var btn = $("voteButtons").querySelector('button[data-value="' + choice + '"]');
    if (btn) btn.focus();
    castVote(choice);
  });

  /* ---------- layout ---------- */

  function selectMobileLane(label) {
    activeMobileLane = label;
    var tabs = $("laneMobileTabs");
    var grid = $("battleLanesGrid");
    if (tabs) {
      tabs.querySelectorAll(".lane-tab").forEach(function (b) {
        b.setAttribute("aria-pressed", b.dataset.lane === label ? "true" : "false");
      });
    }
    if (grid) {
      grid.querySelectorAll(".battle-lane").forEach(function (laneEl) {
        laneEl.classList.toggle("is-mobile-active", laneEl.dataset.lane === label);
      });
    }
    /* a lane hidden with display:none could not follow its newest step; jump to the latest now */
    var timeline = $("laneTimeline-" + label);
    if (timeline) timeline.scrollTop = timeline.scrollHeight;
  }

  function buildRaceRow(label) {
    var row = el("div", "race-track-row lane-" + label.toLowerCase());
    row.id = "raceRow-" + label;

    /* S-10: live position, and token and cost tickers, broadcast timing-tower style */
    var pos = el("span", "race-pos font-mono tabular-nums", "P" + (labels.indexOf(label) + 1));
    pos.id = "racePos-" + label;

    var nameCol = el("div", "race-name");
    nameCol.id = "raceNameCol-" + label;
    var tag = el("span", "lane-tag", label);
    tag.setAttribute("aria-hidden", "true");
    nameCol.appendChild(tag);
    var nameSpan = el("span", null, "Agent " + label);
    nameSpan.id = "raceName-" + label;
    nameCol.appendChild(nameSpan);

    var track = el("div", "race-track");
    track.style.setProperty("--n", String(meta.maxSteps));
    var fill = el("div", "race-fill lane-" + label.toLowerCase());
    fill.id = "raceFill-" + label;
    track.appendChild(fill);

    var count = el("div", "race-count tabular-nums font-mono", "0 / " + meta.maxSteps);
    count.id = "raceCount-" + label;

    var time = el("div", "race-time tabular-nums font-mono", "0.00s");
    time.id = "raceTime-" + label;

    var tok = el("div", "race-tok tabular-nums font-mono", "0");
    tok.id = "raceTok-" + label;
    tok.title = "Tokens used";
    var cost = el("div", "race-cost tabular-nums font-mono", "$0.0000");
    cost.id = "raceCost-" + label;
    cost.title = "Cost so far";

    row.appendChild(pos);
    row.appendChild(nameCol);
    row.appendChild(track);
    row.appendChild(tok);
    row.appendChild(cost);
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
    var tabTag = el("span", "lane-tag lane-" + label.toLowerCase(), label);
    tabTag.setAttribute("aria-hidden", "true");
    top.appendChild(tabTag);
    var tabName = el("span");
    tabName.appendChild(el("span", "tab-word", "Agent "));
    tabName.appendChild(document.createTextNode(label));
    top.appendChild(tabName);
    var st = el("span", "tab-status", "Waiting");
    st.id = "tabStatus-" + label;
    btn.appendChild(top);
    btn.appendChild(st);
    btn.addEventListener("click", function () { selectMobileLane(label); });
    li.appendChild(btn);
    return li;
  }

  function buildLane(label, idx) {
    var lane = el("section", "battle-lane lane-" + label.toLowerCase() + (idx === 0 ? " is-mobile-active" : ""));
    lane.id = "lane-" + label;
    lane.dataset.lane = label;
    lane.setAttribute("aria-labelledby", "laneName-" + label);

    var header = el("div", "lane-header");

    var identity = el("div", "lane-identity");
    identity.id = "laneIdentity-" + label;
    var nameWrap = el("div", "lane-name-wrap");
    var laneTag = el("span", "lane-tag lane-tag-lg", label);
    laneTag.setAttribute("aria-hidden", "true");
    nameWrap.appendChild(laneTag);
    var textWrap = el("div", "min-w-0");
    textWrap.style.minWidth = "0";
    var nameRow = el("div", "lane-name-row");
    var nameEl = el("h2", "lane-name", "Agent " + label);
    nameEl.id = "laneName-" + label;
    var crownSlot = el("span", "d-inline-flex");
    crownSlot.id = "laneCrownSlot-" + label;
    nameRow.appendChild(nameEl);
    nameRow.appendChild(crownSlot);
    var modelSub = el("span", "lane-model-sub", "Identity hidden until you vote");
    modelSub.id = "laneModel-" + label;
    textWrap.appendChild(nameRow);
    textWrap.appendChild(modelSub);
    nameWrap.appendChild(textWrap);

    var statusPill = el("span", "status-pill aa-badge-neutral", "Waiting");
    statusPill.id = "laneStatus-" + label;

    var lanePos = el("span", "lane-pos font-mono tabular-nums", "P" + (idx + 1));
    lanePos.id = "lanePos-" + label;
    lanePos.title = "Position in the running order";
    var right = el("span", "lane-identity-right");
    right.appendChild(lanePos);
    right.appendChild(statusPill);
    identity.appendChild(nameWrap);
    identity.appendChild(right);

    var metrics = el("div", "lane-metrics tabular-nums");
    [
      { label: "Time", id: "laneTime-" + label, val: "0.00s" },
      { label: "Steps", id: "laneSteps-" + label, val: "0" },
      { label: "Tokens", id: "laneTokens-" + label, val: "0" },
      { label: "Cost", id: "laneCost-" + label, val: "$0.0000" }
    ].forEach(function (m) {
      var cell = el("div");
      cell.appendChild(el("span", null, m.label));
      var val = el("span", "lane-metric-val font-mono", m.val);
      val.id = m.id;
      cell.appendChild(val);
      metrics.appendChild(cell);
    });

    var score = el("div", "lane-score");
    var scoreLeft = el("span", "lane-score-label", "Score");
    var scoreRight = el("span", "d-inline-flex align-items-center gap-2");
    var scoreBadge = el("span");
    scoreBadge.id = "laneScoreBadge-" + label;
    var scoreVal = el("span", "lane-score-val font-mono tabular-nums is-pending", "Pending");
    scoreVal.id = "laneScoreVal-" + label;
    scoreRight.appendChild(scoreBadge);
    scoreRight.appendChild(scoreVal);
    score.appendChild(scoreLeft);
    score.appendChild(scoreRight);

    header.appendChild(identity);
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

  function renderInitialLayout() {
    var raceWrap = $("raceBarTracks");
    var tabs = $("laneMobileTabs");
    var grid = $("battleLanesGrid");
    var resultsPanel = $("resultsPanel");
    var link = $("verdictLink");

    if (resultsPanel) { resultsPanel.classList.add("d-none"); resultsPanel.classList.remove("results-in"); }
    var dock = $("voteDock");
    if (dock) { dock.classList.add("d-none"); dock.classList.remove("is-done"); }
    if (link) link.classList.add("d-none");
    if (raceWrap) raceWrap.textContent = "";
    if (tabs) tabs.textContent = "";
    if (grid) { grid.textContent = ""; grid.dataset.lanes = String(labels.length); }

    labels.forEach(function (label, idx) {
      if (raceWrap) raceWrap.appendChild(buildRaceRow(label));
      if (tabs) tabs.appendChild(buildTab(label, idx));
      if (grid) grid.appendChild(buildLane(label, idx));
    });
    activeMobileLane = labels[0];
    setupVoteBox();
    setClock(0);
  }

  /* ---------- events ---------- */

  function handleEvent(ev) {
    if (ev.type === "battle_started") {
      /* the lane clocks start now, on the server's time scale */
      timeScale = ev.time_scale || timeScale;
      t0 = performance.now();
      tickTimer = setInterval(tick, TICK_MS);
      setBattleStatus("Running", "status-running");
      return;
    }
    if (ev.type === "judging_started") {
      updateRestNotes();
      setBattleStatus("Judging", "status-judging");
      announce("All agents finished. The judge is scoring the answers.");
      return;
    }
    if (ev.type === "judge_result") {
      renderResultsPanel(ev);
      if (meta.mode === "side") publishResult();
      else if (meta.voted) showVoted(null, true);
      return;
    }
    if (ev.type === "battle_finished") {
      closeStream();  /* before the server ends the response, so EventSource does not reconnect and replay */
      battleDone = true;
      updateRestNotes();
      setClock(ev.duration_ms || 0);
      setBattleStatus("Finished", "status-finished");
      return;
    }

    var label = ev.participant_label;
    if (!label || !laneState[label]) return;
    var st = laneState[label];

    if (ev.step != null) st.steps = Math.max(st.steps, ev.step);
    if (ev.type === "model_call") st.tokens += (ev.input_tokens || 0) + (ev.output_tokens || 0);
    /* an agent that finishes without any model_call still reports its tokens on the finish event,
       otherwise the lane would show a cost with 0 tokens */
    if (ev.type === "agent_finished" && st.tokens === 0) st.tokens = (ev.input_tokens || 0) + (ev.output_tokens || 0);
    if (ev.cost_usd != null) st.cost = Math.max(st.cost, ev.cost_usd);

    if (ev.type === "agent_started") {
      st.status = "Running";
      st.running = true;
      st.durationMs = ev.duration_ms || 0;
    } else if (ev.type === "agent_finished" && ev.status === "limit") {
      st.status = "Step limit";
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
      st.steps = Math.max(st.steps, ev.steps || 0);
      announce("Agent " + label + " stopped at the step limit without a final answer.");
    } else if (ev.type === "agent_finished") {
      st.status = "Done";
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
      /* polite, so a screen reader hears each finish without the lanes being read out (T-305-b) */
      announce("Agent " + label + " finished in " + seconds(st.durationMs) + ".");
    } else if (ev.type === "agent_error") {
      st.status = "Error";
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
      announce("Agent " + label + " stopped with an error.");
    }

    updateLaneMetrics(label);
    if (bc) bc.race(ev, laneState, displayName);
    var card = buildStepCard(ev);
    if (card) appendStepCard(label, card);
    if (ev.type === "agent_finished" || ev.type === "agent_error") updateRestNotes();
  }

  /* ---------- stream control ---------- */

  var EVENT_TYPES = ["battle_started", "agent_started", "model_call", "tool_call", "tool_result",
    "agent_finished", "agent_error", "judging_started", "judge_result", "battle_finished"];

  function startStream() {
    closeStream();
    resetState();
    renderInitialLayout();
    if (meta.voted || meta.mode === "side") revealAgentIdentities();
    clearStateBox();
    /* R-05: the lanes are laid out, the stage no longer needs to hold their room */
    var stage = $("raceStage");
    if (stage) stage.classList.remove("is-pending");
    var run = ++runId;
    /* S-10: the stream opens on "lights out"; without broadcast.js it opens at once */
    setBattleStatus("On the grid", "status-judging");
    (bc ? bc.startLights($("raceStage")) : Promise.resolve()).then(function () {
      if (run === runId) openStream();
    });
  }

  function openStream() {
    setBattleStatus("Connecting", "status-judging");
    source = new EventSource("/api/battles/" + battleId + "/stream?speed=" + speedMultiplier);
    connectTimer = setTimeout(function () {
      closeStream();
      setBattleStatus("Disconnected", "status-error");
      window.AgentArena.showError(stateBox(), "Could not connect to the live battle.", startStream);
    }, CONNECT_TIMEOUT_MS);
    EVENT_TYPES.forEach(function (type) {
      source.addEventListener(type, function (message) {
        if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
        var ev = JSON.parse(message.data);
        ev.type = type;
        handleEvent(ev);
      });
    });
    source.onerror = function () {
      if (battleDone) return;
      closeStream();
      setBattleStatus("Disconnected", "status-error");
      window.AgentArena.showError(stateBox(), "The live connection dropped.", startStream);
    };
  }

  /* T-503: the inline loading and error box above the lanes */
  function stateBox() {
    var box = $("battleStateBox");
    if (box) box.hidden = false;
    return box;
  }

  function clearStateBox() {
    var box = $("battleStateBox");
    if (!box) return;
    box.textContent = "";
    box.hidden = true;
  }

  function showHeader() {
    var task = meta.task;
    var category = window.AgentArena.categoryLabels[task.category] || task.category;
    var difficulty = task.difficulty.charAt(0).toUpperCase() + task.difficulty.slice(1);
    var titleEl = $("battleTaskTitle");
    var catEl = $("battleTaskCategory");
    var diffEl = $("battleTaskDifficulty");
    var promptEl = $("battleTaskPrompt");
    var promptToggle = $("promptToggle");
    var replayBtn = $("replayBtn");
    var speedBtn = $("speedToggleBtn");
    var maxLabel = $("raceMax");

    if (titleEl) titleEl.textContent = task.title;
    document.title = task.title + " — Live battle — AgentArena";
    catEl.textContent = category;
    catEl.className = "aa-badge " + window.AgentArena.getCategoryBadgeClass(category);
    diffEl.textContent = difficulty;
    diffEl.className = "aa-badge " + window.AgentArena.getDifficultyBadgeClass(difficulty);
    if (promptEl) promptEl.textContent = task.prompt;
    if (maxLabel) maxLabel.textContent = "Steps used, max " + meta.maxSteps;
    var modeEl = $("battleMode");
    if (modeEl) {
      modeEl.hidden = false;
      modeEl.textContent = meta.mode === "side" ? "Side by side" : "Blind";
      modeEl.className = "aa-badge mode-badge" + (meta.mode === "side" ? " is-side" : "");
      modeEl.title = meta.mode === "side" ? "Names shown from the start, no vote, not counted on the leaderboard"
        : "Names hidden until you vote";
    }

    if (promptToggle && promptEl) {
      syncPromptToggle();
      promptToggle.addEventListener("click", function () {
        var open = promptEl.classList.toggle("is-open");
        promptToggle.textContent = open ? "Show less" : "Show full prompt";
        promptToggle.setAttribute("aria-expanded", open ? "true" : "false");
        /* the open prompt scrolls (max-height), so keyboard users need to be able to focus it */
        if (open) {
          promptEl.tabIndex = 0;
          promptEl.setAttribute("role", "region");
          promptEl.setAttribute("aria-label", "Full task prompt");
        } else {
          promptEl.removeAttribute("tabindex");
          promptEl.removeAttribute("role");
          promptEl.removeAttribute("aria-label");
        }
      });
    }

    if (replayBtn) replayBtn.addEventListener("click", startStream);

    if (speedBtn) {
      speedBtn.addEventListener("click", function () {
        speedMultiplier = speedMultiplier === 1 ? 2 : 1;
        /* constant label, state lives in aria-pressed (a label that flips plus aria-pressed reads twice) */
        speedBtn.setAttribute("aria-pressed", speedMultiplier === 2 ? "true" : "false");
        startStream();
      });
    }
  }

  /* "Show full prompt" only when the two-line prompt is clipped. The server renders the prompt,
     so this runs before the first data arrives and the link never pops in or out (R-05). */
  function syncPromptToggle() {
    var promptEl = $("battleTaskPrompt");
    var promptToggle = $("promptToggle");
    if (!promptEl || !promptToggle) return;
    var open = promptEl.classList.contains("is-open");
    var clipped = promptEl.scrollHeight > promptEl.clientHeight + 1;
    promptToggle.classList.toggle("d-none", !open && !clipped);
  }
  syncPromptToggle();
  window.addEventListener("resize", syncPromptToggle);

  function loadBattle() {
    window.AgentArena.showLoading(stateBox(), "Loading the battle…");
    window.AgentArena.fetchJson("/api/battles/" + battleId).then(startBattle).catch(function (err) {
      window.AgentArena.showError(stateBox(), "The battle could not be loaded. " + err.message, loadBattle);
    });
  }

  function startBattle(state) {
    clearStateBox();
    labels = [];
    meta = {
      task: state.battle.task, maxSteps: state.battle.max_steps, voted: state.battle.voted, participants: {},
      /* T-411: "side" battles show the names from the start and take no vote */
      mode: state.battle.mode === "side" ? "side" : "blind"
    };
    state.participants.forEach(function (p) {
      labels.push(p.label);
      participantIds[p.label] = p.id;
      if (p.display_name) setIdentity(p.label, p);
    });
    activeMobileLane = labels[0];
    showHeader();
    startStream();
  }

  loadBattle();

  /* T-410: lets the console feed one event, e.g. a step-limit ending before the generator sends one */
  window.AgentArena.battleDebug = { handleEvent: handleEvent };
})();
