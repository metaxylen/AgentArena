/* AgentArena — battle history (history.html, T-417)
   Pages through GET /api/battles/history with the result and category filters. Every row opens
   the battle at /battle/<id>. Names come from the API, which keeps blind battles anonymous until
   this visitor voted on them. The filters and the page live in the address (?status=&category=&page=). */
(function () {
  "use strict";

  var api = window.AgentArena;
  var LIMIT = 20;
  var dec1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  var state = { status: "finished", category: "", page: 1, total: 0, run: 0 };

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /* "21-40 of 57" and the page count; page is 1-based */
  function pageSummary(page, limit, total) {
    var pages = Math.max(1, Math.ceil(total / limit));
    if (!total) return { first: 0, last: 0, pages: pages };
    var first = (page - 1) * limit + 1;
    return { first: first, last: Math.min(total, page * limit), pages: pages };
  }

  /* an agent the visitor may know is its colour dot and name; a hidden one is its lane letter */
  function who(p, label) {
    var span = el("span", "hs-who");
    var mark;
    if (p && p.display_name) {
      mark = el("span", "aa-dot");
      mark.style.setProperty("--chip", p.color);
    } else {
      mark = el("span", "lane-tag lane-" + label.toLowerCase(), label);
    }
    mark.setAttribute("aria-hidden", "true");
    span.appendChild(mark);
    span.appendChild(el("span", "hs-name", (p && p.display_name) || "Agent " + label));
    return span;
  }

  function byLabel(b, label) {
    return b.participants.filter(function (p) { return p.label === label; })[0];
  }

  function winnerCell(b) {
    var cell = el("span", "hs-winner");
    if (b.status !== "finished") {
      cell.classList.add("is-live");
      cell.appendChild(el("span", "live-dot"));
      cell.appendChild(document.createTextNode("Not judged yet"));
      return cell;
    }
    var p = b.winner_label ? byLabel(b, b.winner_label) : null;
    if (!b.winner_label) {
      cell.classList.add("is-quiet");
      cell.textContent = "No clear winner";
      return cell;
    }
    cell.appendChild(who(p, b.winner_label));
    if (p && p.final_score != null) {
      var score = el("span", "hs-score aa-data", dec1.format(p.final_score));
      score.title = "Judge's final score out of 100";
      cell.appendChild(score);
    }
    return cell;
  }

  function voteCell(b) {
    var cell = el("span", "hs-vote");
    if (b.mode === "side") {
      cell.classList.add("is-quiet");
      cell.textContent = "No vote";
      cell.title = "Side-by-side battles take no vote";
    } else if (b.my_vote) {
      if (b.my_vote.label) cell.appendChild(who(byLabel(b, b.my_vote.label), b.my_vote.label));
      else cell.textContent = "Tie";
    } else if (b.status === "finished") {
      cell.classList.add("is-open");
      cell.textContent = "Vote to reveal";
    } else {
      cell.classList.add("is-quiet");
      cell.textContent = "\u2013";
    }
    return cell;
  }

  function row(b) {
    var li = el("li");
    var a = el("a", "hs-row");
    a.href = "/battle/" + b.id;

    var task = el("span", "hs-task");
    task.appendChild(el("span", "hs-task-title", b.task.title));
    task.appendChild(el("span", "hs-task-sub", api.categoryLabels[b.task.category] || b.task.category));
    a.appendChild(task);

    a.appendChild(winnerCell(b));
    a.appendChild(voteCell(b));

    var when = el("span", "hs-when", api.timeAgo(b.created_at));
    var d = new Date(b.created_at);
    if (!isNaN(d)) when.title = d.toLocaleString("en-GB");
    a.appendChild(when);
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
    $("historyPager").hidden = s.pages <= 1;
    $("pageInfo").textContent = state.total ? "Page " + state.page + " of " + s.pages : "";
    $("prevPage").disabled = state.page <= 1;
    $("nextPage").disabled = state.page >= s.pages;
    $("historyMeta").textContent = !state.total ? ""
      : s.pages > 1 ? s.first + "\u2013" + s.last + " of " + state.total + " battles"
      : state.total + " battle" + (state.total === 1 ? "" : "s");
  }

  function load() {
    var list = $("historyList");
    api.showLoading(list, "Loading battles\u2026");
    var q = "status=" + state.status + "&limit=" + LIMIT + "&offset=" + (state.page - 1) * LIMIT;
    if (state.category) q += "&category=" + encodeURIComponent(state.category);
    syncUrl();
    var run = ++state.run; /* an answer that arrives after a newer request is dropped */
    return api.fetchJson("/api/battles/history?" + q).then(function (body) {
      if (run !== state.run) return;
      state.total = body.total;
      /* a page past the end (an old link, or the last battle left this filter): go to the last page */
      if (!body.battles.length && body.total && state.page > 1) {
        state.page = pageSummary(1, LIMIT, body.total).pages;
        return load();
      }
      list.textContent = "";
      if (!body.battles.length) {
        var none = "No battles match these filters yet.";
        if (state.status === "pending") {
          none = state.category ? "No pending battles match these filters." : "Every battle has been judged.";
        }
        api.showEmpty(list, none,
          { href: "/arena", label: "Start a battle" });
      } else {
        body.battles.forEach(function (b) { list.appendChild(row(b)); });
      }
      renderPager();
    }).catch(function (err) {
      if (run !== state.run) return;
      api.showError(list, "The history could not be loaded. " + err.message, load);
    });
  }

  /* the result chips (chips.js, the same row on every page) */
  function bindSeg(id, attr, apply) {
    api.chips.bind($(id), attr, function (value) {
      apply(value);
      state.page = 1;
      load();
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var params = new URLSearchParams(window.location.search);
    if (["finished", "pending", "all"].indexOf(params.get("status")) >= 0) state.status = params.get("status");
    if (api.categoryLabels[params.get("category")]) state.category = params.get("category");
    var page = parseInt(params.get("page"), 10);
    if (page > 1) state.page = page;
    api.chips.press($("statusTabs"), "data-status", state.status);
    $("categorySelect").value = state.category || "all";

    bindSeg("statusTabs", "data-status", function (v) { state.status = v; });
    $("categorySelect").addEventListener("change", function () {
      var v = $("categorySelect").value;
      state.category = v === "all" ? "" : v;
      state.page = 1;
      load();
    });
    $("prevPage").addEventListener("click", function () {
      if (state.page > 1) { state.page -= 1; load().then(function () { $("historyList").scrollIntoView({ block: "nearest" }); }); }
    });
    $("nextPage").addEventListener("click", function () {
      state.page += 1;
      load().then(function () { $("historyList").scrollIntoView({ block: "nearest" }); });
    });
    load();
  });

  /* Back from a battle can restore this page from the back/forward cache, still asking for a
     vote that was just cast: ask the API again. The filters and the page stay in `state`. */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) load();
  });
})();
