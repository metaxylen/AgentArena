/* AgentArena — task catalog grouped by category (tasks.html)

   One panel per category, one dense row per task: id, title with the start of the prompt,
   difficulty, how the answer is checked, and a link that opens the arena with the task picked.
   The category chips (chips.js, the same row as on the arena, history and leaderboard) show one
   category or all of them; the choice lives in the address as ?category=. */
(function () {
  "use strict";

  var wrap = document.getElementById("tasksCatalogWrap");
  if (!wrap) return;

  var categories = ["Math", "Code", "File QA", "Reasoning", "Arena Hard"];

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function slug(cat) {
    return "cat-" + cat.toLowerCase().replace(/\s+/g, "-");
  }

  function taskRow(task) {
    var li = el("li", "cat-row");

    li.appendChild(el("span", "cat-id font-mono tabular-nums", "T" + String(task.id).padStart(2, "0")));

    var main = el("div", "cat-main");
    main.appendChild(el("h3", "cat-title wrap-anywhere", task.title));
    main.appendChild(el("p", "cat-prompt wrap-anywhere", task.prompt));
    if (task.source && task.source.url) {
      var src = el("p", "task-source cat-source");
      var srcLink = el("a", null, task.source.label);
      srcLink.href = task.source.url;
      srcLink.target = "_blank";
      srcLink.rel = "noopener noreferrer";
      src.appendChild(srcLink);
      main.appendChild(src);
    } else if (task.source) {
      main.appendChild(el("p", "task-source cat-source", task.source.label)); /* a visitor's task (S-03) */
    }
    li.appendChild(main);

    li.appendChild(el("span", "aa-badge " + window.AgentArena.getDifficultyBadgeClass(task.difficulty), task.difficulty));
    li.appendChild(el("span", "cat-check font-mono", task.checkType));

    var link = el("a", "btn btn-outline-secondary btn-sm cat-go", "Battle");
    link.href = "/arena?task=" + encodeURIComponent(task.id);
    link.setAttribute("aria-label", "Battle this task: " + task.title);
    li.appendChild(link);
    return li;
  }

  var KEYS = { Math: "math", Code: "code", "File QA": "file_qa", Reasoning: "reasoning", "Arena Hard": "arena_hard" };
  var filter = "all";
  var allTasks = null;

  function render(tasks) {
    wrap.textContent = "";
    var shown = 0;
    categories.forEach(function (cat) {
      if (filter !== "all" && KEYS[cat] !== filter) return;
      var items = tasks.filter(function (t) { return t.category === cat; });
      if (!items.length) return;

      var headingId = slug(cat);
      var section = el("section", "aa-panel cat-panel");
      section.setAttribute("aria-labelledby", headingId);

      var head = el("div", "aa-panel-head");
      var h2 = el("h2", "cat-heading");
      h2.id = headingId;
      h2.appendChild(el("span", "aa-badge " + window.AgentArena.getCategoryBadgeClass(cat), cat));
      head.appendChild(h2);
      head.appendChild(el("span", "aa-label", items.length + (items.length === 1 ? " task" : " tasks")));
      section.appendChild(head);

      var list = el("ol", "cat-list");
      items.forEach(function (task) { list.appendChild(taskRow(task)); });
      section.appendChild(list);
      wrap.appendChild(section);
      shown += items.length;
    });
    var label = filter === "all" ? "all categories" : window.AgentArena.categoryLabels[filter];
    if (!shown) {
      window.AgentArena.showEmpty(wrap, "No " + label + " tasks yet. Submit one, or pick another category.");
    }
    var meta = document.getElementById("taskFilterMeta");
    if (meta) meta.textContent = shown + (shown === 1 ? " task" : " tasks") + " in " + label;
  }

  /* ?category= keeps the filter in the address, as on the history and leaderboard pages */
  function syncUrl() {
    var q = new URLSearchParams(window.location.search);
    if (filter === "all") q.delete("category"); else q.set("category", filter);
    var s = q.toString();
    history.replaceState(null, "", window.location.pathname + (s ? "?" + s : ""));
  }

  var group = document.getElementById("taskFilterGroup");
  var start = new URLSearchParams(window.location.search).get("category");
  if (start && window.AgentArena.chips.press(group, "data-category", start)) filter = start;
  window.AgentArena.chips.bind(group, "data-category", function (value) {
    filter = value;
    syncUrl();
    if (allTasks) render(allTasks);
  });

  var api = window.AgentArena;

  function load() {
    api.showLoading(wrap, "Loading the tasks…");
    api.loadTasks().then(function (tasks) {
      wrap.textContent = "";
      if (!tasks.length) {
        api.showEmpty(wrap, "There are no tasks yet. Add one to data/tasks.json and restart the server.");
        return;
      }
      allTasks = tasks;
      render(tasks);
    }).catch(function () {
      api.showError(wrap, "The task list could not be loaded.", load);
    });
  }

  load();
})();
