/* AgentArena — new battle setup (arena.html): tasks and agents come from /api, "Start battle" posts to /api/battles */
(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  var tasks = [];
  var agents = [];

  var MAX_AGENTS = 4;
  var MIN_AGENTS = 2;

  var DEFAULT_SLUGS = ["gemini-flash", "mock-guesser", "qwen-coder"];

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
    blind: "Agents stay anonymous until you vote.",
    side: "Side by side: names are shown, there is no vote and the leaderboard does not change."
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
    taskCount: $("taskCount"),
    taskGrid: $("taskGrid"),
    agentList: $("agentList"),
    agentCounter: $("agentCounter"),
    summaryTask: $("summaryTask"),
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

  /* one row per task, a dense list like a timing sheet; the whole row is the toggle button */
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
          var all = els.filterGroup && els.filterGroup.querySelector('button[data-category="all"]');
          if (all) all.click();
        }
      });
      return;
    }

    filtered.forEach(function (task) {
      var isSelected = task.id === state.selectedTaskId;

      var btn = el("button", "task-row" + (isSelected ? " is-selected" : ""));
      btn.type = "button";
      btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
      btn.dataset.taskId = String(task.id);

      var mark = el("span", "task-mark");
      mark.setAttribute("aria-hidden", "true");
      btn.appendChild(mark);
      btn.appendChild(el("span", "task-id font-mono tabular-nums", String(task.id).padStart(2, "0")));

      var main = el("span", "task-main");
      main.appendChild(el("span", "task-select-title", task.title));
      main.appendChild(el("span", "task-prompt-preview", task.prompt));
      if (task.source) main.appendChild(el("span", "task-source", task.source.label));
      btn.appendChild(main);

      var cat = el("span", "task-cell task-cat");
      cat.appendChild(el("span", "aa-badge " + window.AgentArena.getCategoryBadgeClass(task.category), task.category));
      btn.appendChild(cat);
      var diff = el("span", "task-cell task-diff");
      diff.appendChild(el("span", "aa-badge " + window.AgentArena.getDifficultyBadgeClass(task.difficulty), task.difficulty));
      btn.appendChild(diff);
      btn.appendChild(el("span", "task-check font-mono", task.checkType));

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

    /* the list scrolls inside its card: a sticky strip says how many tasks are still below */
    var more = el("div", "task-more");
    more.setAttribute("aria-hidden", "true");
    els.taskGrid.appendChild(more);
    updateTaskMore();
  }

  function updateTaskMore() {
    var list = els.taskGrid;
    var more = list && list.querySelector(".task-more");
    if (!more) return;
    var rows = list.querySelectorAll(".task-row");
    var edge = list.scrollTop + list.clientHeight;
    var below = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].offsetTop + rows[i].offsetHeight / 2 > edge) below++;
    }
    more.textContent = below + " more below \u00b7 scroll";
    more.hidden = below === 0;
  }

  if (els.taskGrid) {
    els.taskGrid.addEventListener("scroll", updateTaskMore, { passive: true });
    window.addEventListener("resize", updateTaskMore);
  }

  function renderAgents() {
    if (!els.agentList) return;
    els.agentList.textContent = "";

    var maxReached = state.selectedAgentIds.length >= MAX_AGENTS;

    agents.forEach(function (agent) {
      var isSelected = state.selectedAgentIds.indexOf(agent.id) !== -1;
      var locked = agent.enabled && !isSelected && maxReached;
      var isDisabled = !agent.enabled || locked;

      var label = el("label", "agent-option" +
        (isSelected ? " is-selected" : "") +
        (!agent.enabled ? " is-disabled" : "") +
        (locked ? " is-locked" : ""));

      var main = el("div", "agent-main");

      var checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "form-check-input";
      checkbox.checked = isSelected;
      checkbox.disabled = isDisabled;
      checkbox.value = String(agent.id);
      checkbox.name = "agents";

      checkbox.addEventListener("change", function () {
        if (checkbox.checked) {
          if (state.selectedAgentIds.length < MAX_AGENTS && state.selectedAgentIds.indexOf(agent.id) === -1) {
            state.selectedAgentIds.push(agent.id);
          }
        } else {
          state.selectedAgentIds = state.selectedAgentIds.filter(function (id) { return id !== agent.id; });
        }
        renderAgents();
        renderSummary();
        var again = els.agentList.querySelector('input[value="' + agent.id + '"]');
        if (again && !again.disabled) again.focus();
      });

      var text = el("div", "agent-text");
      var nameRow = el("div", "agent-name");
      var slot = state.selectedAgentIds.indexOf(agent.id);
      if (slot !== -1) {
        var tag = el("span", "lane-tag lane-" + LETTERS[slot].toLowerCase(), LETTERS[slot]);
        tag.setAttribute("aria-label", "lane " + LETTERS[slot]);
        nameRow.appendChild(tag);
      }
      nameRow.appendChild(document.createTextNode(agent.name));
      text.appendChild(nameRow);
      text.appendChild(el("div", "agent-model font-mono", agent.model));
      if (!agent.enabled && agent.disabledReason) {
        text.appendChild(el("div", "agent-reason", agent.disabledReason));
      } else if (locked) {
        text.appendChild(el("div", "agent-model", "Grid full: free a lane first"));
      }

      main.appendChild(checkbox);
      main.appendChild(text);

      label.appendChild(main);
      label.appendChild(el("span", "aa-badge aa-badge-neutral", agent.provider));
      els.agentList.appendChild(label);
    });

    if (els.agentCounter) {
      els.agentCounter.textContent = state.selectedAgentIds.length + " of " + MAX_AGENTS + " lanes";
    }
  }

  function renderSummary() {
    var task = tasks.find(function (t) { return t.id === state.selectedTaskId; });
    var taskText = task ? task.title : "No task selected yet";

    if (els.summaryTask) els.summaryTask.textContent = taskText;
    if (els.barTask) els.barTask.textContent = taskText;

    var count = state.selectedAgentIds.length;
    if (els.barAgents) {
      els.barAgents.textContent = count < MIN_AGENTS
        ? "Pick " + (MIN_AGENTS - count) + " more agent" + (MIN_AGENTS - count === 1 ? "" : "s")
        : count + " agents \u00b7 " + (state.mode === "side" ? "side by side" : "blind");
    }
    if (els.modeNote) els.modeNote.textContent = MODE_NOTES[state.mode];

    if (els.summaryAgents) {
      els.summaryAgents.textContent = "";
      LETTERS.forEach(function (letter, idx) {
        var id = state.selectedAgentIds[idx];
        var agent = id != null ? agents.find(function (a) { return a.id === id; }) : null;
        var li = el("li", "slot lane-" + letter.toLowerCase() + (agent ? " is-filled" : ""));
        li.appendChild(el("span", "lane-tag", letter));
        var info = el("span", "slot-info");
        if (agent) {
          info.appendChild(el("span", "slot-name wrap-anywhere", agent.name));
          info.appendChild(el("span", "slot-model font-mono", agent.provider + " · " + agent.model));
          li.appendChild(info);
          var remove = el("button", "slot-remove");
          remove.type = "button";
          remove.setAttribute("aria-label", "Remove " + agent.name + " from lane " + letter);
          var x = document.createElement("i");
          x.className = "bi bi-x-lg";
          x.setAttribute("aria-hidden", "true");
          remove.appendChild(x);
          remove.addEventListener("click", function () {
            state.selectedAgentIds = state.selectedAgentIds.filter(function (sid) { return sid !== id; });
            renderAgents();
            renderSummary();
            var next = els.summaryAgents.querySelector(".slot-remove") || els.agentList.querySelector("input:not(:disabled)");
            if (next) next.focus();
          });
          li.appendChild(remove);
        } else {
          info.appendChild(el("span", "slot-empty", idx < MIN_AGENTS ? "Empty lane, needs an agent" : "Empty lane, optional"));
          li.appendChild(info);
        }
        els.summaryAgents.appendChild(li);
      });
    }

    var ready = Boolean(task) && count >= MIN_AGENTS && count <= MAX_AGENTS;
    [els.startBtn, els.startBtnBar].forEach(function (b) { if (b) b.disabled = !ready; });
  }

  var starting = false;

  function startBattle(btn) {
    /* a double tap must not create two battles, two toasts and two redirects */
    if (btn.disabled || starting) return;
    starting = true;
    [els.startBtn, els.startBtnBar].forEach(function (b) { if (b) b.disabled = true; });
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

  function bindEvents() {
    /* the category chips: chips.js, the same row as on the tasks, history and leaderboard pages */
    window.AgentArena.chips.bind(els.filterGroup, "data-category", function (value) {
      state.category = value;
      var q = new URLSearchParams(window.location.search);
      if (value === "all") q.delete("category"); else q.set("category", value);
      var qs = q.toString();
      history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : ""));
      renderTasks();
    });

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
