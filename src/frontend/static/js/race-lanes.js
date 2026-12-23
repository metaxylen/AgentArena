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
    /* a real name is shown; "Agent A" would only repeat the letter beside it */
    if (name !== "Agent " + label) title.title = name;
    title.id = "laneName-" + label;
    wrap.appendChild(title);
    var status = el("span", "status-pill aa-badge-neutral", "Waiting");
    status.id = "laneStatus-" + label;
    identity.appendChild(wrap);
    identity.appendChild(status);
    header.appendChild(identity);

    var line = el("div", "lane-subline");
    var activity = el("p", "lane-activity");
    activity.id = "laneActivity-" + label;
    paintActivity(activity, "wait", "On the grid");
    line.appendChild(activity);
    var meta = el("p", "lane-tokens");
    var tokens = el("span", "font-mono tabular-nums", "0");
    tokens.id = "laneTokens-" + label;
    meta.appendChild(tokens);
    meta.appendChild(document.createTextNode(" tokens"));
    line.appendChild(meta);
    header.appendChild(line);

    var timeline = el("div", "lane-timeline");
    timeline.id = "laneTimeline-" + label;
    timeline.tabIndex = 0;
    timeline.setAttribute("role", "region");
    timeline.setAttribute("aria-label", "Steps of Agent " + label);
    var wait = el("div", "lane-wait", "Waiting for the first step\u2026");
    wait.id = "laneWait-" + label;
    timeline.appendChild(wait);

    /* earlier steps fold into a count; a click lists them above the newest one */
    var earlier = el("button", "lane-earlier");
    earlier.type = "button";
    earlier.id = "laneEarlier-" + label;
    earlier.hidden = true;
    earlier.setAttribute("aria-expanded", "false");
    earlier.addEventListener("click", function () {
      var open = timeline.classList.toggle("show-trail");
      earlier.setAttribute("aria-expanded", open ? "true" : "false");
      countEarlier(label, timeline, earlier);
      timeline.scrollTop = timeline.scrollHeight;
    });

    box.appendChild(header);
    box.appendChild(timeline);
    box.appendChild(earlier);
    return box;
  }

  function countEarlier(label, timeline, button) {
    var n = timeline.querySelectorAll(".step-card").length - 3;
    button.hidden = n < 1;
    var words = n + (n === 1 ? " earlier step" : " earlier steps");
    button.textContent = timeline.classList.contains("show-trail") ? "Hide earlier steps" : words;
    button.setAttribute("aria-label", button.textContent + " of Agent " + label);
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

  /* ---------- the panels: what an agent is doing now, and the trail of what it did ----------
     Agent text is untrusted: everything below is built from text nodes. */
  var motion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  var KINDS = {
    wait: "bi-hourglass-split", think: "bi-cpu", python: "bi-code-slash", calc: "bi-calculator",
    file: "bi-file-earmark-text", tool: "bi-wrench", done: "bi-check-lg", error: "bi-x-octagon",
    limit: "bi-flag"
  };

  var SCREENS = {
    python: "tool-screen tool-python", calc: "tool-screen tool-calc", file: "tool-screen tool-file",
    tool: "tool-screen tool-tool"
  };

  function icon(kind) {
    var node = el("i", "bi " + KINDS[kind]);
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  function paintActivity(node, kind, text) {
    node.textContent = "";
    node.appendChild(icon(kind));
    node.appendChild(el("span", null, text));
  }

  function toolKind(tool) {
    if (tool === "python_exec") return "python";
    if (tool === "calculator") return "calc";
    if (tool === "file_read" || tool === "file_reader") return "file";
    return "tool";
  }

  /* the demo sends the argument itself, the real engine an object around it */
  function argumentText(args) {
    if (args == null) return "";
    if (typeof args === "string") return args;
    var key = ["code", "expression", "path"].filter(function (k) { return typeof args[k] === "string"; })[0];
    return key ? args[key] : JSON.stringify(args, null, 2);
  }

  function firstLine(text) {
    var line = String(text == null ? "" : text).trim().split("\n")[0];
    return line.length > 90 ? line.slice(0, 90) + "\u2026" : line;
  }

  /* a region the keyboard can focus and scroll */
  function region(node, ariaLabel) {
    node.tabIndex = 0;
    node.setAttribute("role", "region");
    node.setAttribute("aria-label", ariaLabel);
    return node;
  }

  function codeBlock(text, ariaLabel) {
    return region(el("pre", "step-pre font-mono", text), ariaLabel);
  }

  var PY = /(#[^\n]*)|("""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'|[fFrRbB]{0,2}"(?:\\.|[^"\\\n])*"|[fFrRbB]{0,2}'(?:\\.|[^'\\\n])*')|\b(False|None|True|and|as|assert|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|not|or|pass|raise|return|try|while|with|yield)\b|\b(abs|all|any|dict|enumerate|float|int|len|list|max|min|print|range|round|set|sorted|str|sum|tuple|zip)\b|\b(\d[\d_]*(?:\.\d+)?)\b|([A-Za-z_]\w*(?=\())/g;
  var PY_CLASS = ["tk-com", "tk-str", "tk-kw", "tk-bi", "tk-num", "tk-fn"];

  /* Python source as numbered lines of coloured spans; `parts` collects the text nodes so the
     code can be typed out */
  function pythonBlock(source, ariaLabel, parts) {
    var pre = region(el("pre", "step-pre step-code font-mono"), ariaLabel);
    var line;
    function newLine() {
      line = el("span", "code-line");
      pre.appendChild(line);
    }
    function push(text, cls) {
      text.split("\n").forEach(function (piece, i) {
        if (i) { add("\n", null); newLine(); }
        if (piece) add(piece, cls);
      });
    }
    function add(text, cls) {
      var node = document.createTextNode(text);
      if (cls) {
        var span = el("span", cls);
        span.appendChild(node);
        line.appendChild(span);
      } else {
        line.appendChild(node);
      }
      parts.push({ node: node, text: text });
    }
    newLine();
    var at = 0;
    var match;
    PY.lastIndex = 0;
    while ((match = PY.exec(source)) !== null) {
      push(source.slice(at, match.index), null);
      var group = 1;
      while (match[group] === undefined) group += 1;
      push(match[0], PY_CLASS[group - 1]);
      at = match.index + match[0].length;
    }
    push(source.slice(at), null);
    return pre;
  }

  /* Types `parts` out. Returns a function that completes it at once: the next event of the lane
     calls it, so typing never holds the stream back. */
  function type(parts, scroller) {
    var total = parts.reduce(function (n, p) { return n + p.text.length; }, 0);
    var length = Math.max(260, Math.min(1100, total * 8));
    var began = null;
    var done = false;
    var caret = el("span", "type-caret");
    caret.setAttribute("aria-hidden", "true");
    parts.forEach(function (p) { p.node.data = ""; });
    function write(count) {
      var current = null;
      parts.forEach(function (p) {
        var take = Math.max(0, Math.min(p.text.length, count));
        if (p.node.data.length !== take) p.node.data = p.text.slice(0, take);
        if (take) current = p.node;
        count -= p.text.length;
      });
      if (current && caret.previousSibling !== current) current.parentNode.insertBefore(caret, current.nextSibling);
    }
    function finish() {
      if (done) return;
      done = true;
      write(total);
      caret.remove();
    }
    function frame(now) {
      if (done) return;
      if (began === null) began = now;
      var part = (now - began) / length;
      if (part >= 1) finish();
      else {
        write(Math.ceil(total * part));
        window.requestAnimationFrame(frame);
      }
      if (scroller) scroller();
    }
    window.requestAnimationFrame(frame);
    window.setTimeout(finish, length + 250);
    return finish;
  }

  /* the digits of a result spin and settle from left to right */
  function resolve(node, text) {
    var began = null;
    function frame(now) {
      if (began === null) began = now;
      var part = Math.min(1, (now - began) / 520);
      var settled = Math.floor(text.length * part);
      node.textContent = text.slice(0, settled) + text.slice(settled).replace(/\d/g, function () {
        return String(Math.floor(Math.random() * 10));
      });
      if (part < 1) window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);
    window.setTimeout(function () { node.textContent = text; }, 800);
  }

  /* a file's rows, scanned past one after another; comma-separated files fall into columns */
  function fileRows(text, ariaLabel) {
    var box = region(el("div", "step-pre step-output file-rows font-mono"), ariaLabel);
    var rows = text.replace(/\n+$/, "").split("\n");
    var columns = rows.length > 1 && rows[0].split(",").length > 1 &&
      rows[1].split(",").length === rows[0].split(",").length ? rows[0].split(",").length : 0;
    rows.forEach(function (row, i) {
      var line = el("div", "file-row");
      line.style.setProperty("--i", String(Math.min(i, 24)));
      line.appendChild(el("span", "file-no", String(i + 1)));
      if (columns && row.split(",").length === columns) {
        if (i === 0) line.classList.add("is-head");
        row.split(",").forEach(function (cell) { line.appendChild(el("span", "file-cell", cell)); });
      } else {
        line.appendChild(el("span", "file-cell", row));
      }
      box.appendChild(line);
    });
    return box;
  }

  /* one step of the trail: an icon, what it was, a glimpse of it, and the body when open */
  function card(kind, cls, title, aside) {
    var node = el("details", "step-card " + cls);
    node.dataset.kind = kind;
    var head = el("summary", "step-card-head");
    var mark = el("span", "step-icon");
    mark.appendChild(icon(kind));
    head.appendChild(mark);
    head.appendChild(el("span", "step-card-title", title));
    head.appendChild(el("span", "step-card-peek font-mono"));
    if (aside) head.appendChild(el("span", "step-card-aside font-mono tabular-nums", aside));
    /* a card the reader opened or closed by hand stays as they left it */
    head.addEventListener("click", function () { node.dataset.kept = "1"; });
    node.appendChild(head);
    return node;
  }

  function peek(node, text) {
    node.querySelector(".step-card-peek").textContent = firstLine(text);
  }

  /* the card for an event, with the text nodes to type and the words for the lane header */
  function stepCard(ev, maxSteps) {
    var node, parts = [], now;
    if (ev.type === "model_call") {
      node = card("think", "step-card-thinking", "Thought",
        nf.format((ev.input_tokens || 0) + (ev.output_tokens || 0)) + " tokens so far");
      var thought = el("p", "step-text step-thought" + (ev.text ? "" : " text-muted-custom"));
      var words = document.createTextNode(ev.text || "No text, the model went straight to a tool call.");
      thought.appendChild(words);
      parts.push({ node: words, text: words.data });
      node.appendChild(thought);
      peek(node, ev.text);
      now = "Thinking";
    } else if (ev.type === "tool_call") {
      var kind = toolKind(ev.tool);
      var args = argumentText(ev.arguments);
      node = card(kind, "step-card-tool is-pending",
        { python: "Python", calc: "Calculator", file: "Read file" }[kind] || ev.tool);
      node.dataset.tool = ev.tool;
      var screen = el("div", SCREENS[kind]);
      if (kind === "python") {
        screen.appendChild(el("p", "tool-bar font-mono", "python"));
        screen.appendChild(pythonBlock(args, "Arguments for " + ev.tool, parts));
        now = "Running Python";
      } else if (kind === "calc") {
        var sum = region(el("p", "calc-expression font-mono"), "Arguments for " + ev.tool);
        var expression = document.createTextNode(args);
        sum.appendChild(expression);
        parts.push({ node: expression, text: args });
        screen.appendChild(sum);
        now = "Calculating";
      } else if (kind === "file") {
        var path = el("p", "tool-bar file-path font-mono");
        path.appendChild(icon("file"));
        path.appendChild(document.createTextNode(args));
        screen.appendChild(path);
        now = "Reading a file";
      } else {
        screen.appendChild(codeBlock(args, "Arguments for " + ev.tool));
        now = "Using " + ev.tool;
      }
      var waiting = el("div", "tool-wait");
      waiting.setAttribute("aria-hidden", "true");
      screen.appendChild(waiting);
      node.appendChild(screen);
      peek(node, args);
    } else if (ev.type === "agent_finished" && ev.status === "limit") {
      /* T-410: the agent used every step without a final answer (docs/contracts.md) */
      node = card("limit", "step-card-limit", "Step limit", seconds(ev.duration_ms || 0));
      node.appendChild(el("p", "step-final-answer is-empty", "No final answer"));
      node.appendChild(el("p", "step-text", "Stopped after " + (ev.steps || maxSteps) + " of " + maxSteps + " steps."));
      now = "Gave up";
    } else if (ev.type === "agent_finished") {
      node = card("done", "step-card-final", "Final answer", seconds(ev.duration_ms || 0));
      var answer = ev.final_answer || "(empty answer)";
      node.appendChild(el("div", "step-final-answer font-mono" + (ev.final_answer ? "" : " is-empty") +
        (answer.length <= 18 ? " is-huge" : answer.length > 80 ? " is-long" : ""), answer));
      peek(node, answer);
      now = "Answered";
    } else if (ev.type === "agent_error") {
      node = card("error", "step-card-error", "Agent stopped", seconds(ev.duration_ms || 0));
      node.appendChild(el("p", "step-text", ev.error || ev.text || "Agent execution failed."));
      peek(node, ev.error);
      now = "Failed";
    } else {
      return null;
    }
    return { node: node, parts: parts, now: now };
  }

  /* a tool's answer lands under its call */
  function addResult(card, ev, animate) {
    var failed = ev.ok === false;
    var kind = card.dataset.kind;
    card.classList.remove("is-pending");
    if (failed) {
      card.classList.add("is-error");
      card.querySelector(".step-card-title").textContent += " failed";
    }
    var out = ev.output == null || ev.output === "" ? "(no output)" : String(ev.output);
    var name = "Output of " + ev.tool;
    var screen = card.querySelector(".tool-screen") || card;
    if (kind === "calc" && !failed && out.length <= 24) {
      var result = region(el("p", "calc-result step-output font-mono tabular-nums"), name);
      result.appendChild(el("span", "calc-equals", "="));
      var value = el("span", null, out);
      result.appendChild(value);
      screen.appendChild(result);
      if (animate) resolve(value, out);
    } else if (kind === "file" && !failed) {
      screen.appendChild(fileRows(out, name));
    } else {
      screen.appendChild(el("p", "tool-bar tool-out font-mono", failed ? "error" : "output"));
      var pre = region(el("pre", "step-pre step-output font-mono"), name);
      out.split("\n").forEach(function (text, i) {
        var line = el("span", "out-line", text + "\n");
        line.style.setProperty("--i", String(Math.min(i, 12)));
        pre.appendChild(line);
      });
      screen.appendChild(pre);
    }
    var before = card.querySelector(".step-card-peek").textContent;
    peek(card, kind === "calc" ? before + " = " + out : kind === "python" ? out.trim().split("\n").pop() : out);
  }

  /* the eye goes to the lane that moved last; once every lane has ended, none is dimmed */
  function spotlight(box, live) {
    var grid = box.parentNode;
    if (!grid) return;
    var lanes = Array.prototype.slice.call(grid.querySelectorAll(".battle-lane"));
    var running = lanes.some(function (l) { return !/^(done|error|limit)$/.test(l.dataset.state || ""); });
    lanes.forEach(function (l) { l.classList.toggle("is-hot", live && l === box); });
    grid.classList.toggle("has-hot", live && running);
  }

  /* Adds the event to the lane: a new card (the earlier ones close to one line), or a tool's
     output under the call it answers. `follow` means it is happening now: it is typed out,
     animated and kept in view. */
  function addStep(label, ev, maxSteps, follow) {
    var timeline = document.getElementById("laneTimeline-" + label);
    if (!timeline) return;
    var box = document.getElementById("lane-" + label);
    var animate = !!follow && !(motion && motion.matches) && !document.hidden;
    var nearBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 80;
    if (timeline.finishTyping) {
      timeline.finishTyping();
      timeline.finishTyping = null;
    }
    function keepUp() {
      if (follow && nearBottom) timeline.scrollTop = timeline.scrollHeight;
      /* code is shown a few lines at a time: stay on the line being written */
      var now = timeline.querySelector(".is-now");
      if (!now) return;
      var code = now.querySelector(".step-code");
      var caret = now.querySelector(".type-caret");
      if (code) {
        if (caret) code.scrollTop += caret.getBoundingClientRect().bottom - code.getBoundingClientRect().bottom + 8;
        else code.scrollTop = code.scrollHeight;
      }
      if (caret) now.scrollTop += Math.max(0, caret.getBoundingClientRect().bottom - now.getBoundingClientRect().bottom + 4);
    }
    var last = timeline.lastElementChild;
    if (ev.type === "tool_result") {
      if (!last || last.dataset.tool !== ev.tool) {
        last = card(toolKind(ev.tool), "step-card-tool", "Result, " + ev.tool);
        append(timeline, last);
      }
      if (animate) last.classList.add("is-live");
      addResult(last, ev, animate);
      if (box) spotlight(box, !!follow);
    } else {
      var made = stepCard(ev, maxSteps);
      if (!made) return;
      if (last) last.classList.remove("is-pending");
      if (animate) made.node.classList.add("is-live");
      append(timeline, made.node);
      if (box) {
        box.dataset.state = made.node.dataset.kind;
        paintActivity(document.getElementById("laneActivity-" + label), made.node.dataset.kind, made.now);
        box.classList.toggle("just-ended", animate && (ev.type === "agent_finished" || ev.type === "agent_error"));
        spotlight(box, !!follow);
      }
      if (animate && made.parts.length) timeline.finishTyping = type(made.parts, keepUp);
    }
    var button = document.getElementById("laneEarlier-" + label);
    if (button) countEarlier(label, timeline, button);
    keepUp();
  }

  function append(timeline, node) {
    var wait = timeline.querySelector(".lane-wait");
    if (wait) wait.remove();
    Array.prototype.forEach.call(timeline.children, function (other) {
      other.classList.remove("is-now", "is-live");
      if (!other.dataset.kept) other.open = false;
    });
    node.open = true;
    node.classList.add("is-now");
    timeline.appendChild(node);
    /* the two steps before the newest stay in sight below it */
    var cards = timeline.querySelectorAll(".step-card");
    Array.prototype.forEach.call(cards, function (c, i) {
      c.classList.toggle("is-prev1", i === cards.length - 2);
      c.classList.toggle("is-prev2", i === cards.length - 3);
    });
  }

  /* the results screen: every step open and in order; only long code or output is shortened */
  function showWork(grid) {
    Array.prototype.forEach.call(grid.querySelectorAll(".lane-timeline"), function (timeline) {
      if (timeline.finishTyping) {
        timeline.finishTyping();
        timeline.finishTyping = null;
      }
      timeline.classList.add("show-trail");
      timeline.scrollTop = 0;
      Array.prototype.forEach.call(timeline.querySelectorAll(".step-card"), function (c) {
        c.open = true;
        c.classList.remove("is-live");
      });
      Array.prototype.forEach.call(timeline.querySelectorAll(".step-pre"), shorten);
    });
  }

  function shorten(pre) {
    var long = pre.textContent.length > 320 || pre.textContent.split("\n").length > 8 ||
      pre.querySelectorAll(".file-row").length > 8;
    if (!long || pre.classList.contains("is-short")) return;
    pre.classList.add("is-short");
    var more = el("button", "lane-more", "Show all");
    more.type = "button";
    more.setAttribute("aria-expanded", "false");
    more.addEventListener("click", function () {
      var all = pre.classList.toggle("is-all");
      more.textContent = all ? "Show less" : "Show all";
      more.setAttribute("aria-expanded", all ? "true" : "false");
    });
    pre.parentNode.insertBefore(more, pre.nextSibling);
  }

  AA.lanes = {
    el: el, seconds: seconds, laneTag: laneTag, towerRow: towerRow, tab: tab, lane: lane,
    setStatus: setStatus, addStep: addStep, showWork: showWork, tokenTotal: tokenTotal, promptToggle: promptToggle
  };
})();
