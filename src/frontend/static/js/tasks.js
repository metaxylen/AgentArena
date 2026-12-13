/* AgentArena — task catalog grouped by category (tasks.html) */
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

  function render(tasks) {
  categories.forEach(function (cat) {
    var items = tasks.filter(function (t) { return t.category === cat; });
    if (!items.length) return;

    var section = el("section");
    var headingId = "cat-" + cat.toLowerCase().replace(/\s+/g, "-");
    section.setAttribute("aria-labelledby", headingId);

    var headingRow = el("div", "d-flex align-items-center gap-2 mb-3");
    var h2 = el("h2", "h5 fw-bold mb-0", cat);
    h2.id = headingId;
    headingRow.appendChild(h2);
    headingRow.appendChild(el("span", "aa-badge " + window.AgentArena.getCategoryBadgeClass(cat), items.length + (items.length === 1 ? " task" : " tasks")));
    section.appendChild(headingRow);

    var grid = el("div", "row g-3");

    items.forEach(function (task) {
      var col = el("div", "col-12 col-md-4");
      var card = el("div", "aa-card-sm h-100 d-flex flex-column justify-content-between gap-3");

      var top = el("div");
      var badges = el("div", "d-flex flex-wrap gap-2 mb-2");
      badges.appendChild(el("span", "aa-badge " + window.AgentArena.getDifficultyBadgeClass(task.difficulty), task.difficulty));
      badges.appendChild(el("span", "aa-badge aa-badge-neutral font-mono", "check: " + task.checkType));

      top.appendChild(badges);
      top.appendChild(el("h3", "h6 fw-bold mb-2 wrap-anywhere", task.title));
      top.appendChild(el("p", "small text-muted-custom mb-0 wrap-anywhere", task.prompt));

      if (task.source) {
        var src = el("p", "task-source mt-2 mb-0");
        var srcLink = el("a", null, task.source.label);
        srcLink.href = task.source.url;
        srcLink.target = "_blank";
        srcLink.rel = "noopener noreferrer";
        src.appendChild(srcLink);
        top.appendChild(src);
      }

      var link = el("a", "btn btn-outline-secondary btn-sm w-100", "Battle this task");
      link.href = "/arena?task=" + encodeURIComponent(task.id);

      card.appendChild(top);
      card.appendChild(link);
      col.appendChild(card);
      grid.appendChild(col);
    });

    section.appendChild(grid);
    wrap.appendChild(section);
  });
  }

  var api = window.AgentArena;

  function load() {
    api.showLoading(wrap, "Loading the tasks…");
    api.loadTasks().then(function (tasks) {
      wrap.textContent = "";
      if (!tasks.length) {
        api.showEmpty(wrap, "There are no tasks yet. Add one to data/tasks.json and restart the server.");
        return;
      }
      render(tasks);
    }).catch(function () {
      api.showError(wrap, "The task list could not be loaded.", load);
    });
  }

  load();
})();
