/* AgentArena: the running-order rows, lanes and step list that the battle page (battle.js) and the
   replay (replay.js) share. Model output goes into the page with textContent only.

   A lane shows the letter, the name, a status word and the tokens; under it one line per step, the
   newest one open. A tool's result joins the card of its call. */
(function () {
  "use strict";

  var AA = window.AgentArena = window.AgentArena || {};
  var nf = new Intl.NumberFormat("en-US");

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function seconds(ms) {
    return (ms / 1000).toFixed(2) + "s";
  }

  /* A lane's token count after `ev`. Both engines send running totals, so the newest one is the
     count; an agent_finished without totals leaves it as it was. */
  function tokenTotal(current, ev) {
    if (ev.type !== "model_call" && ev.type !== "agent_finished") return current;
    return Math.max(current, (ev.input_tokens || 0) + (ev.output_tokens || 0));
  }

  /* "Show prompt" only when the one-line prompt is clipped (battle and replay headers). Call the
     returned function again once the prompt text changes. */
  function promptToggle(prompt, button) {
    function sync() {
      var open = prompt.classList.contains("is-open");
      button.classList.toggle("d-none", !open && !(prompt.scrollWidth > prompt.clientWidth + 1));
    }
    button.addEventListener("click", function () {
      var open = prompt.classList.toggle("is-open");
      button.textContent = open ? "Hide prompt" : "Show prompt";
      button.setAttribute("aria-expanded", open ? "true" : "false");
      /* the open prompt scrolls (max-height), so keyboard users need to be able to focus it */
      if (open) {
        prompt.tabIndex = 0;
        prompt.setAttribute("role", "region");
        prompt.setAttribute("aria-label", "Full task prompt");
      } else {
        prompt.removeAttribute("tabindex");
        prompt.removeAttribute("role");
        prompt.removeAttribute("aria-label");
      }
      sync();
    });
    window.addEventListener("resize", sync);
    sync();
    return sync;
  }

  function laneTag(label, className) {
    var tag = el("span", "lane-tag" + (className ? " " + className : ""), label);
    tag.setAttribute("aria-hidden", "true");
    return tag;
  }

  /* one row of the running order: position, lane, progress, cost, time */
  function towerRow(label, name, maxSteps, position) {
    var lane = "lane-" + label.toLowerCase();
    var row = el("div", "race-track-row " + lane);
    row.id = "raceRow-" + label;

    var pos = el("span", "race-pos font-mono tabular-nums", "P" + position);
    pos.id = "racePos-" + label;

    var nameCol = el("div", "race-name");
    nameCol.id = "raceNameCol-" + label;
    nameCol.appendChild(laneTag(label));
    var nameSpan = el("span", null, name);
    nameSpan.id = "raceName-" + label;
    nameCol.appendChild(nameSpan);

    var track = el("div", "race-track");
    track.style.setProperty("--n", String(maxSteps));
    var fill = el("div", "race-fill " + lane);
    fill.id = "raceFill-" + label;
    track.appendChild(fill);

    var cost = el("div", "race-cost tabular-nums font-mono", "$0.0000");
    cost.id = "raceCost-" + label;
    var time = el("div", "race-time tabular-nums font-mono", "0.00s");
    time.id = "raceTime-" + label;

    [pos, nameCol, track, cost, time].forEach(function (cell) { row.appendChild(cell); });
    return row;
  }

  function tab(label, selected, onSelect) {
    var li = el("li");
    var btn = el("button", "lane-tab");
    btn.type = "button";
    btn.dataset.lane = label;
    btn.setAttribute("aria-pressed", selected ? "true" : "false");
    btn.setAttribute("aria-controls", "lane-" + label);
    var top = el("span", "d-inline-flex align-items-center gap-1");
    top.appendChild(laneTag(label, "lane-" + label.toLowerCase()));
    var name = el("span");
    name.appendChild(el("span", "tab-word", "Agent "));
    name.appendChild(document.createTextNode(label));
    top.appendChild(name);
    var status = el("span", "tab-status", "Waiting");
    status.id = "tabStatus-" + label;
    btn.appendChild(top);
    btn.appendChild(status);
    btn.addEventListener("click", function () { onSelect(label); });
    li.appendChild(btn);
    return li;
  }

  function lane(label, name, active) {
    var box = el("section", "battle-lane lane-" + label.toLowerCase() + (active ? " is-mobile-active" : ""));
    box.id = "lane-" + label;
    box.dataset.lane = label;
    box.setAttribute("aria-labelledby", "laneName-" + label);

    var header = el("div", "lane-header");
    var identity = el("div", "lane-identity");
    identity.id = "laneIdentity-" + label;
    var wrap = el("div", "lane-name-wrap");
    wrap.appendChild(laneTag(label));
    var title = el("h2", "lane-name", name);
    title.id = "laneName-" + label;
    wrap.appendChild(title);
    var status = el("span", "status-pill aa-badge-neutral", "Waiting");
    status.id = "laneStatus-" + label;
    identity.appendChild(wrap);
    identity.appendChild(status);
    header.appendChild(identity);

    var meta = el("p", "lane-tokens");
    var tokens = el("span", "font-mono tabular-nums", "0");
    tokens.id = "laneTokens-" + label;
    meta.appendChild(tokens);
    meta.appendChild(document.createTextNode(" tokens"));
    header.appendChild(meta);

    var timeline = el("div", "lane-timeline");
    timeline.id = "laneTimeline-" + label;
    timeline.tabIndex = 0;
    timeline.setAttribute("role", "region");
    timeline.setAttribute("aria-label", "Steps of Agent " + label);
    var wait = el("div", "lane-wait", "Waiting for the first step\u2026");
    wait.id = "laneWait-" + label;
    timeline.appendChild(wait);

    box.appendChild(header);
    box.appendChild(timeline);
    return box;
  }

  var PILLS = { Done: "status-finished", Error: "status-error", "Step limit": "status-limit", Running: "status-running" };

  function setStatus(label, status) {
    var pill = document.getElementById("laneStatus-" + label);
    if (pill) {
      pill.className = "status-pill " + (PILLS[status] || "aa-badge-neutral");
      pill.textContent = status;
    }
    var tabStatus = document.getElementById("tabStatus-" + label);
    if (tabStatus) tabStatus.textContent = status;
    var row = document.getElementById("raceRow-" + label);
    if (row) row.dataset.status = status;
  }

  function codeBlock(text, ariaLabel) {
    var pre = el("pre", "step-pre font-mono", text);
    pre.tabIndex = 0;
    pre.setAttribute("role", "region");
    pre.setAttribute("aria-label", ariaLabel);
    return pre;
  }

  function card(kind, title, aside) {
    var node = el("details", "step-card " + kind);
    var head = el("summary", "step-card-head");
    head.appendChild(el("span", "step-card-title", title));
    if (aside) head.appendChild(el("span", "step-card-aside font-mono tabular-nums", aside));
    /* a card the reader opened or closed by hand stays as they left it */
    head.addEventListener("click", function () { node.dataset.kept = "1"; });
    node.appendChild(head);
    return node;
  }

  function stepCard(ev, maxSteps) {
    var node;
    if (ev.type === "model_call") {
      node = card("step-card-thinking", "Step " + ev.step + ", thinking",
        nf.format((ev.input_tokens || 0) + (ev.output_tokens || 0)) + " tokens so far");
      node.appendChild(el("p", "step-text" + (ev.text ? "" : " text-muted-custom"),
        ev.text || "No text, the model went straight to a tool call."));
    } else if (ev.type === "tool_call") {
      node = card("step-card-tool", "Step " + ev.step + ", " + ev.tool);
      node.dataset.tool = ev.tool;
      node.appendChild(codeBlock(ev.arguments || "", "Arguments for " + ev.tool));
    } else if (ev.type === "agent_finished" && ev.status === "limit") {
      /* T-410: the agent used every step without a final answer (docs/contracts.md) */
      node = card("step-card-limit", "Step limit", seconds(ev.duration_ms || 0));
      node.appendChild(el("p", "step-final-answer is-empty", "No final answer"));
      node.appendChild(el("p", "step-text", "Stopped after " + (ev.steps || maxSteps) + " of " + maxSteps + " steps."));
    } else if (ev.type === "agent_finished") {
      node = card("step-card-final", "Final answer", seconds(ev.duration_ms || 0));
      node.appendChild(el("div", "step-final-answer font-mono" + (ev.final_answer ? "" : " is-empty"),
        ev.final_answer || "(empty answer)"));
    } else if (ev.type === "agent_error") {
      node = card("step-card-error", "Agent stopped", seconds(ev.duration_ms || 0));
      node.appendChild(el("p", "step-text", ev.error || ev.text || "Agent execution failed."));
    } else {
      return null;
    }
    return node;
  }

  /* Adds the event to the lane: a new card (the earlier ones close to one line), or a tool's
     output under the call it answers. `follow` keeps the newest step in view. */
  function addStep(label, ev, maxSteps, follow) {
    var timeline = document.getElementById("laneTimeline-" + label);
    if (!timeline) return;
    var nearBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 80;
    var last = timeline.lastElementChild;
    if (ev.type === "tool_result") {
      var failed = ev.ok === false;
      if (!last || last.dataset.tool !== ev.tool) {
        last = card("step-card-tool", "Result, " + ev.tool);
        append(timeline, last);
      }
      if (failed) {
        last.classList.add("is-error");
        last.querySelector(".step-card-title").textContent += " failed";
      }
      var out = ev.output == null || ev.output === "" ? "(no output)" : String(ev.output);
      var pre = codeBlock(out, "Output of " + ev.tool);
      pre.classList.add("step-output");
      last.appendChild(pre);
    } else {
      var node = stepCard(ev, maxSteps);
      if (!node) return;
      append(timeline, node);
    }
    if (follow && nearBottom) timeline.scrollTop = timeline.scrollHeight;
  }

  function append(timeline, node) {
    var wait = timeline.querySelector(".lane-wait");
    if (wait) wait.remove();
    Array.prototype.forEach.call(timeline.children, function (other) {
      if (!other.dataset.kept) other.open = false;
    });
    node.open = true;
    timeline.appendChild(node);
  }

  AA.lanes = {
    el: el, seconds: seconds, laneTag: laneTag, towerRow: towerRow, tab: tab, lane: lane,
    setStatus: setStatus, addStep: addStep, tokenTotal: tokenTotal, promptToggle: promptToggle
  };
})();
