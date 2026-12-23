/* AgentArena — live battle (Server-Sent Events), running order, result cards and blind voting

   The page opens EventSource("/api/battles/<id>/stream") and draws every event as it arrives.
   A finished battle is read at once (?speed=1000) and shows its result with no race; "Watch
   again" and "2x speed" run the race from the start. Votes go to POST /api/battles/<id>/vote;
   the answer names the agents behind the lanes and says how each Elo moved.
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

  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var nf = new Intl.NumberFormat("en-US");

  var speedMultiplier = 1;
  var tickTimer = null;
  var activeMobileLane = null;
  var hasVoted = false;
  var voting = false;
  var revealed = false;
  var instant = false;  /* a finished battle: every event at once, nothing staged */
  var winnerLabel = null;
  var finalScores = {};  /* lane label -> final score from judge_result, for the share card */
  var judgedShown = false;
  var agentIds = null;   /* display name -> agent id, a promise, for the compare link */
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* S-10: the broadcast layer (battle-broadcast.js); the page still works without it */
  var bc = window.AgentArena.broadcast || null;
  var lanes = window.AgentArena.lanes;
  var el = lanes.el;
  var seconds = lanes.seconds;
  var runId = 0;  /* a replay during the start lights must not open the older run's stream */

  var t0 = 0;
  var battleDone = false;
  var laneState = {};

  function $(id) { return document.getElementById(id); }

  function announce(text) {
    var live = $("liveAnnouncer");
    if (live && !instant) live.textContent = text;
  }

  /* S-10: a number that counts up to its new value (or is just written without broadcast.js) */
  function setNum(node, value, fmt) {
    if (!node) return;
    if (bc && !instant) bc.count(node, value, fmt);
    else { node._bcVal = value; node.textContent = fmt(value); }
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
      laneState[label] = { status: "Waiting", steps: 0, tokens: 0, cost: 0, durationMs: 0, running: false, answer: "", error: "" };
    });
    hasVoted = false;
    revealed = false;
    battleDone = false;
    judgedShown = false;
    winnerLabel = null;
    finalScores = {};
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
        var raceTime = $("raceTime-" + label);
        if (raceTime) raceTime.textContent = seconds(v);
      }
    });
  }

  /* ---------- running order and lane header ---------- */

  function updateLane(label) {
    var st = laneState[label];
    var fill = $("raceFill-" + label);
    if (fill) fill.style.setProperty("--p", String(Math.min(100, Math.round((st.steps / meta.maxSteps) * 100))));
    var time = $("raceTime-" + label);
    if (time) time.textContent = seconds(st.durationMs);
    setNum($("raceCost-" + label), st.cost, costText);
    setNum($("laneTokens-" + label), st.tokens, tokensText);
    lanes.setStatus(label, st.status);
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
  function checkWord(verdict) {
    if (verdict.passed === null) return { cls: "is-judged", text: "Judged " + (verdict.judgeScore || 0) + "/10" };
    return verdict.passed ? { cls: "is-pass", text: "Passed" } : { cls: "is-fail", text: "Failed" };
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

  function points(n) {
    return (Math.round(n * 10) / 10).toFixed(1);
  }

  function signed(n) {
    return (n > 0 ? "+" : n < 0 ? "\u2212" : "\u00b1") + Math.abs(Math.round(n));
  }

  /* One card per lane. The rows line up across the cards (subgrid), so the answers, checks and
     scores can be compared straight across. */
  function buildCard(label, verdict, part, isWinner) {
    var st = laneState[label];
    var card = el("article", "result-card lane-" + label.toLowerCase() + (isWinner ? " is-winner" : ""));
    card.id = "card-" + label;
    card.setAttribute("aria-labelledby", "verdictName-" + label);

    var head = el("header", "result-head");
    var who = el("div", "result-who");
    who.appendChild(lanes.laneTag(label));
    var known = revealed && meta.participants[label];
    var name = el("h3", "result-name", known ? known.realName : "Agent " + label);
    name.id = "verdictName-" + label;
    who.appendChild(name);
    head.appendChild(who);
    var marks = el("p", "result-marks");
    marks.id = "cardMarks-" + label;
    if (isWinner) {
      var pick = el("span", "result-pick");
      pick.appendChild(crownSvg());
      pick.appendChild(document.createTextNode("Judge\u2019s pick"));
      marks.appendChild(pick);
    }
    head.appendChild(marks);
    head.appendChild(el("p", "result-model", known ? known.provider + " \u00b7 " + known.model : ""));
    card.appendChild(head);

    var check = checkWord(verdict);
    card.appendChild(el("p", "result-check " + check.cls, check.text));

    var answerBox = el("div", "result-answer-box");
    var empty = !st.answer;
    var text = st.answer || (st.status === "Step limit" ? "No final answer" : st.status === "Error" ? "No answer" : "(empty answer)");
    var answer = el("div", "result-answer font-mono" + (empty ? " is-empty" : st.answer.length <= 60 ? " is-short" : ""), text);
    answer.id = "answer-" + label;
    answerBox.appendChild(answer);
    var more = el("button", "step-more result-more", "Show all");
    more.type = "button";
    more.hidden = true;
    more.setAttribute("aria-expanded", "false");
    more.setAttribute("aria-controls", answer.id);
    more.addEventListener("click", function () {
      var open = answer.classList.toggle("is-open");
      more.textContent = open ? "Show less" : "Show all";
      more.setAttribute("aria-expanded", open ? "true" : "false");
    });
    answerBox.appendChild(more);
    card.appendChild(answerBox);

    var score = el("div", "result-score");
    var line = el("p", "result-points");
    line.appendChild(el("strong", "verdict-score font-mono tabular-nums", points(verdict.score)));
    line.appendChild(el("span", "result-of", "/100"));
    var elo = el("span", "result-elo font-mono tabular-nums");
    elo.id = "eloDelta-" + label;
    elo.hidden = true;
    line.appendChild(elo);
    score.appendChild(line);
    var track = el("div", "score-bar-track");
    track.setAttribute("aria-hidden", "true");
    (part ? [["correct", "is-correct"], ["speed", "is-speed"], ["cost", "is-cost"]] : [["total", "is-correct"]])
      .forEach(function (c) {
        var seg = el("span", "score-bar-fill " + c[1]);
        seg.style.setProperty("--p", String(part ? part[c[0]] : verdict.score));
        track.appendChild(seg);
      });
    score.appendChild(track);
    if (part) {
      score.appendChild(el("p", "visually-hidden",
        "Correctness " + points(part.correct) + " of 70, speed " + points(part.speed) + " of 15, cost " + points(part.cost) + " of 15"));
    }
    card.appendChild(score);

    card.appendChild(el("p", "result-reason", verdict.reason || ""));

    var stats = el("p", "result-stats font-mono tabular-nums");
    [seconds(st.durationMs), costText(st.cost), st.steps + (st.steps === 1 ? " step" : " steps")].forEach(function (s) {
      stats.appendChild(el("span", null, s));
    });
    card.appendChild(stats);
    return card;
  }

  /* "Show all" only where the clamp really hides something */
  function syncAnswers() {
    document.querySelectorAll("#judgeScoresWrap .result-answer").forEach(function (a) {
      var more = a.parentNode.querySelector(".result-more");
      more.hidden = !a.classList.contains("is-open") && a.scrollHeight <= a.clientHeight + 1;
    });
  }
  window.addEventListener("resize", syncAnswers);

  /* the finished layout: cards and vote bar on top, the race folded away below */
  function showResults() {
    var panel = $("resultsPanel");
    panel.classList.remove("d-none");
    if (!instant) panel.classList.add("results-in");
    var race = $("raceDetails");
    race.classList.add("is-done");
    race.open = false;
    $("speedToggleBtn").hidden = true;
    var dock = $("voteDock");
    dock.classList.remove("d-none");
    var side = meta.mode === "side";
    if (side) {
      dock.classList.add("is-done", "is-side");
      $("voteAsk").classList.add("d-none");
      $("voteResult").classList.remove("d-none");
    }
    if (bc && !instant) dock.classList.add("bc-dock-in");
    syncAnswers();
    if (!instant) window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  }

  function renderResultsPanel(ev) {
    var panel = $("resultsPanel");
    var cards = $("judgeScoresWrap");
    if (!panel || !cards) return;
    cards.textContent = "";
    cards.dataset.lanes = String(labels.length);
    winnerLabel = ev.winner_label;
    judgedShown = true;
    var verdicts = {};
    ev.verdicts.forEach(function (v) {
      verdicts[v.label] = { score: v.final_score, passed: v.check_passed, judgeScore: v.judge_score, reason: v.reason };
      finalScores[v.label] = v.final_score;
    });

    var parts = scoreBreakdown(verdicts);
    labels.forEach(function (label) {
      if (!verdicts[label]) return;
      cards.appendChild(buildCard(label, verdicts[label], parts[label], ev.winner_label === label));
      if (ev.winner_label === label) $("lane-" + label).classList.add("is-winner");
    });

    var order = labels.filter(function (l) { return verdicts[l]; })
      .sort(function (x, y) { return verdicts[y].score - verdicts[x].score; });
    var run = runId;
    var showDock = function () {
      if (run === runId) showResults();
    };
    /* S-10: the verdict is staged over the dimmed board first; the cards follow it */
    if (bc && !instant) {
      bc.verdict(order.map(function (label, pos) {
        var v = verdicts[label];
        return { label: label, pos: pos + 1, score: v.score, part: parts[label], passed: v.passed, isWinner: ev.winner_label === label };
      }), ev.winner_label, displayName).then(showDock);
    } else {
      showDock();
    }
    var side = meta.mode === "side";
    var sideNote = $("sideNote");
    if (sideNote) sideNote.hidden = !side;
    var winnerName = !winnerLabel ? null : displayName(winnerLabel);
    announce("Judging finished. " + (winnerName ? "The judge picked " + winnerName + "." : "The judge found no clear winner.") +
      (hasVoted || side || meta.voted ? "" : " Cast your vote below."));
  }

  /* ---------- reveal and vote ---------- */

  function setIdentity(label, who) {
    meta.participants[label] = { label: label, realName: who.display_name, model: who.model, provider: who.provider };
  }

  /* the names are turned out from the lowest score to the highest, so the best comes last */
  var REVEAL_STEP = 260;
  function revealDelay(label) {
    var own = finalScores[label] || 0;
    return labels.filter(function (l) {
      var other = finalScores[l] || 0;
      return other < own || (other === own && labels.indexOf(l) < labels.indexOf(label));
    }).length * REVEAL_STEP;
  }

  /* with `animate` (a fresh vote) each card comes out of the dark in turn */
  function revealAgentIdentities(animate) {
    revealed = true;
    labels.forEach(function (label, idx) {
      var info = meta.participants[label];
      if (!info) return;
      var full = info.provider + " \u00b7 " + info.model;
      var lane = function () {
        var nameEl = $("laneName-" + label);
        if (nameEl) { nameEl.textContent = info.realName; nameEl.title = info.realName + ", " + full; }
      };
      var race = function () {
        var raceNameEl = $("raceName-" + label);
        if (raceNameEl) raceNameEl.textContent = info.realName;
        var raceNameCol = $("raceNameCol-" + label);
        if (raceNameCol) raceNameCol.title = info.realName;
      };
      var verdict = function () {
        var verdictName = $("verdictName-" + label);
        if (!verdictName) return;
        verdictName.textContent = info.realName;
        verdictName.title = full;
        var model = verdictName.closest(".result-head").querySelector(".result-model");
        if (model) model.textContent = info.provider + " \u00b7 " + info.model;
      };
      if (animate && bc) {
        var delay = revealDelay(label);
        var card = $("card-" + label);
        if (card) card.style.setProperty("--reveal-delay", delay + "ms");
        verdict();  /* the name is in place; the card's own light turns it out of the dark */
        race();
        lane();
        return;
      }
      lane();
      race();
      verdict();
    });
    showCompareLink();
  }

  function showCompareLink() {
    var link = $("compareLink");
    if (!link) return;
    if (!agentIds) {
      agentIds = window.AgentArena.fetchJson("/api/agents").then(function (body) {
        var map = {};
        (body.agents || []).forEach(function (a) { map[a.display_name] = a.id; });
        return map;
      });
    }
    agentIds.then(function (map) {
      var ids = labels.map(function (l) { return meta.participants[l] && map[meta.participants[l].realName]; }).filter(Boolean);
      if (ids.length < 2) return;
      link.href = "/compare?agents=" + ids.join(",");
      link.classList.remove("d-none");
    }).catch(function () { agentIds = null; });
  }

  /* Another tab of this visitor may have voted meanwhile: then show the result, not a vote bar */
  function syncVote() {
    if (!meta || hasVoted || voting || !judgedShown || meta.mode === "side") return;
    var run = runId;
    window.AgentArena.fetchJson("/api/battles/" + battleId).then(function (state) {
      if (run !== runId || hasVoted || !state.battle.voted) return;
      state.participants.forEach(function (p) { if (p.display_name) setIdentity(p.label, p); });
      meta.myChoice = state.battle.my_vote ? state.battle.my_vote.label || "tie" : null;
      showVoted(null, true);
    }).catch(function () { /* the vote bar stays; voting again says why */ });
  }
  window.addEventListener("focus", syncVote);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) syncVote(); });
  window.addEventListener("storage", function (e) { if (e.key === "aa-vote-cast") syncVote(); });

  /* T-410: the headline under the reveal: did you agree with the judge? (winner_label of
     judge_result; null means the judge found no clear winner, which counts as a tie) */
  function agreementText(choice, judgeLabel) {
    if (choice === (judgeLabel || "tie")) return "You agreed with the judge";
    /* a tie on either side is not a disagreement about who won */
    if (!judgeLabel) return "The judge found no clear winner";
    return choice === "tie" ? "You called it a tie" : "You and the judge disagreed";
  }

  function storyText(choice, judgeLabel) {
    var yours = choice === "tie" ? "You called it a tie." : "You picked " + displayName(choice) + ".";
    var judges = judgeLabel ? "The judge picked " + displayName(judgeLabel) + "." : "The judge found no clear winner: the top two scores are within half a point.";
    /* T-604-B: say that Elo follows votes when the two differ */
    /* why a tie can cost one agent more than another */
    var tie = choice === "tie" ? " A tie moves points from higher-rated agents to lower-rated ones." : "";
    return yours + " " + judges + tie + (choice !== "tie" && judgeLabel && choice !== judgeLabel ? " Elo follows your vote." : "");
  }

  function showAgreement(choice) {
    var line = $("voteAgreement");
    var feedback = $("voteFeedback");
    if (!line || !feedback) return;
    line.textContent = choice ? agreementText(choice, winnerLabel) : "You already voted";
    feedback.textContent = choice ? storyText(choice, winnerLabel)
      : "You already voted on this battle. The real names are on the cards.";
  }

  function markYourPick(choice) {
    var marks = choice && choice !== "tie" && $("cardMarks-" + choice);
    if (!marks || marks.querySelector(".result-yours")) return;
    $("card-" + choice).classList.add("is-yours");
    marks.appendChild(el("span", "result-pick result-yours", "Your pick"));
  }

  /* T-508: how the vote moved each Elo, from the vote's own answer */
  function showEloDeltas(animate) {
    if (!meta.eloChange) return;
    labels.forEach(function (label) {
      var cell = $("eloDelta-" + label);
      var move = meta.eloChange[label];
      if (!cell || !move) return;
      var d = move.change;
      var fmt = function (x) { return signed(d === 0 ? 0 : x) + " Elo"; };
      cell.className = "result-elo font-mono tabular-nums " + (d > 0 ? "is-up" : d < 0 ? "is-down" : "is-flat");
      cell.title = "Elo " + move.before + " \u2192 " + move.after;
      cell.hidden = false;
      /* S-10: the change counts up, next to the revealed name */
      if (bc && animate) bc.count(cell, d, fmt, { from: 0, ms: 600, delay: revealDelay(label) + 260 });
      else cell.textContent = fmt(d);
    });
  }

  /* Shows the result of a vote: names revealed, your pick marked, the two verdicts in words.
     `already` is true when the visitor voted earlier (page reload or "Watch again"). */
  function showVoted(choice, already) {
    hasVoted = true;
    meta.voted = true;
    var dock = $("voteDock");
    if (dock) dock.classList.add("is-done");
    $("voteAsk").classList.add("d-none");
    $("voteResult").classList.remove("d-none");
    if (already) choice = meta.myChoice;  /* voted earlier: the battle body said how */
    if (choice) {
      var btn = $("voteButtons").querySelector('button[data-value="' + choice + '"]');
      if (btn) btn.classList.add("is-picked");  /* share.js reads the vote from here */
    }
    if (!already && !reduced) {
      /* the line about you and the judge lands after the last name */
      dock.style.setProperty("--verdict-delay", labels.length * REVEAL_STEP + 250 + "ms");
      dock.classList.add("is-revealing");
      $("resultsPanel").classList.remove("results-in");
      $("resultsPanel").classList.add("is-revealing");
    }
    dock.classList.remove("is-agree", "is-split");
    if (choice && choice === (winnerLabel || "tie")) dock.classList.add("is-agree");
    else if (choice && choice !== "tie" && winnerLabel) dock.classList.add("is-split");
    delete $("resultsPanel").dataset.aim;
    revealAgentIdentities(!already);
    showEloDeltas(!already);
    markYourPick(choice);
    showAgreement(choice);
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
        /* what the poster needs when it cannot read the battle again */
        mode: meta.mode,
        scripted: !meta.live,
        vote: meta.myChoice,
        rows: labels.map(function (label) {
          var info = meta.participants[label] || {};
          return { label: label, name: info.realName, score: finalScores[label] };
        })
      }
    }));
  }

  function castVote(choice) {
    if (hasVoted || voting) return;
    voting = true;
    var participantId = choice === "tie" ? null : participantIds[choice];
    lockIn(choice);
    window.AgentArena.fetchJson("/api/battles/" + battleId + "/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participant_id: participantId })
    }).then(function (body) {
      meta.myChoice = choice;
      meta.eloChange = {};
      body.reveal.forEach(function (r) {
        setIdentity(r.label, r);
        meta.eloChange[r.label] = { change: r.elo_change, before: r.elo_before, after: r.elo_after };
      });
      showVoted(choice, false);
      try { localStorage.setItem("aa-vote-cast", battleId + " " + Date.now()); } catch (e) { /* private mode */ }
      try { sessionStorage.setItem("aa-voted-battle", JSON.stringify({ battle: battleId, at: Date.now() })); } catch (e) { /* S-09: no arrival animation */ }
      /* the vote bar was replaced; keep the keyboard on the next step */
      var next = document.querySelector("#voteResult .btn-primary");
      if (next) next.focus({ preventScroll: true });
    }).catch(function (err) {
      window.AgentArena.showToast(err.message, "danger");
    }).then(function () { voting = false; lockIn(null); syncVote(); });
  }

  /* the chosen button lights up while the vote is counted; null lets go */
  function lockIn(choice) {
    var grid = $("voteButtons");
    grid.classList.toggle("is-casting", !!choice);
    grid.querySelectorAll(".vote-btn").forEach(function (b) {
      b.classList.toggle("is-locking", b.dataset.value === choice);
    });
  }

  /* aiming at a lane's button puts the spotlight on its card */
  function aimAt(value) {
    var panel = $("resultsPanel");
    if (value && value !== "tie" && !hasVoted) panel.dataset.aim = value;
    else delete panel.dataset.aim;
  }

  /* time, cost, steps and the judge's reason, for every card at once */
  var moreBtn = $("resultsMore");
  if (moreBtn) moreBtn.addEventListener("click", function () {
    var open = $("resultsPanel").classList.toggle("show-details");
    moreBtn.setAttribute("aria-pressed", open ? "true" : "false");
    syncAnswers();
  });

  function setupVoteBox() {
    var voteButtons = $("voteButtons");
    if (!voteButtons) return;
    voteButtons.textContent = "";
    $("voteAsk").classList.remove("d-none");
    $("voteResult").classList.add("d-none");
    $("voteAgreement").textContent = "";
    $("voteFeedback").textContent = "";

    var choices = labels.map(function (l) { return { value: l, text: "Agent " + l }; });
    choices.push({ value: "tie", text: "Tie" });

    choices.forEach(function (choice, idx) {
      var btn = el("button", "vote-btn");
      btn.type = "button";
      btn.dataset.value = choice.value;
      /* T-410: 1-4 vote for lane A-D, 0 or T for a tie; the hint is visual, aria-keyshortcuts tells screen readers */
      var keys = choice.value === "tie" ? "0 T" : String(idx + 1);
      btn.setAttribute("aria-keyshortcuts", keys);
      if (choice.value === "tie") btn.appendChild(lanes.laneTag("=", "lane-tie"));
      else btn.appendChild(lanes.laneTag(choice.value, "lane-" + choice.value.toLowerCase()));
      btn.appendChild(el("span", "vote-text", choice.text));
      var kbd = el("kbd", "vote-kbd", choice.value === "tie" ? "0" : String(idx + 1));
      kbd.setAttribute("aria-hidden", "true");
      btn.appendChild(kbd);
      btn.addEventListener("click", function () { castVote(choice.value); });
      ["mouseenter", "focus"].forEach(function (type) {
        btn.addEventListener(type, function () { aimAt(choice.value); });
      });
      ["mouseleave", "blur"].forEach(function (type) {
        btn.addEventListener(type, function () { aimAt(null); });
      });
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
    document.querySelectorAll("#laneMobileTabs .lane-tab").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.lane === label ? "true" : "false");
    });
    document.querySelectorAll("#battleLanesGrid .battle-lane").forEach(function (laneEl) {
      laneEl.classList.toggle("is-mobile-active", laneEl.dataset.lane === label);
    });
    /* a lane hidden with display:none could not follow its newest step; jump to the latest now */
    var timeline = $("laneTimeline-" + label);
    if (timeline) timeline.scrollTop = timeline.scrollHeight;
  }

  function renderInitialLayout() {
    var raceWrap = $("raceBarTracks");
    var tabs = $("laneMobileTabs");
    var grid = $("battleLanesGrid");

    var panel = $("resultsPanel");
    panel.classList.add("d-none");
    panel.classList.remove("results-in", "is-revealing");
    delete panel.dataset.aim;
    var dock = $("voteDock");
    dock.classList.add("d-none");
    dock.classList.remove("is-done", "is-side", "bc-dock-in", "is-revealing", "is-agree", "is-split");
    var race = $("raceDetails");
    race.classList.remove("is-done");
    race.open = true;
    /* a real run arrives in real time and cannot be paced: its replay page does that */
    $("speedToggleBtn").hidden = meta.live;
    $("replayBtn").hidden = meta.live;
    raceWrap.textContent = "";
    tabs.textContent = "";
    grid.textContent = "";
    grid.dataset.lanes = String(labels.length);

    labels.forEach(function (label, idx) {
      raceWrap.appendChild(lanes.towerRow(label, "Agent " + label, meta.maxSteps, idx + 1));
      tabs.appendChild(lanes.tab(label, idx === 0, selectMobileLane));
      grid.appendChild(lanes.lane(label, "Agent " + label, idx === 0));
    });
    activeMobileLane = labels[0];
    setupVoteBox();
    setClock(0);
  }

  /* ---------- events ---------- */

  /* a finished battle stays behind its loading box until every event is drawn */
  function showStage() {
    clearStateBox();
    var stage = $("raceStage");
    if (stage) stage.classList.remove("is-pending");
  }

  function handleEvent(ev) {
    if (ev.type === "battle_started") {
      if (instant) return;
      /* the lane clocks start now, on the server's time scale */
      timeScale = ev.time_scale || timeScale;
      /* a resumed stream says where the race is now; the page's own snapshot is older */
      t0 = performance.now() - (ev.elapsed_ms != null ? ev.elapsed_ms : meta.resumeMs || 0) * timeScale;
      tickTimer = setInterval(tick, TICK_MS);
      setBattleStatus("Running", "status-running");
      return;
    }
    if (ev.type === "judging_started") {
      setBattleStatus("Judging", "status-judging");
      announce("All agents finished. The judge is scoring the answers.");
      return;
    }
    if (ev.type === "judge_result") {
      if (instant) showStage();
      renderResultsPanel(ev);
      if (meta.mode === "side") publishResult();
      else if (meta.voted) showVoted(null, true);
      else syncVote();  /* voted in another tab while this one was racing */
      return;
    }
    if (ev.type === "battle_finished") {
      closeStream();  /* before the server ends the response, so EventSource does not reconnect and replay */
      battleDone = true;
      setReplayLabel("Watch again");
      if (instant && !judgedShown) showStage();  /* a battle that ended without a verdict */
      setClock(ev.duration_ms || 0);
      setBattleStatus("Finished", "status-finished");
      return;
    }

    var label = ev.participant_label;
    /* joining a real run late: its events say how long it has been going */
    if (meta.live && !instant && virtualNow() < ev.duration_ms) t0 = performance.now() - ev.duration_ms * timeScale;
    if (!label || !laneState[label]) return;
    var st = laneState[label];

    if (ev.step != null) st.steps = Math.max(st.steps, ev.step);
    st.tokens = lanes.tokenTotal(st.tokens, ev);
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
      st.answer = ev.final_answer || "";
      /* polite, so a screen reader hears each finish without the lanes being read out (T-305-b) */
      announce("Agent " + label + " finished in " + seconds(st.durationMs) + ".");
    } else if (ev.type === "agent_error") {
      st.status = "Error";
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
      st.error = ev.error || "";
      announce("Agent " + label + " stopped with an error.");
    }

    updateLane(label);
    if (bc && !instant) bc.race(ev, laneState, displayName);
    lanes.addStep(label, ev, meta.maxSteps, !instant);
  }

  /* ---------- stream control ---------- */

  var EVENT_TYPES = ["battle_started", "agent_started", "model_call", "tool_call", "tool_result",
    "agent_finished", "agent_error", "judging_started", "judge_result", "battle_finished"];

  function startStream() {
    closeStream();
    resetState();
    renderInitialLayout();
    if (meta.voted || meta.mode === "side") revealAgentIdentities();
    var stage = $("raceStage");
    var run = ++runId;
    var race = meta.race;  /* joining a race under way: no lights, the clock starts where it is */
    meta.race = null;      /* "Watch again" and "2x speed" start from zero */
    meta.resumeMs = race && !instant ? race.elapsed_ms : 0;
    if (race && !instant) {
      speedMultiplier = race.speed === 2 ? 2 : 1;
      $("speedToggleBtn").setAttribute("aria-pressed", speedMultiplier === 2 ? "true" : "false");
    }
    if (instant) {
      setBattleStatus("Loading", "status-judging");
      openStream();
      return;
    }
    setReplayLabel("Restart");  /* there is nothing to watch "again" until the flag */
    clearStateBox();
    /* R-05: the lanes are laid out, the stage no longer needs to hold their room */
    if (stage) stage.classList.remove("is-pending");
    if (race) {
      openStream(true);
      return;
    }
    /* S-10: the stream opens on "lights out"; without broadcast.js it opens at once */
    setBattleStatus("On the grid", "status-judging");
    (bc ? bc.startLights($("raceStage")) : Promise.resolve()).then(function () {
      if (run === runId) openStream();
    });
  }

  function setReplayLabel(text) {
    var label = $("replayLabel");
    if (label) label.textContent = text;
  }

  function openStream(resume) {
    if (!instant) setBattleStatus("Connecting", "status-judging");
    var speed = instant ? 1000 : speedMultiplier;
    source = new EventSource("/api/battles/" + battleId + "/stream?speed=" + speed + (resume ? "&resume=1" : ""));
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
    var promptEl = $("battleTaskPrompt");
    var replayBtn = $("replayBtn");
    var speedBtn = $("speedToggleBtn");
    var maxLabel = $("raceMax");

    if (titleEl) titleEl.textContent = task.title;
    document.title = task.title + " — Live battle — AgentArena";
    $("battleTaskCategory").textContent = category;
    $("battleTaskDifficulty").textContent = difficulty;
    if (promptEl) promptEl.textContent = task.prompt;
    if (maxLabel) maxLabel.textContent = "Steps used, max " + meta.maxSteps;
    var modeEl = $("battleMode");
    if (modeEl) {
      modeEl.textContent = meta.mode === "side" ? "Side by side" : "Blind";
      modeEl.className = "battle-tag mode-badge" + (meta.mode === "side" ? " is-side" : "");
      modeEl.title = meta.mode === "side" ? "Names shown from the start, no vote, not counted on the leaderboard"
        : "Names hidden until you vote";
    }

    syncPrompt();

    if (replayBtn) {
      replayBtn.addEventListener("click", function () {
        instant = false;
        startStream();
      });
    }

    if (speedBtn) {
      speedBtn.addEventListener("click", function () {
        speedMultiplier = speedMultiplier === 1 ? 2 : 1;
        /* constant label, state lives in aria-pressed (a label that flips plus aria-pressed reads twice) */
        speedBtn.setAttribute("aria-pressed", speedMultiplier === 2 ? "true" : "false");
        instant = false;
        startStream();
      });
    }
  }

  /* The server renders the prompt, so the control is set before the first data arrives and the
     link never pops in or out (R-05). */
  var syncPrompt = lanes.promptToggle($("battleTaskPrompt"), $("promptToggle"));

  function loadBattle() {
    window.AgentArena.showLoading(stateBox(), "Loading the battle…");
    window.AgentArena.fetchJson("/api/battles/" + battleId).then(startBattle).catch(function (err) {
      window.AgentArena.showError(stateBox(), "The battle could not be loaded. " + err.message, loadBattle);
    });
  }

  function startBattle(state) {
    labels = [];
    meta = {
      task: state.battle.task, maxSteps: state.battle.max_steps, voted: state.battle.voted, participants: {},
      /* T-411: "side" battles show the names from the start and take no vote */
      mode: state.battle.mode === "side" ? "side" : "blind",
      live: state.battle.live,  /* run by the real engine: events arrive in real time */
      race: state.battle.race,
      myChoice: state.battle.my_vote ? state.battle.my_vote.label || "tie" : null
    };
    state.participants.forEach(function (p) {
      labels.push(p.label);
      participantIds[p.label] = p.id;
      if (p.display_name) setIdentity(p.label, p);
    });
    activeMobileLane = labels[0];
    instant = state.battle.status === "finished";
    showHeader();
    if (state.battle.unscripted) return showUnscripted();
    startStream();
  }

  /* a visitor's own task in the demo: nothing ran, the server's notice says so */
  function showUnscripted() {
    clearStateBox();
    $("raceDetails").hidden = true;
    document.querySelector(".battle-clockbox .battle-clock").hidden = true;
    document.querySelector(".battle-buttons").hidden = true;
    $("unscriptedNote").hidden = false;
    setBattleStatus("Not scored", "status-finished");
  }

  loadBattle();

  /* T-410: lets the console feed one event, e.g. a step-limit ending before the generator sends one */
  window.AgentArena.battleDebug = { handleEvent: handleEvent };
})();
