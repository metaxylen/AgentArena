/* AgentArena — battle history (history.html, T-417)
   Pages through GET /api/battles/history with the result and category filters. Every row opens
   the replay at /battle/<id>. Names come from the API, which keeps blind battles anonymous until
   this visitor voted on them. The filters and the page live in the address (?status=&category=&page=). */
(function () {
  "use strict";

  var api = window.AgentArena;
  var LIMIT = 20;
  var dec1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  var state = { status: "finished", category: "", page: 1, total: 0 };

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function icon(cls) {
    var i = document.createElement("i");
    i.className = cls;
    i.setAttribute("aria-hidden", "true");
    return i;
  }

  /* "21-40 of 57" and the page count; page is 1-based */
  function pageSummary(page, limit, total) {
    var pages = Math.max(1, Math.ceil(total / limit));
    if (!total) return { first: 0, last: 0, pages: pages };
    var first = (page - 1) * limit + 1;
    return { first: first, last: Math.min(total, page * limit), pages: pages };
  }

  function laneTag(label) {
    var t = el("span", "lane-tag lane-" + label.toLowerCase(), label);
    t.setAttribute("aria-hidden", "true");
    return t;
  }

  function nameOf(p) { return p.display_name || "Agent " + p.label; }

  function lanesCell(b) {
    var cell = el("span", "hs-lanes");
    var hidden = b.participants.every(function (p) { return !p.display_name; });
    b.participants.forEach(function (p) {
      var item = el("span", "hs-lane" + (b.winner_label === p.label ? " is-pick" : ""));
      item.appendChild(laneTag(p.label));
      if (!hidden) item.appendChild(el("span", "hs-lane-name", p.display_name));
      if (p.final_score != null) item.appendChild(el("span", "hs-lane-score font-mono tabular-nums", dec1.format(p.final_score)));
      cell.appendChild(item);
    });
    if (hidden) cell.title = "Names hidden until you vote on this battle";
    return cell;
  }

  function pickCell(b) {
    var cell = el("span", "hs-pick");
    if (b.status !== "finished") {
      cell.classList.add("is-live");
      cell.appendChild(el("span", "live-dot"));
      cell.appendChild(document.createTextNode("Not judged yet"));
      return cell;
    }
    if (!b.winner_label) {
      cell.textContent = "No clear winner";
      cell.classList.add("is-none");
      return cell;
    }
    var p = b.participants.filter(function (x) { return x.label === b.winner_label; })[0];
    cell.appendChild(laneTag(b.winner_label));
    cell.appendChild(el("span", "hs-pick-name", p ? nameOf(p) : "Agent " + b.winner_label));
    return cell;
  }

  function voteCell(b) {
    var cell = el("span", "hs-vote");
    if (b.mode === "side") {
      cell.classList.add("is-na");
      cell.textContent = "No vote";
      cell.title = "Side-by-side battles take no vote";
      return cell;
    }
    if (!b.my_vote) {
      cell.classList.add("is-open");
      if (b.status === "finished") {
        cell.appendChild(icon("bi bi-eye-slash"));
        cell.appendChild(document.createTextNode("Vote to reveal"));
      } else {
        cell.textContent = "\u2013";
      }
      return cell;
    }
    if (!b.my_vote.label) {
      cell.appendChild(el("span", "lane-tag lane-tie", "="));
      cell.appendChild(document.createTextNode("Tie"));
    } else {
      cell.appendChild(laneTag(b.my_vote.label));
      var p = b.participants.filter(function (x) { return x.label === b.my_vote.label; })[0];
      cell.appendChild(el("span", "hs-vote-name", p ? nameOf(p) : "Agent " + b.my_vote.label));
    }
    var agrees = (b.my_vote.label || null) === (b.winner_label || null);
    var mark = el("span", "hs-agree" + (agrees ? " is-yes" : ""), agrees ? "= judge" : "\u2260 judge");
    mark.title = agrees ? "Your vote matched the judge's pick" : "Your vote differs from the judge's pick";
    cell.appendChild(mark);
    return cell;
  }

  function row(b) {
    var li = el("li");
    var a = el("a", "hs-row");
    a.href = "/battle/" + b.id;
    a.setAttribute("aria-label", "Battle " + b.id + ", " + b.task.title + ", open the replay");

    a.appendChild(el("span", "hs-id font-mono tabular-nums", "#" + b.id));

    var task = el("span", "hs-task");
    task.appendChild(el("span", "hs-task-title", b.task.title));
    var sub = el("span", "hs-task-sub");
    var catLabel = api.categoryLabels[b.task.category] || b.task.category;
    sub.appendChild(el("span", "aa-badge " + api.getCategoryBadgeClass(catLabel), catLabel));
    if (b.mode === "side") sub.appendChild(el("span", "aa-badge hs-side", "Side by side"));
    task.appendChild(sub);
    a.appendChild(task);

    a.appendChild(lanesCell(b));
    a.appendChild(pickCell(b));
    a.appendChild(voteCell(b));

    var when = el("span", "hs-when font-mono", api.timeAgo(b.created_at));
    var d = new Date(b.created_at);
    if (!isNaN(d)) when.title = d.toLocaleString("en-GB");
    a.appendChild(when);
    a.appendChild(icon("bi bi-chevron-right hs-go"));
    li.appendChild(a);
    return li;
  }

  function syncUrl() {
    var q = new URLSearchParams();
    if (state.status !== "finished") q.set("status", state.status);
    if (state.category) q.set("category", state.category);
    if (state.page > 1) q.set("page", String(state.page));
    var s = q.toString();
    history.replaceState(null, "", window.location.pathname + (s ? "?" + s : ""));
  }

  function renderPager() {
    var s = pageSummary(state.page, LIMIT, state.total);
    $("pageInfo").textContent = state.total ? "Page " + state.page + " of " + s.pages : "";
    $("prevPage").disabled = state.page <= 1;
    $("nextPage").disabled = state.page >= s.pages;
    $("historyMeta").textContent = state.total
      ? s.first + "\u2013" + s.last + " of " + state.total + " battle" + (state.total === 1 ? "" : "s")
      : "";
  }

  function load() {
    var list = $("historyList");
    api.showLoading(list, "Loading battles\u2026");
    var q = "status=" + state.status + "&limit=" + LIMIT + "&offset=" + (state.page - 1) * LIMIT;
    if (state.category) q += "&category=" + encodeURIComponent(state.category);
    syncUrl();
    return api.fetchJson("/api/battles/history?" + q).then(function (body) {
      state.total = body.total;
      /* a page past the end (an old link, or the last battle left this filter): go to the last page */
      if (!body.battles.length && body.total && state.page > 1) {
        state.page = pageSummary(1, LIMIT, body.total).pages;
        return load();
      }
      list.textContent = "";
      if (!body.battles.length) {
        api.showEmpty(list, state.status === "pending" ? "Every battle has been judged." : "No battles match these filters yet.",
          { href: "/arena", label: "Start a battle" });
      } else {
        body.battles.forEach(function (b) { list.appendChild(row(b)); });
      }
      renderPager();
    }).catch(function (err) {
      api.showError(list, "The history could not be loaded. " + err.message, load);
    });
  }

  function bindSeg(id, attr, apply) {
    var group = $(id);
    if (!group) return;
    group.addEventListener("click", function (e) {
      var btn = e.target.closest("button[" + attr + "]");
      if (!btn) return;
      group.querySelectorAll("button[" + attr + "]").forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      apply(btn.getAttribute(attr));
      state.page = 1;
      load();
    });
  }

  function pressFromState(id, attr, value) {
    var group = $(id);
    if (!group) return;
    var target = group.querySelector("button[" + attr + '="' + value + '"]');
    if (!target) return;
    group.querySelectorAll("button[" + attr + "]").forEach(function (b) {
      var on = b === target;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var params = new URLSearchParams(window.location.search);
    if (["finished", "pending", "all"].indexOf(params.get("status")) >= 0) state.status = params.get("status");
    if (api.categoryLabels[params.get("category")]) state.category = params.get("category");
    var page = parseInt(params.get("page"), 10);
    if (page > 1) state.page = page;
    pressFromState("statusTabs", "data-status", state.status);
    pressFromState("categoryTabs", "data-category", state.category);

    bindSeg("statusTabs", "data-status", function (v) { state.status = v; });
    bindSeg("categoryTabs", "data-category", function (v) { state.category = v; });
    $("prevPage").addEventListener("click", function () {
      if (state.page > 1) { state.page -= 1; load().then(function () { $("historyList").scrollIntoView({ block: "nearest" }); }); }
    });
    $("nextPage").addEventListener("click", function () {
      state.page += 1;
      load().then(function () { $("historyList").scrollIntoView({ block: "nearest" }); });
    });
    load();
  });
})();
