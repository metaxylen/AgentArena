/* AgentArena — "Arena reference" view of leaderboard.html.
   Shows the public Arena (LMArena) leaderboard snapshot from /api/arena-reference (data/arena/reference.json).
   Data: LMArena (lmarena.ai), CC BY 4.0. Everything is inserted with textContent.
   leaderboard#arena, #arena-text and #arena-webdev open a board directly. */
(function () {
  "use strict";

  var viewOurs = document.getElementById("viewOurs");
  var viewArena = document.getElementById("viewArena");
  if (!viewOurs || !viewArena) return;

  /* ---------- view tabs (our leaderboard / Arena reference) ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".lb-view-tab"));

  function showView(name, focusTab) {
    var arena = name === "arena";
    viewOurs.hidden = arena;
    viewArena.hidden = !arena;
    tabs.forEach(function (t) {
      var on = t.dataset.view === name;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      if (on && focusTab) t.focus();
    });
  }

  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { showView(t.dataset.view, false); });
    t.addEventListener("keydown", function (e) {
      var next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === "Home") next = tabs[0];
      else if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); showView(next.dataset.view, true); }
    });
  });

  /* the view tabs work at once; the table fills in when the snapshot has arrived */
  function load() {
    var body = document.getElementById("arenaBody");
    window.AgentArena.showLoading(body, "Loading the Arena reference…");
    window.AgentArena.arenaReference().then(start).catch(function () {
      window.AgentArena.showError(body, "The Arena reference data could not be loaded.", load);
    });
  }

  /* #arena, #arena-text, #arena-webdev */
  var hash = window.location.hash.replace("#", "");
  if (hash.indexOf("arena") === 0) showView("arena", false);
  load();

  function start(ref) {

  var ns = "http://www.w3.org/2000/svg";
  var PAGE = 20;

  var int = new Intl.NumberFormat("en-US");
  var dec3 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  var usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  var compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  var dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  var BOARDS = {
    agent: {
      label: "Agent", rows: ref.agent, date: ref.dates.agent, decimals: 3, obsLabel: "Observations",
      what: "agent sessions"
    },
    text: {
      label: "Text", rows: ref.text, date: ref.dates.text, decimals: 0, obsLabel: "Votes",
      what: "text battles"
    },
    webdev: {
      label: "WebDev", rows: ref.webdev, date: ref.dates.webdev, decimals: 0, obsLabel: "Votes",
      what: "WebDev battles"
    }
  };

  var state = { board: "agent", expanded: false };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function fmtDate(iso) { return dateFmt.format(new Date(iso + "T00:00:00Z")); }
  function fmtScore(board, v) { return board.decimals ? dec3.format(v) : int.format(Math.round(v)); }

  /* ---------- CI whisker, plain SVG: track, 95% interval line with caps, dot at the score ---------- */
  function whisker(board, row, min, max) {
    var W = 200, H = 22, pad = 6;
    var x = function (v) { return pad + ((v - min) / (max - min)) * (W - pad * 2); };
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(H));
    svg.setAttribute("class", "ci-whisker");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "95% confidence interval " + fmtScore(board, row.lo) + " to " + fmtScore(board, row.hi) +
      ", score " + fmtScore(board, row.score));

    function line(x1, y1, x2, y2, cls) {
      var l = document.createElementNS(ns, "line");
      l.setAttribute("x1", x1); l.setAttribute("y1", y1); l.setAttribute("x2", x2); l.setAttribute("y2", y2);
      l.setAttribute("class", cls);
      svg.appendChild(l);
    }
    line(pad, H / 2, W - pad, H / 2, "ci-track");
    line(x(row.lo), H / 2, x(row.hi), H / 2, "ci-range");
    line(x(row.lo), H / 2 - 5, x(row.lo), H / 2 + 5, "ci-range");
    line(x(row.hi), H / 2 - 5, x(row.hi), H / 2 + 5, "ci-range");
    var dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", x(row.score));
    dot.setAttribute("cy", H / 2);
    dot.setAttribute("r", "4");
    dot.setAttribute("class", "ci-dot");
    svg.appendChild(dot);
    return svg;
  }

  function th(text, extra) {
    var h = el("th", extra || "", text);
    h.scope = "col";
    return h;
  }

  function render() {
    var board = BOARDS[state.board];
    var rows = board.rows;
    var isAgent = state.board === "agent";

    var min = Infinity, max = -Infinity;
    rows.forEach(function (r) { min = Math.min(min, r.lo); max = Math.max(max, r.hi); });

    document.getElementById("arenaCaption").textContent =
      "Arena " + board.label + " leaderboard, snapshot of " + fmtDate(board.date) + ", " + rows.length + " models";

    var intro = document.getElementById("arenaIntro");
    intro.textContent = "The public Arena board for " + board.what + ". Not our ranking.";
    if (state.board === "agent") {
      intro.textContent += " Scores use Arena's own agent scale: higher is better, not Elo.";
    }

    /* head */
    var head = document.getElementById("arenaHead");
    head.textContent = "";
    var tr = el("tr");
    tr.appendChild(th("Rank", "lb-col-rank"));
    tr.appendChild(th("Model", "lb-col-agent"));
    tr.appendChild(th("Score (95% CI)"));
    if (isAgent) {
      var hCost = th("Median cost per task", "lb-num");
      hCost.classList.add("lb-arena-cost");
      tr.appendChild(hCost);
    }
    var hObs = th(board.obsLabel, "lb-num");
    hObs.classList.add("lb-extra");
    tr.appendChild(hObs);
    if (isAgent) tr.appendChild(th("Median output tokens per task", "lb-num lb-extra"));
    head.appendChild(tr);

    /* body */
    var body = document.getElementById("arenaBody");
    body.textContent = "";
    if (!rows.length) {
      window.AgentArena.showEmpty(body, "This Arena board has no rows in the snapshot.");
      return;
    }
    var shown = state.expanded ? rows : rows.slice(0, PAGE);
    shown.forEach(function (row) {
      var r = el("tr");

      var tdRank = el("td");
      tdRank.appendChild(el("span", "lb-rank-badge tabular-nums" + (row.rank <= 3 ? " lb-rank-" + row.rank : ""), String(row.rank)));
      r.appendChild(tdRank);

      var tdModel = el("td");
      tdModel.appendChild(el("span", "fw-semibold", row.model));
      tdModel.appendChild(el("span", "lb-agent-sub d-block", row.org));
      r.appendChild(tdModel);

      var tdScore = el("td");
      var scoreWrap = el("div", "ci-cell");
      var half = (row.hi - row.lo) / 2;
      var num = el("span", "font-mono tabular-nums ci-num");
      num.appendChild(el("strong", null, fmtScore(board, row.score)));
      num.appendChild(el("span", "text-muted-custom", " ±" + (board.decimals ? dec3.format(half) : int.format(Math.round(half)))));
      scoreWrap.appendChild(num);
      scoreWrap.appendChild(whisker(board, row, min, max));
      tdScore.appendChild(scoreWrap);
      r.appendChild(tdScore);

      if (isAgent) {
        var tdCost = el("td", "lb-num font-mono tabular-nums", row.cost == null ? "-" : usd2.format(row.cost));
        tdCost.classList.add("lb-arena-cost");
        r.appendChild(tdCost);
      }
      var tdObs = el("td", "lb-num font-mono tabular-nums", int.format(Math.round(row.obs)));
      tdObs.classList.add("lb-extra");
      r.appendChild(tdObs);
      if (isAgent) {
        var tdTokens = el("td", "lb-num font-mono tabular-nums", row.tokens == null ? "-" : compact.format(row.tokens));
        tdTokens.classList.add("lb-extra");
        r.appendChild(tdTokens);
      }
      body.appendChild(r);
    });

    /* show-all button */
    var more = document.getElementById("arenaMore");
    if (rows.length > PAGE) {
      more.hidden = false;
      more.setAttribute("aria-expanded", state.expanded ? "true" : "false");
      more.textContent = state.expanded ? "Show top " + PAGE + " only" : "Show all " + rows.length + " models";
    } else {
      more.hidden = true;
    }

    /* attribution */
    var attr = document.getElementById("arenaAttribution");
    attr.textContent = "";
    attr.appendChild(document.createTextNode(ref.source.attribution + ", snapshot of " + fmtDate(board.date) + ". "));
    var a = el("a", null, "Source dataset");
    a.href = ref.source.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    attr.appendChild(a);
    attr.appendChild(document.createTextNode(" (lmarena-ai/leaderboard-dataset)."));
  }

  var boardGroup = document.getElementById("arenaBoards");
  function setBoard(name) {
    if (!BOARDS[name]) return;
    state.board = name;
    state.expanded = false;
    window.AgentArena.chips.press(boardGroup, "data-board", name);
    render();
  }

  /* the board chips: chips.js, the same row as the category chips */
  window.AgentArena.chips.bind(boardGroup, "data-board", setBoard);

  var columns = document.getElementById("arenaColumns");
  columns.addEventListener("click", function () {
    var on = document.getElementById("arenaTable").classList.toggle("is-more");
    columns.setAttribute("aria-pressed", on ? "true" : "false");
  });

  document.getElementById("arenaMore").addEventListener("click", function () {
    state.expanded = !state.expanded;
    render();
  });

  /* #arena, #arena-text, #arena-webdev */
  var hash = window.location.hash.replace("#", "");
  if (hash.indexOf("arena") === 0) {
    var which = hash.split("-")[1];
    if (which && BOARDS[which]) state.board = which;
    window.AgentArena.chips.press(boardGroup, "data-board", state.board);
  }
  render();
  }
})();
