/* AgentArena — live battle replay, race bar and blind voting (battle.html)

   URL params (dev only):
     ?worst=1        load the worst-case fixture (4 lanes, 4,000-char output, long title)
     ?state=start    freeze the replay at the very start (all lanes waiting)
     ?state=mid      freeze the replay mid-race
     ?state=judged   jump to the judge verdict, before the vote
     ?state=voted    jump to the verdict, vote for the judge's winner and reveal names
*/
(function () {
  "use strict";

  var fixtures = window.FIXTURES;
  if (!fixtures || !fixtures.sampleBattleMeta || !fixtures.sampleStream) return;

  var params = new URLSearchParams(window.location.search);
  var worst = params.get("worst") === "1" && fixtures.worst;
  var stateParam = params.get("state");

  var meta = worst ? fixtures.worst.battleMeta : fixtures.sampleBattleMeta;
  var stream = worst ? fixtures.worst.stream : fixtures.sampleStream;
  var labels = Object.keys(meta.participants);

  /* Replay runs DILATION times slower than the clock the agents report,
     so a 5.3 s battle takes about 12 s and the cards stay readable. */
  var DILATION = 2.2;
  var LEAD_MS = 350;
  var MID_CUTOFF_MS = 2500;
  var TICK_MS = 80;

  var nf = new Intl.NumberFormat("en-US");
  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var laneColors = { A: "var(--lane-a)", B: "var(--lane-b)", C: "var(--lane-c)", D: "var(--lane-d)" };

  var speedMultiplier = 1;
  var replayTimers = [];
  var tickTimer = null;
  var activeMobileLane = labels[0];
  var hasVoted = false;
  var instant = false;
  var revealed = false;
  var winnerLabel = null;
  var judgedShown = false;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var t0 = 0;
  var virtualOffset = 0;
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
  }

  function clearTimers() {
    replayTimers.forEach(function (id) { clearTimeout(id); });
    replayTimers = [];
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  function virtualNow() {
    return virtualOffset + ((performance.now() - t0) * speedMultiplier) / DILATION;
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
    if (nearBottom && !instant) {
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
          setRest(label, "bi bi-stopwatch", "Finished " + ordinal(finished.indexOf(label) + 1) + " of " + labels.length + " in " + seconds(st.durationMs));
        } else if (anyRunning) {
          setRest(label, "bi bi-hourglass-split", "Done. Waiting for the other agents\u2026");
        } else {
          setRest(label, "bi bi-hourglass-split", "Done. Waiting for the judge\u2026");
        }
      } else if (st.status === "Error") {
        setRest(label, "bi bi-exclamation-circle", "Stopped after " + seconds(st.durationMs));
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

  function renderResultsPanel(ev) {
    var panel = $("resultsPanel");
    var scoresWrap = $("judgeScoresWrap");
    if (!panel || !scoresWrap) return;
    scoresWrap.textContent = "";
    scoresWrap.dataset.lanes = String(labels.length);
    winnerLabel = ev.winner_label;
    judgedShown = true;

    labels.forEach(function (label) {
      var verdict = ev.verdicts && ev.verdicts[label];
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
        scoreBadge.className = "aa-badge " + (verdict.passed ? "aa-badge-easy" : "aa-badge-hard");
        scoreBadge.appendChild(icon(verdict.passed ? "bi bi-check-lg" : "bi bi-x-lg"));
        scoreBadge.appendChild(document.createTextNode(verdict.passed ? "Check passed" : "Check failed"));
      }
      if (isWinner) {
        var laneEl = $("lane-" + label);
        if (laneEl) laneEl.classList.add("is-winner");
        var crownSlot = $("laneCrownSlot-" + label);
        if (crownSlot && !crownSlot.firstChild) {
          var crown = crownSvg();
          if (!instant) crown.classList.add("is-shown");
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
      var pass = el("span", "aa-badge " + (verdict.passed ? "aa-badge-easy" : "aa-badge-hard"));
      pass.appendChild(icon(verdict.passed ? "bi bi-check-lg" : "bi bi-x-lg"));
      pass.appendChild(document.createTextNode(verdict.passed ? "Check passed" : "Check failed"));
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
      if (instant) fill.style.animation = "none";
      track.appendChild(fill);

      row.appendChild(top);
      row.appendChild(badges);
      row.appendChild(track);
      row.appendChild(el("p", "verdict-reason", verdict.reason || ""));
      scoresWrap.appendChild(row);
    });

    panel.classList.remove("d-none");
    if (!instant) panel.classList.add("results-in");
    var link = $("verdictLink");
    if (link) link.classList.remove("d-none");
    updateRestNotes();
    var winnerName = revealed ? meta.participants[winnerLabel].realName : "Agent " + winnerLabel;
    announce("Judging finished. The judge picked " + winnerName + ". Cast your vote below.");
  }

  /* ---------- reveal and vote ---------- */

  function revealAgentIdentities() {
    revealed = true;
    labels.forEach(function (label) {
      var info = meta.participants[label];
      var identityEl = $("laneIdentity-" + label);
      if (identityEl) {
        identityEl.classList.remove("is-flipping");
        void identityEl.offsetWidth;
        if (!instant) identityEl.classList.add("is-flipping");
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

  function castVote(choice) {
    if (hasVoted) return;
    hasVoted = true;
    var buttons = $("voteButtons").querySelectorAll("button");
    buttons.forEach(function (b) {
      /* aria-disabled, not disabled: a disabled button drops keyboard focus to <body> */
      b.setAttribute("aria-disabled", "true");
      if (b.dataset.value === choice) {
        b.classList.add("is-picked");
        b.insertBefore(icon("bi bi-check-lg"), b.firstChild);
      }
    });
    revealAgentIdentities();

    var feedback = $("voteFeedback");
    if (feedback) {
      var picked = choice === "tie" ? "a tie" : meta.participants[choice].realName + " (Agent " + choice + ")";
      feedback.textContent = "";
      feedback.appendChild(icon("bi bi-check-circle-fill"));
      feedback.appendChild(el("span", null, "Vote recorded for " + picked + ". The real model behind each lane is now shown above."));
      feedback.classList.remove("d-none");
    }
    /* No toast and no announce() here: the role="status" feedback line above is the single
       announcement, so a screen reader does not hear the vote three times. */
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

    var choices = labels.map(function (l) { return { value: l, text: "Agent " + l, dot: "lane-dot-" + l.toLowerCase() }; });
    choices.push({ value: "tie", text: "Tie", dot: null });

    choices.forEach(function (choice) {
      var btn = el("button", "btn btn-outline-secondary vote-btn");
      btn.type = "button";
      btn.dataset.value = choice.value;
      if (choice.dot) btn.appendChild(el("span", "lane-dot " + choice.dot));
      btn.appendChild(document.createTextNode(choice.text));
      btn.addEventListener("click", function () { castVote(choice.value); });
      voteButtons.appendChild(btn);
    });
  }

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
      return;
    }
    if (ev.type === "battle_finished") {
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
    } else if (ev.type === "agent_finished") {
      st.status = "Done";
      st.running = false;
      st.durationMs = ev.duration_ms || st.durationMs;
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

  /* ---------- replay control ---------- */

  function startReplay(options) {
    options = options || {};
    clearTimers();
    resetState();
    renderInitialLayout();
    setBattleStatus("Running", "status-running");

    var grid = $("battleLanesGrid");
    var cutoff = options.cutoff == null ? -1 : options.cutoff;

    if (cutoff >= 0) {
      /* dev jump: apply everything up to the cutoff at once, no animation */
      instant = true;
      if (grid) grid.classList.add("is-instant");
      stream.forEach(function (ev) {
        if ((ev.duration_ms || 0) <= cutoff) handleEvent(ev);
      });
      labels.forEach(function (label) {
        var st = laneState[label];
        if (st.running) st.durationMs = cutoff;
        updateLaneMetrics(label);
      });
      if (!battleDone) setClock(cutoff);
      if (options.vote && winnerLabel) castVote(winnerLabel);
      instant = false;
      if (grid) grid.classList.remove("is-instant");
      return;
    }

    if (grid) grid.classList.remove("is-instant");
    instant = false;
    t0 = performance.now() + LEAD_MS;
    virtualOffset = 0;
    tickTimer = setInterval(function () {
      if (performance.now() >= t0) tick();
    }, TICK_MS);

    stream.forEach(function (ev) {
      var wait = LEAD_MS + ((ev.duration_ms || 0) * DILATION) / speedMultiplier;
      replayTimers.push(setTimeout(function () {
        handleEvent(ev);
        if (ev.type === "battle_finished" && tickTimer) {
          clearInterval(tickTimer);
          tickTimer = null;
        }
      }, wait));
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var titleEl = $("battleTaskTitle");
    var catEl = $("battleTaskCategory");
    var diffEl = $("battleTaskDifficulty");
    var promptEl = $("battleTaskPrompt");
    var promptToggle = $("promptToggle");
    var replayBtn = $("replayBtn");
    var speedBtn = $("speedToggleBtn");
    var maxLabel = $("raceMax");
    var worstBadge = $("worstBadge");

    if (titleEl) titleEl.textContent = meta.taskTitle;
    document.title = meta.taskTitle + " — Live battle — AgentArena";
    if (catEl && window.AgentArena) {
      catEl.textContent = meta.category;
      catEl.className = "aa-badge " + window.AgentArena.getCategoryBadgeClass(meta.category);
    }
    if (diffEl && window.AgentArena) {
      diffEl.textContent = meta.difficulty;
      diffEl.className = "aa-badge " + window.AgentArena.getDifficultyBadgeClass(meta.difficulty);
    }
    if (promptEl) promptEl.textContent = meta.prompt;
    if (maxLabel) maxLabel.textContent = "Steps used, max " + meta.maxSteps;
    if (worstBadge && worst) worstBadge.classList.remove("d-none");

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

    if (replayBtn) replayBtn.addEventListener("click", function () { startReplay(); });

    if (speedBtn) {
      speedBtn.addEventListener("click", function () {
        speedMultiplier = speedMultiplier === 1 ? 2 : 1;
        /* constant label, state lives in aria-pressed (a label that flips plus aria-pressed reads twice) */
        speedBtn.setAttribute("aria-pressed", speedMultiplier === 2 ? "true" : "false");
        startReplay();
      });
    }

    if (stateParam === "start") startReplay({ cutoff: 0 });
    else if (stateParam === "mid") startReplay({ cutoff: MID_CUTOFF_MS });
    else if (stateParam === "judged") startReplay({ cutoff: 1e9 });
    else if (stateParam === "voted") startReplay({ cutoff: 1e9, vote: true });
    else startReplay();
  });
})();
