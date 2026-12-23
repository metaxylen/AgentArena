/* AgentArena — new battle setup (arena.html): tasks and agents come from /api, "Start battle" posts to /api/battles */
(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  var tasks = [];
  var agents = [];

  var MAX_AGENTS = 4;
  var MIN_AGENTS = 2;

  var DEFAULT_SLUGS = ["gemini-flash", "deepseek-r1", "qwen-coder"];

  var LETTERS = ["A", "B", "C", "D"];

  var state = {
    query: "",
    category: "all",
    selectedTaskId: null,
    selectedAgentIds: [],
    mode: "blind"
  };

  /* T-411: "blind" (default) hides the names until the vote; "side" shows them and takes no vote */
  var MODE_NOTES = {
    blind: "Lanes are shuffled and names stay hidden until you vote.",
    side: "Names show from the start. No vote, so the Elo does not move."
  };

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  var els = {
    filterGroup: $("categoryFilterGroup"),
    search: $("taskSearch"),
    categorySelect: $("categorySelect"),
    taskCount: $("taskCount"),
    taskGrid: $("taskGrid"),
    agentList: $("agentList"),
    agentCounter: $("agentCounter"),
    summaryTask: $("summaryTask"),
    summaryTaskLine: $("summaryTaskLine"),
    summaryAgents: $("summaryAgents"),
    startBtn: $("startBattleBtn"),
    startBtnBar: $("startBattleBtnBar"),
    barTask: $("barTask"),
    barAgents: $("barAgents"),
    modePick: $("modePick"),
    modeNote: $("modeNote")
  };

  function getQueryTaskId() {
    return params.get("task");
  }

  function matches(task) {
    if (state.category !== "all" && task.categoryKey !== state.category) return false;
    if (!state.query) return true;
    return (task.title + " " + task.prompt).toLowerCase().indexOf(state.query) !== -1;
  }

  /* one row per task; the whole row is the toggle button and only the picked one opens up */
  function renderTasks() {
    if (!els.taskGrid) return;
    els.taskGrid.textContent = "";

    var filtered = tasks.filter(matches);
    if (els.taskCount) {
      els.taskCount.textContent = filtered.length === tasks.length
        ? tasks.length + " tasks"
        : filtered.length + " of " + tasks.length + " tasks";
    }

    if (!filtered.length) {
      var empty = el("div", "task-empty");
      els.taskGrid.appendChild(empty);
      window.AgentArena.showEmpty(empty, "No task matches this filter.", {
        label: "Show all tasks",
        onClick: function () {
          state.query = "";
          if (els.search) els.search.value = "";
          if (els.categorySelect) els.categorySelect.value = "all";
          if (window.AgentArena.chips.press(els.filterGroup, "data-category", "all")) pickCategory("all");
        }
      });
      syncTaskLine(); /* the picked task is out of the list now: name it, Start still runs it */
      return;
    }

    filtered.forEach(function (task) {
      var isSelected = task.id === state.selectedTaskId;

      var btn = el("button", "task-row" + (isSelected ? " is-selected" : ""));
      btn.type = "button";
      btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
      btn.dataset.taskId = String(task.id);

      var main = el("span", "task-main");
      main.appendChild(el("span", "task-select-title", task.title));
      main.appendChild(el("span", "task-meta", task.category + ", " + task.difficulty.toLowerCase()));
      if (isSelected) {
        main.appendChild(el("span", "task-prompt-preview", task.prompt));
        var how = "Scored by: " + (task.checkType === "judge only" ? "the judge alone" : task.checkType + " check");
        main.appendChild(el("span", "task-check", how));
        if (task.source) main.appendChild(el("span", "task-source", task.source.label));
      }
      btn.appendChild(main);

      btn.addEventListener("click", function () {
        state.selectedTaskId = task.id;
        renderTasks();
        renderSummary();
        /* renderTasks rebuilt every row; give focus back so keyboard users do not land on <body> */
        var again = els.taskGrid.querySelector('button[data-task-id="' + task.id + '"]');
        if (again) again.focus({ preventScroll: true });
      });

      els.taskGrid.appendChild(btn);
    });
    syncTaskLine();
  }

  /* the grid names the picked task only when its row is out of sight (filtered away, or a phone) */
  function syncTaskLine() {
    if (!els.summaryTaskLine) return;
    var shown = tasks.some(function (t) { return t.id === state.selectedTaskId && matches(t); });
    els.summaryTaskLine.classList.toggle("is-listed", shown);
  }

  function setLanes(ids) {
    state.selectedAgentIds = ids;
    renderAgents();
    renderSummary();
  }

  /* recorded and scripted agents never share a grid: picking one group clears the other */
  function sameGroup(agent) {
    return state.selectedAgentIds.filter(function (id) {
      var other = agents.find(function (a) { return a.id === id; });
      return other && !other.recorded === !agent.recorded;
    });
  }

  /* false when a picked recorded agent has no run of the picked task */
  function hasRuns() {
    return state.selectedAgentIds.every(function (id) {
      var a = agents.find(function (x) { return x.id === id; });
      return !a || !a.recorded || a.recordedTasks.indexOf(state.selectedTaskId) !== -1;
    });
  }

  /* only the agents not yet in a lane are offered; the unavailable ones fold into one line */
  function renderAgents() {
    if (!els.agentList) return;
    els.agentList.textContent = "";

    var full = state.selectedAgentIds.length >= MAX_AGENTS;
    var free = agents.filter(function (a) {
      return a.enabled && state.selectedAgentIds.indexOf(a.id) === -1;
    });

    free.forEach(function (agent) {
      var add = el("button", "agent-add");
      add.type = "button";
      add.disabled = full && sameGroup(agent).length >= MAX_AGENTS;
      add.dataset.agentId = String(agent.id);
      add.title = agent.provider + " \u00b7 " + agent.model;
      add.setAttribute("aria-label", "Add " + agent.name + " to the grid");
      var plus = document.createElement("i");
      plus.className = "bi bi-plus-lg";
      plus.setAttribute("aria-hidden", "true");
      add.appendChild(plus);
      add.appendChild(document.createTextNode(agent.name));
      add.addEventListener("click", function () {
        setLanes(sameGroup(agent).concat(agent.id));
        var next = els.agentList.querySelector(".agent-add:not(:disabled)") || els.startBtn;
        if (next && !next.disabled) next.focus();
      });
      els.agentList.appendChild(add);
    });

    if (agents.some(function (a) { return a.recorded; })) {
      els.agentList.appendChild(el("p", "agent-full", "Claude, GPT-6.3 and Gemini Neon replay recorded runs and race only each other."));
    }
    if (full) els.agentList.appendChild(el("p", "agent-full", "Grid full: free a lane first"));

    var off = agents.filter(function (a) { return !a.enabled; });
    if (off.length) {
      var box = el("details", "agent-off");
      box.appendChild(el("summary", null, off.length + " unavailable"));
      off.forEach(function (agent) {
        box.appendChild(el("p", "agent-reason", agent.name + ": " + (agent.disabledReason || "not available")));
      });
      els.agentList.appendChild(box);
    }
  }

  var laneShown = [];

  function renderSummary() {
    var task = tasks.find(function (t) { return t.id === state.selectedTaskId; });
    var taskText = task ? task.title : "No task selected yet";

    if (els.summaryTask) els.summaryTask.textContent = taskText;
    if (els.barTask) els.barTask.textContent = taskText;
    syncTaskLine();

    var count = state.selectedAgentIds.length;
    if (els.barAgents) {
      els.barAgents.textContent = count < MIN_AGENTS
        ? "Pick " + (MIN_AGENTS - count) + " more agent" + (MIN_AGENTS - count === 1 ? "" : "s")
        : count + " agents \u00b7 " + (state.mode === "side" ? "side by side" : "blind");
    }
    if (els.agentCounter) els.agentCounter.textContent = count + " of " + MAX_AGENTS + " lanes";
    var runs = hasRuns();
    if (els.modeNote) els.modeNote.textContent = runs ? MODE_NOTES[state.mode] : "No recorded run of this task: pick another task or scripted agents.";
    if (!runs && els.barAgents) els.barAgents.textContent = "No recorded run of this task";

    /* the grid lights up while a start is on its way (pages-night.css) */
    var board = document.querySelector(".arena-board");
    if (board) board.classList.toggle("is-starting", Boolean(starting));

    if (els.summaryAgents) {
      els.summaryAgents.textContent = "";
      LETTERS.forEach(function (letter, idx) {
        var id = state.selectedAgentIds[idx];
        var agent = id != null ? agents.find(function (a) { return a.id === id; }) : null;
        var li = el("li", "slot lane-" + letter.toLowerCase() + (agent ? " is-filled" : ""));
        li.appendChild(el("span", "lane-tag", letter));
        var info = el("span", "slot-info");
        if (agent) {
          /* only a lane taken just now slides in, not every redraw */
          if (laneShown.indexOf(id) === -1) li.className += " is-new";
          li.title = agent.model;
          info.appendChild(el("span", "slot-name wrap-anywhere", agent.name));
          info.appendChild(el("span", "slot-provider", agent.provider));
          li.appendChild(info);
          var remove = el("button", "slot-remove");
          remove.type = "button";
          remove.setAttribute("aria-label", "Remove " + agent.name + " from lane " + letter);
          var x = document.createElement("i");
          x.className = "bi bi-x-lg";
          x.setAttribute("aria-hidden", "true");
          remove.appendChild(x);
          remove.addEventListener("click", function () {
            setLanes(state.selectedAgentIds.filter(function (sid) { return sid !== id; }));
            var next = els.summaryAgents.querySelector(".slot-remove") || els.agentList.querySelector(".agent-add");
            if (next) next.focus();
          });
          li.appendChild(remove);
        } else {
          info.appendChild(el("span", "slot-empty", idx < MIN_AGENTS ? "Needs an agent" : "Optional"));
          li.appendChild(info);
        }
        els.summaryAgents.appendChild(li);
      });
      laneShown = state.selectedAgentIds.slice();
    }

    var ready = Boolean(task) && runs && count >= MIN_AGENTS && count <= MAX_AGENTS;
    [els.startBtn, els.startBtnBar].forEach(function (b) { if (b) b.disabled = !ready; });
  }

  var starting = false;

  function startBattle(btn) {
    /* a double tap must not create two battles, two toasts and two redirects */
    if (btn.disabled || starting) return;
    starting = true;
    [els.startBtn, els.startBtnBar].forEach(function (b) { if (b) b.disabled = true; });
    var board = document.querySelector(".arena-board");
    if (board) board.classList.add("is-starting");
    window.AgentArena.fetchJson("/api/battles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task_id: state.selectedTaskId, agent_ids: state.selectedAgentIds, mode: state.mode })
    }).then(function (body) {
      window.AgentArena.showToast("Battle created. Connecting to the live lanes…", "success");
      window.location.href = "/battle/" + body.battle_id;
    }).catch(function (err) {
      starting = false;
      renderSummary();
      window.AgentArena.showToast(err.message, "danger");
    });
  }

  /* Back from /battle/<id> can restore this page from the back/forward cache with
     `starting` still true and both buttons disabled: reset and redraw on restore. */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) {
      starting = false;
      renderSummary();
    }
  });

  function pickCategory(value) {
    state.category = value;
    if (els.categorySelect) els.categorySelect.value = value;
    var q = new URLSearchParams(window.location.search);
    if (value === "all") q.delete("category"); else q.set("category", value);
    var qs = q.toString();
    history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : ""));
    renderTasks();
  }

  function bindEvents() {
    /* the category chips: chips.js, the same row as on the tasks and leaderboard pages; phones get a select */
    window.AgentArena.chips.bind(els.filterGroup, "data-category", pickCategory);
    if (els.categorySelect) {
      els.categorySelect.value = state.category;
      els.categorySelect.addEventListener("change", function () {
        window.AgentArena.chips.press(els.filterGroup, "data-category", els.categorySelect.value);
        pickCategory(els.categorySelect.value);
      });
    }

    /* the phone's bottom bar shows only while the grid's own Start button is off screen */
    var bar = $("arenaBar");
    if (bar && els.startBtn && window.IntersectionObserver) {
      new IntersectionObserver(function (entries) {
        bar.classList.toggle("is-away", entries[entries.length - 1].isIntersecting);
      }).observe(els.startBtn);
    } else if (bar) {
      bar.classList.remove("is-away");
    }

    if (els.search) {
      els.search.addEventListener("input", function () {
        state.query = els.search.value.trim().toLowerCase();
        renderTasks();
      });
    }

    [els.startBtn, els.startBtnBar].forEach(function (b) {
      if (b) b.addEventListener("click", function () { startBattle(b); });
    });

    if (els.modePick) {
      els.modePick.addEventListener("change", function (e) {
        if (e.target.name !== "battleMode") return;
        state.mode = e.target.value === "side" ? "side" : "blind";
        renderSummary();
      });
    }
  }

  function init(loadedTasks, loadedAgents) {
    tasks = loadedTasks;
    agents = loadedAgents;
    state.selectedAgentIds = DEFAULT_SLUGS.map(function (slug) {
      return agents.find(function (a) { return a.slug === slug && a.enabled; });
    }).filter(Boolean).map(function (a) { return a.id; });

    /* ?mode=side preselects side by side, so a link can open the arena in that mode */
    if (params.get("mode") === "side") state.mode = "side";
    var picked = els.modePick && els.modePick.querySelector('input[value="' + state.mode + '"]');
    if (picked) picked.checked = true;

    /* ?category= opens the list filtered, as on the tasks, history and leaderboard pages */
    if (window.AgentArena.chips.press(els.filterGroup, "data-category", params.get("category"))) {
      state.category = params.get("category");
    }

    var preselect = Number(getQueryTaskId());
    if (preselect && tasks.some(function (t) { return t.id === preselect; })) {
      state.selectedTaskId = preselect;
    } else if (tasks.length > 0) {
      state.selectedTaskId = tasks[0].id;
    }

    bindEvents();
    renderTasks();
    revealSelectedTask();
    renderAgents();
    renderSummary();
  }

  /* a task opened from a link (?task=) can sit below the fold of the scrolling list: bring it
     into view inside the list only, without moving the page */
  function revealSelectedTask() {
    var row = els.taskGrid && els.taskGrid.querySelector(".task-row.is-selected");
    if (!row) return;
    var box = row.parentElement;
    while (box && box !== document.body && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
    if (!box || box === document.body) return;
    var top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, top - (box.clientHeight - row.offsetHeight) / 2);
  }

  function load() {
    window.AgentArena.showLoading(els.taskGrid, "Loading tasks and agents…");
    Promise.all([window.AgentArena.loadTasks(), window.AgentArena.loadAgents()]).then(function (data) {
      init(data[0], data[1]);
    }).catch(function () {
      window.AgentArena.showError(els.taskGrid, "Tasks and agents could not be loaded.", load);
    });
  }

  load();
})();
