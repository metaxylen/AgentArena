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
  var judgedShown = false;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
    if (c) c.textContent = seconds(ms);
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
    var tokensEl = $("laneTokens-" + label);
    if (tokensEl) tokensEl.textContent = nf.format(st.tokens);
    var costEl = $("laneCost-" + label);
    if (costEl) costEl.textContent = usd.format(st.cost);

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
          setRest(label, "bi bi-stopwatch", "Finished " + ordinal(finished.indexOf(label) + 1) + " of " + finished.length + " in " + seconds(st.durationMs));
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

  function crownSvg() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "lane-crown");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Winner");
    var path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M3 7l4.5 4L12 4l4.5 7L21 7l-2 11H5L3 7zm2.4 13h13.2v2H5.4v-2z");
    path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
    return svg;
  }

  /* passed is true, false, or null when only the judge scores the task (no automatic check) */
  function checkBadge(passed) {
    if (passed === null) return { cls: "aa-badge-neutral", icon: "bi bi-hammer", text: "Judge scored" };
    return passed
      ? { cls: "aa-badge-easy", icon: "bi bi-check-lg", text: "Check passed" }
      : { cls: "aa-badge-hard", icon: "bi bi-x-lg", text: "Check failed" };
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
      verdicts[v.label] = { score: v.final_score, passed: v.check_passed, reason: v.reason };
      finalScores[v.label] = v.final_score;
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

      /* verdict row */
      var row = el("div", "verdict-row" + (isWinner ? " is-winner" : ""));
      row.dataset.lane = label;

      var top = el("div", "verdict-top");
      var who = el("div", "verdict-who");
      who.appendChild(el("span", "lane-dot lane-dot-" + label.toLowerCase()));
      var name = el("strong", null, "Agent " + label);
      name.id = "verdictName-" + label;
      who.appendChild(name);
      top.appendChild(who);
      top.appendChild(el("span", "verdict-score font-mono tabular-nums", verdict.score + " / 100"));

      var badges = el("div", "verdict-badges");
      var check = checkBadge(verdict.passed);
      var pass = el("span", "aa-badge " + check.cls);
      pass.appendChild(icon(check.icon));
      pass.appendChild(document.createTextNode(check.text));
      badges.appendChild(pass);
      if (isWinner) {
        var win = el("span", "aa-badge aa-badge-medium");
        win.appendChild(icon("bi bi-trophy-fill"));
        win.appendChild(document.createTextNode("Judge's pick"));
        badges.appendChild(win);
      }

      var track = el("div", "score-bar-track");
      var fill = el("div", "score-bar-fill");
      fill.style.setProperty("--p", String(verdict.score));
      fill.style.backgroundColor = laneColors[label];
      track.appendChild(fill);

      row.appendChild(top);
      row.appendChild(badges);
      row.appendChild(track);
      row.appendChild(el("p", "verdict-reason", verdict.reason || ""));
      scoresWrap.appendChild(row);
    });

    panel.classList.remove("d-none");
    panel.classList.add("results-in");
    var link = $("verdictLink");
    if (link) link.classList.remove("d-none");
    updateRestNotes();
    var winnerName = !winnerLabel ? null : revealed ? meta.participants[winnerLabel].realName : "Agent " + winnerLabel;
    announce("Judging finished. " + (winnerName ? "The judge picked " + winnerName + "." : "The judge found no clear winner.") +
      (hasVoted ? "" : " Cast your vote below."));
    if (!winnerName) {
      var verdictHeading = $("verdictHeading");
      if (verdictHeading) verdictHeading.textContent = "Judge verdict: no clear winner";
    }
  }

  /* ---------- reveal and vote ---------- */

  function setIdentity(label, who) {
    meta.participants[label] = { label: label, realName: who.display_name, model: who.model, provider: who.provider };
  }

  function revealAgentIdentities() {
    revealed = true;
    labels.forEach(function (label) {
      var info = meta.participants[label];
      if (!info) return;
      var identityEl = $("laneIdentity-" + label);
      if (identityEl) {
        identityEl.classList.remove("is-flipping");
        void identityEl.offsetWidth;
        identityEl.classList.add("is-flipping");
      }
      var nameEl = $("laneName-" + label);
      if (nameEl) { nameEl.textContent = info.realName; nameEl.title = info.realName; }
      var modelEl = $("laneModel-" + label);
      if (modelEl) {
        modelEl.textContent = info.provider + " \u00b7 " + info.model;
        modelEl.title = info.provider + " \u00b7 " + info.model;
        modelEl.classList.add("font-mono");
      }
      var raceNameEl = $("raceName-" + label);
      if (raceNameEl) raceNameEl.textContent = info.realName;
      var raceNameCol = $("raceNameCol-" + label);
      if (raceNameCol) raceNameCol.title = info.realName;
      var verdictName = $("verdictName-" + label);
      if (verdictName) verdictName.textContent = info.realName + " (Agent " + label + ")";
    });
  }

  /* Shows the result of a vote: buttons locked, names revealed, a status line.
     `already` is true when the visitor voted earlier (page reload or replay). */
  function showVoted(choice, already) {
    hasVoted = true;
    meta.voted = true;
    var buttons = $("voteButtons").querySelectorAll("button");
    buttons.forEach(function (b) {
      /* aria-disabled, not disabled: a disabled button drops keyboard focus to <body> */
      b.setAttribute("aria-disabled", "true");
      if (choice && b.dataset.value === choice) {
        b.classList.add("is-picked");
        b.insertBefore(icon("bi bi-check-lg"), b.firstChild);
      }
    });
    revealAgentIdentities();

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

  function castVote(choice) {
    if (hasVoted || voting) return;
    voting = true;
    var participantId = choice === "tie" ? null : participantIds[choice];
    window.AgentArena.fetchJson("/api/battles/" + battleId + "/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participant_id: participantId })
    }).then(function (body) {
      body.reveal.forEach(function (r) { setIdentity(r.label, r); });
      showVoted(choice, false);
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
      var btn = el("button", "btn btn-outline-secondary vote-btn");
      btn.type = "button";
      btn.dataset.value = choice.value;
      /* T-410: 1-4 vote for lane A-D, 0 or T for a tie; the hint is visual, aria-keyshortcuts tells screen readers */
      var keys = choice.value === "tie" ? "0 T" : String(idx + 1);
      btn.setAttribute("aria-keyshortcuts", keys);
      if (choice.dot) btn.appendChild(el("span", "lane-dot " + choice.dot));
      btn.appendChild(document.createTextNode(choice.text));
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
    var row = el("div", "race-track-row");

    var nameCol = el("div", "race-name");
    nameCol.id = "raceNameCol-" + label;
    nameCol.appendChild(el("span", "lane-dot lane-dot-" + label.toLowerCase()));
    var nameSpan = el("span", null, "Agent " + label);
    nameSpan.id = "raceName-" + label;
    nameCol.appendChild(nameSpan);

    var track = el("div", "race-track");
    var fill = el("div", "race-fill lane-" + label.toLowerCase());
    fill.id = "raceFill-" + label;
    track.appendChild(fill);

    var count = el("div", "race-count tabular-nums font-mono", "0 / " + meta.maxSteps);
    count.id = "raceCount-" + label;

    row.appendChild(nameCol);
    row.appendChild(track);
    row.appendChild(count);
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
    top.appendChild(el("span", "lane-dot lane-dot-" + label.toLowerCase()));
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
    var lane = el("section", "battle-lane" + (idx === 0 ? " is-mobile-active" : ""));
    lane.id = "lane-" + label;
    lane.dataset.lane = label;
    lane.setAttribute("aria-labelledby", "laneName-" + label);

    var header = el("div", "lane-header");

    var identity = el("div", "lane-identity");
    identity.id = "laneIdentity-" + label;
    var nameWrap = el("div", "lane-name-wrap");
    nameWrap.appendChild(el("span", "lane-dot lane-dot-" + label.toLowerCase()));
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

    identity.appendChild(nameWrap);
    identity.appendChild(statusPill);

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
    var scoreLeft = el("span", null, "Judge score");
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
      if (meta.voted) showVoted(null, true);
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
    if (meta.voted) revealAgentIdentities();
    setBattleStatus("Connecting", "status-judging");
    clearStateBox();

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

    if (promptToggle && promptEl) {
      var syncToggle = function () {
        var open = promptEl.classList.contains("is-open");
        var clipped = promptEl.scrollHeight > promptEl.clientHeight + 1;
        promptToggle.classList.toggle("d-none", !open && !clipped);
      };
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
      syncToggle();
      window.addEventListener("resize", syncToggle);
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

  function loadBattle() {
    window.AgentArena.showLoading(stateBox(), "Loading the battle…");
    window.AgentArena.fetchJson("/api/battles/" + battleId).then(startBattle).catch(function (err) {
      window.AgentArena.showError(stateBox(), "The battle could not be loaded. " + err.message, loadBattle);
    });
  }

  function startBattle(state) {
    clearStateBox();
    labels = [];
    meta = { task: state.battle.task, maxSteps: state.battle.max_steps, voted: state.battle.voted, participants: {} };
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
