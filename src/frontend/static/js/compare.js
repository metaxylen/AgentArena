/* AgentArena — compare two to four agents (compare.html, T-513)
   Without ?agents= it opens the best-ranked pair that has a visible task in common.
   The page answers "who is better, at what and by how much" from the public API only: the
   leaderboard per category, the win matrix, the battle history and single battles. A battle
   whose names this visitor may not see has no agent ids, so it is never matched. */
(function () {
  "use strict";

  var MAX = 4;
  var CATEGORIES = ["math", "code", "file_qa", "reasoning"];
  var LOOKUPS = 8; /* shared battles read to find one where the check results differ */
  var DEFAULT_LOOKUPS = 24; /* newest visible battles read to choose the opening pair */

  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  var one = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  /* the four "at what" items and the scorecard rows read these; `digits` is the display rounding,
     `full` the value that fills a bar (none: the largest of the selected agents) */
  var MEASURES = {
    win_rate: { label: "Win rate", digits: 1, full: 100 },
    avg_score: { label: "Judge score /100", digits: 1, full: 100 },
    avg_duration_ms: { label: "Time per task", digits: -2, low: true },
    avg_cost_usd: { label: "Cost per task", digits: 4, low: true }
  };

  /* ---------- pure helpers (tests/test_compare_page.py runs these in Node) ---------- */

  /* ?agents=1,2&category=code. `ids` is null when the page should pick the top two itself;
     `dropped` says that part of the address was unknown, repeated or over the limit */
  function parseQuery(search, known) {
    var params = new URLSearchParams(search);
    var category = params.get("category");
    var out = { ids: null, dropped: false, category: ["math", "code", "file_qa", "reasoning"].indexOf(category) >= 0 ? category : "all" };
    var raw = params.get("agents");
    if (raw === null) return out;
    var tokens = raw.split(",").map(function (t) { return t.trim(); }).filter(Boolean);
    var ids = [];
    tokens.forEach(function (t) {
      var id = /^\d+$/.test(t) ? Number(t) : 0;
      if (known.indexOf(id) >= 0 && ids.indexOf(id) < 0 && ids.length < 4) ids.push(id);
    });
    out.dropped = ids.length < tokens.length;
    out.ids = tokens.length && !ids.length ? null : ids;
    return out;
  }

  function round(v, digits) {
    var f = Math.pow(10, digits);
    return Math.round(v * f) / f;
  }

  /* values compared as they are printed, so "level" never sits beside two different figures and
     a margin always equals the difference of the figures on screen */
  function compare(values, digits, low) {
    var shown = values.map(function (v) { return v == null ? null : round(v, digits); });
    var real = shown.filter(function (v) { return v !== null; });
    if (!real.length) return { best: [], gaps: shown.map(function () { return null; }), margin: null };
    var top = low ? Math.min.apply(null, real) : Math.max.apply(null, real);
    var best = [];
    shown.forEach(function (v, i) { if (v === top) best.push(i); });
    var rest = real.filter(function (v) { return v !== top; });
    var next = best.length > 1 ? top : rest.length ? (low ? Math.min.apply(null, rest) : Math.max.apply(null, rest)) : null;
    return {
      best: best.length === real.length && real.length > 1 ? [] : best,
      leaders: best,
      margin: next === null ? null : round(Math.abs(top - next), Math.max(digits, 0)),
      gaps: shown.map(function (v) { return v === null ? null : round(Math.abs(top - v), Math.max(digits, 0)); })
    };
  }

  /* the headline ranks by Elo; rows are the selected agents' leaderboard rows. `tied` share the
     top rating and `behind` are the rest; `overlapping` are the rivals whose 95% interval
     reaches the leader's and `clearOf` those it does not */
  function verdict(rows) {
    var tie = 5; /* a gap under this is not a lead: the ratings are shown as level */
    var ranked = rows.slice().sort(function (a, b) { return b.elo - a.elo; });
    var lead = ranked[0];
    var next = ranked[1];
    var margin = lead.elo - next.elo;
    var tied = ranked.filter(function (r) { return lead.elo - r.elo < tie; });
    var rivals = ranked.slice(1);
    var known = lead.elo_ci_low != null && rivals.every(function (r) { return r.elo_ci_high != null; });
    var clearOf = known ? rivals.filter(function (r) { return lead.elo_ci_low > r.elo_ci_high; }) : [];
    var overlapping = known ? rivals.filter(function (r) { return clearOf.indexOf(r) < 0; }) : [];
    var settled = !known ? null : margin >= tie && !overlapping.length;
    return {
      lead: lead, next: next, margin: margin, level: margin < tie, settled: settled,
      several: rows.length > 2, tied: tied, behind: ranked.slice(tied.length), clearOf: clearOf, overlapping: overlapping
    };
  }

  function listed(names) {
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  /* the line under the headline; with three or four agents it says which of them it is about */
  function confidenceText(v, nameOf) {
    function names(rows) { return listed(rows.map(function (r) { return nameOf(r.agent_id); })); }
    if (v.level) {
      if (!v.several) return v.settled === null ? "" : "Their 95% intervals overlap, so neither is ahead yet.";
      if (!v.behind.length) return "None of them is ahead of the others.";
      return listed(v.behind.map(function (r) {
        return nameOf(r.agent_id) + " is " + Math.round(v.lead.elo - r.elo) + " Elo behind";
      })) + ".";
    }
    if (v.settled === null) return "";
    if (!v.several) {
      return v.settled ? "Clear lead: the 95% intervals do not overlap."
        : "Intervals overlap, so this lead is not settled yet.";
    }
    if (v.settled) return "Clear lead: its 95% interval is above all the others.";
    if (!v.clearOf.length) return "Its 95% interval overlaps " + names(v.overlapping) + ", so this lead is not settled yet.";
    return "Clear of " + names(v.clearOf) + ", but its interval overlaps " + names(v.overlapping) + ": first place is not settled yet.";
  }

  /* the battles to show under "Same task": one per task, newest first, with every selected agent;
     with three or four and none such, those with at least two of them */
  function sharedBattles(battles, ids, category) {
    function present(b) {
      var there = b.participants.map(function (p) { return p.agent_id; });
      return ids.filter(function (id) { return there.indexOf(id) >= 0; }).length;
    }
    var inCategory = battles.filter(function (b) { return category === "all" || b.task.category === category; });
    var picked = inCategory.filter(function (b) { return present(b) === ids.length; });
    if (!picked.length && ids.length > 2) picked = inCategory.filter(function (b) { return present(b) >= 2; });
    var seen = {};
    return picked.filter(function (b) {
      if (seen[b.task.id]) return false;
      seen[b.task.id] = true;
      return true;
    });
  }

  /* check_passed decides the word; a judged-only task shows the judge's score */
  function resultOf(p) {
    var s = p.score || {};
    if (s.check_passed === true) return { kind: "pass", word: "Passed" };
    if (s.check_passed === false) return { kind: "fail", word: "Failed" };
    if (s.judge_score != null) return { kind: "judged", word: "Judged " + s.judge_score + "/10" };
    return { kind: "judged", word: "Not judged" };
  }

  /* the pair to open with when the address names none. `order` is the board's ids, best first;
     `kinds` maps a battle id to {agent id: result}. The highest-ranked pair (judged by its lower
     member, then the other) whose check results differ on a shared task, else the highest-ranked
     pair that shares a task at all, else null. A blind battle has no agent ids, so it never counts. */
  function pickPair(order, battles, kinds, category) {
    var shared = null;
    for (var j = 1; j < order.length; j++) {
      for (var i = 0; i < j; i++) {
        var pair = [order[i], order[j]];
        var runs = sharedBattles(battles, pair, category).slice(0, LOOKUPS);
        var differs = runs.some(function (b) {
          var k = kinds[b.id] || {};
          return k[pair[0]] && k[pair[1]] && k[pair[0]] !== k[pair[1]];
        });
        if (differs) return pair;
        if (!shared && runs.length) shared = pair;
      }
    }
    return shared;
  }

  /* ---------- formatting ---------- */

  function value(key, v) {
    if (v == null) return "No data";
    if (key === "win_rate") return one.format(v) + "%";
    if (key === "avg_score") return one.format(v);
    if (key === "avg_duration_ms") return one.format(v / 1000) + "s";
    return usd.format(v);
  }

  /* the text under a value that is not the best */
  function delta(key, gap) {
    if (key === "win_rate") return one.format(gap) + " pts behind";
    if (key === "avg_score") return one.format(gap) + " lower";
    if (key === "avg_duration_ms") return "+" + one.format(gap / 1000) + "s slower";
    return "+" + usd.format(gap) + " more";
  }

  /* ---------- DOM ---------- */

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function add(parent) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }

  function dot(color) {
    var d = el("span", "aa-dot");
    d.setAttribute("aria-hidden", "true");
    d.style.setProperty("--chip", color);
    return d;
  }

  /* three or four columns do not fit a phone: the table is stacked there (compare.css), so every
     cell carries its agent's name and the roles keep it a table for a screen reader */
  function stackable(table) {
    table.classList.toggle("cmp-stack", state.ids.length > 2);
    table.setAttribute("role", "table");
  }

  function roled(node, role) {
    node.setAttribute("role", role);
    return node;
  }

  function named(cls, agent) {
    return add(el("span", cls), dot(agent.color), el("span", "cmp-name", agent.name));
  }

  function $(id) { return document.getElementById(id); }

  /* ---------- data ---------- */

  var AA = window.AgentArena;
  var cache = {};
  var state = { agents: [], ids: [], category: "all", run: 0, animated: false };

  /* one request per URL and page view; a failed one is forgotten so "Try again" asks again */
  function get(url) {
    if (!cache[url]) {
      cache[url] = AA.fetchJson(url).catch(function (err) {
        delete cache[url];
        throw err;
      });
    }
    return cache[url];
  }

  function board(category) {
    return get("/api/leaderboard?category=" + category).then(function (b) {
      var byId = {};
      b.rows.forEach(function (r) { byId[r.agent_id] = r; });
      return byId;
    });
  }

  function history(offset, sofar) {
    return get("/api/battles/history?status=finished&limit=100&offset=" + offset).then(function (page) {
      var all = sofar.concat(page.battles);
      return page.battles.length && all.length < page.total ? history(all.length, all) : all;
    });
  }

  function byId(id) { return state.agents.filter(function (a) { return a.id === id; })[0]; }

  /* ---------- address ---------- */

  function writeAddress() {
    var url = "/compare?agents=" + state.ids.join(",") + (state.category === "all" ? "" : "&category=" + state.category);
    window.history.replaceState(null, "", url);
  }

  /* ---------- picker ---------- */

  function setIds(ids, focusId) {
    state.ids = ids;
    $("cmpNote").hidden = true;
    writeAddress();
    renderPicker();
    load();
    var target = focusId ? $(focusId) : null;
    if (target && !target.hidden) target.focus();
  }

  function renderPicker() {
    var chips = $("cmpChips");
    chips.textContent = "";
    state.ids.forEach(function (id) {
      var agent = byId(id);
      var li = add(el("li", "cmp-chip"), named("cmp-chip-name", agent));
      if (!agent.enabled) add(li, el("span", "cmp-off", "not available for new battles"));
      var x = el("button", "cmp-remove");
      x.type = "button";
      x.setAttribute("aria-label", "Remove " + agent.name);
      add(x, el("i", "bi bi-x-lg"));
      x.addEventListener("click", function () {
        setIds(state.ids.filter(function (other) { return other !== id; }), "cmpAdd");
      });
      add(chips, add(li, x));
    });
    var select = $("cmpAdd");
    select.textContent = "";
    add(select, new Option("+ Add agent", ""));
    state.agents.forEach(function (a) {
      if (state.ids.indexOf(a.id) < 0) add(select, new Option(a.name + (a.enabled ? "" : " (not available for new battles)"), a.id));
    });
    select.hidden = state.ids.length >= MAX;
  }

  /* ---------- the title fight ---------- */

  /* one corner: who, their rating in their own light, and the record behind it */
  function fighter(row, isLeader, side) {
    var agent = byId(row.agent_id);
    var node = el("article", "cmp-fighter " + (side === "right" ? "cmp-from-right" : "cmp-from-left") + (isLeader ? " cmp-leader" : ""));
    node.style.setProperty("--chip", agent.color);
    var link = el("a", "cmp-fighter-name", agent.name);
    link.href = "/agents/" + agent.id;
    add(node, el("span", "cmp-corner", isLeader ? "Leader" : agent.provider), link,
      el("strong", "cmp-fighter-elo", int.format(row.elo)), el("span", "cmp-fighter-unit", "Elo"));
    if (row.wins != null) add(node, el("span", "cmp-fighter-record", row.wins + " won · " + row.losses + " lost · " + row.ties + " tied"));
    return node;
  }

  /* every rating and its 95% interval on one axis, so the lead and the overlap can be seen */
  function intervals(rows, leaders) {
    var lows = rows.map(function (r) { return r.elo_ci_low == null ? r.elo : r.elo_ci_low; });
    var highs = rows.map(function (r) { return r.elo_ci_high == null ? r.elo : r.elo_ci_high; });
    var floor = Math.min.apply(null, lows) - 15;
    var span = Math.max.apply(null, highs) + 15 - floor;
    var box = el("div", "cmp-axis");
    box.setAttribute("aria-hidden", "true");
    rows.forEach(function (r, i) {
      var line = el("div", "cmp-axis-row" + (leaders.indexOf(r) >= 0 ? " cmp-leader" : ""));
      line.style.setProperty("--chip", byId(r.agent_id).color);
      var track = el("span", "cmp-axis-track");
      var band = el("span", "cmp-axis-band");
      band.style.left = ((lows[i] - floor) / span) * 100 + "%";
      band.style.width = ((highs[i] - lows[i]) / span) * 100 + "%";
      var point = el("span", "cmp-axis-point");
      point.style.left = ((r.elo - floor) / span) * 100 + "%";
      add(line, el("span", "cmp-axis-name", byId(r.agent_id).name), add(track, band, point));
      add(box, line);
    });
    add(box, el("span", "cmp-axis-note", "Elo and 95% interval, one shared scale"));
    return box;
  }

  function renderVersus(rows, v) {
    var box = $("cmpVersus");
    box.textContent = "";
    var duel = rows.length === 2;
    box.className = "cmp-versus " + (duel ? "cmp-versus-duel" : "cmp-versus-field");
    box.style.setProperty("--n", rows.length);
    var leaders = v.level ? [] : [v.lead];
    rows.forEach(function (r, i) {
      add(box, fighter(r, leaders.indexOf(r) >= 0, duel && i ? "right" : "left"));
      if (duel && !i) {
        var mid = el("div", "cmp-vs");
        mid.setAttribute("aria-hidden", "true");
        /* the arrow points at the corner that leads */
        var way = v.level ? "level" : v.lead === rows[0] ? "left" : "right";
        add(mid, el("span", "cmp-vs-word", "VS"),
          el("span", "cmp-vs-gap " + (way === "left" ? "cmp-vs-left" : way === "right" ? "cmp-vs-right" : "cmp-vs-level"), v.level ? "Level" : "+" + int.format(v.margin)),
          el("span", "cmp-vs-unit", !v.level ? "Elo" : v.margin && !v.behind.length ? "on Elo, " + int.format(v.margin) + " apart" : "on Elo"));
        add(box, mid);
      }
    });
    add(box, intervals(rows, leaders));
  }

  /* ---------- the five-second answer ---------- */

  function renderAnswer(rows) {
    var v = verdict(rows);
    var head = $("cmpHeadline");
    head.textContent = "";
    if (v.level) {
      head.textContent = v.behind.length
        ? listed(v.tied.map(function (r) { return byId(r.agent_id).name; })) + " are level on Elo"
        : "Level on Elo";
      var apart = Math.round(v.lead.elo - v.tied[v.tied.length - 1].elo);
      if (apart) head.textContent += " (" + plural(apart, "point") + " apart)";
    } else {
      var lead = el("span", "cmp-lead", byId(v.lead.agent_id).name);
      lead.style.setProperty("--chip", byId(v.lead.agent_id).color);
      add(head, lead, document.createTextNode(" leads " + (v.several ? byId(v.next.agent_id).name + " " : "") + "by "),
        el("span", "cmp-margin", int.format(v.margin) + " Elo"));
    }
    $("cmpConfidence").textContent = confidenceText(v, function (id) { return byId(id).name; });
    var scope = state.category === "all" ? "All categories" : AA.categoryLabels[state.category] + " tasks only";
    $("cmpScope").textContent = scope;
    renderVersus(rows, v);
    renderAtWhat(rows);
  }

  function renderAtWhat(rows) {
    var list = $("cmpAtWhat");
    list.textContent = "";
    [
      { key: "avg_score", label: "Quality", figure: function (m) { return "+" + one.format(m); }, unit: "judge score points" },
      { key: "avg_duration_ms", label: "Speed", figure: function (m) { return one.format(m / 1000) + "s"; }, unit: "faster per task" },
      { key: "avg_cost_usd", label: "Cost", figure: function (m) { return usd.format(m); }, unit: "cheaper per task" },
      { key: "win_rate", label: "Wins", figure: function (m) { return "+" + one.format(m); }, unit: "points of win rate" }
    ].forEach(function (item) {
      var spec = MEASURES[item.key];
      var result = compare(rows.map(function (r) { return r[item.key]; }), spec.digits, spec.low);
      var li = add(el("li", "cmp-item"), el("span", "aa-label", item.label));
      var leaders = result.leaders || [];
      var measured = rows.filter(function (r) { return r[item.key] != null; }).length;
      if (!measured) {
        add(li, el("span", "cmp-figure cmp-figure-level", "No data"));
      } else if (measured === 1) {
        /* nothing to be level with or ahead of: the one figure, and whose it is */
        var only = rows[leaders[0]];
        add(li, named("cmp-who", byId(only.agent_id)), el("span", "cmp-figure", value(item.key, only[item.key])),
          el("span", "cmp-unit", "Only one with data"));
      } else if (leaders.length === 1 && result.margin !== null) {
        var agent = byId(rows[leaders[0]].agent_id);
        li.style.setProperty("--chip", agent.color);
        li.className += " cmp-item-won";
        add(li, named("cmp-who", agent), el("span", "cmp-figure", item.figure(result.margin)), el("span", "cmp-unit", item.unit));
      } else {
        var who = el("span", "cmp-who");
        leaders.forEach(function (i) { add(who, named("cmp-tied", byId(rows[i].agent_id))); });
        add(li, who, el("span", "cmp-figure cmp-figure-level", "Level"), el("span", "cmp-unit", value(item.key, rows[leaders[0]][item.key]) + " each"));
      }
      add(list, li);
    });
  }

  /* ---------- scorecard ---------- */

  function tableHead(table) {
    var tr = el("tr");
    tr.setAttribute("role", "row");
    var corner = el("th", "cmp-measure");
    corner.scope = "col";
    corner.setAttribute("role", "columnheader");
    add(tr, add(corner, el("span", "visually-hidden", "Measure")));
    state.ids.forEach(function (id) {
      var agent = byId(id);
      var th = el("th", "cmp-agent");
      th.scope = "col";
      th.setAttribute("role", "columnheader");
      th.style.setProperty("--chip", agent.color);
      var link = add(el("a", "cmp-agent-link"), dot(agent.color), el("span", "cmp-name", agent.name));
      link.href = "/agents/" + agent.id;
      add(th, link, el("span", "cmp-provider", agent.enabled ? agent.provider : "Not available for new battles"));
      add(tr, th);
    });
    add(table, add(el("thead"), tr));
  }

  /* a row: the measure on the left, one cell per agent built by `cell(index, td)` */
  function tableRow(body, index, label, hint, cell) {
    var tr = el("tr");
    tr.setAttribute("role", "row");
    tr.style.setProperty("--row", index);
    var th = el("th", "cmp-measure");
    th.scope = "row";
    th.setAttribute("role", "rowheader");
    add(th, el("span", "aa-label", label), hint ? el("span", "cmp-hint", hint) : null);
    add(tr, th);
    state.ids.forEach(function (id, i) {
      var td = el("td", "cmp-cell");
      td.setAttribute("role", "cell");
      var agent = byId(id);
      td.style.setProperty("--chip", agent.color);
      add(td, named("cmp-cell-name", agent));
      cell(i, td);
      add(tr, td);
    });
    add(body, tr);
  }

  function figure(td, text, isBest) {
    var span = el("span", "cmp-value" + (isBest ? " aa-best" : ""), text);
    add(td, span);
    if (isBest) {
      add(span, el("span", "visually-hidden", " best"));
      td.className += " cmp-win";
    }
  }

  function renderScorecard(rows) {
    var table = $("cmpScorecard");
    table.textContent = "";
    table.classList.toggle("cmp-tape", state.ids.length === 2);
    tableHead(table);
    var body = add(el("tbody"));

    var elos = compare(rows.map(function (r) { return r.elo; }), 0, false);
    if (verdict(rows).level) elos.best = [];
    var lows = rows.map(function (r) { return r.elo_ci_low == null ? r.elo : r.elo_ci_low; });
    var highs = rows.map(function (r) { return r.elo_ci_high == null ? r.elo : r.elo_ci_high; });
    var floor = Math.min.apply(null, lows) - 10;
    var span = Math.max.apply(null, highs) + 10 - floor;
    function at(v) { return ((v - floor) / span) * 100 + "%"; }
    tableRow(body, 0, "Elo", "with 95% interval", function (i, td) {
      figure(td, int.format(rows[i].elo), elos.best.indexOf(i) >= 0);
      var track = el("span", "cmp-whisker");
      track.setAttribute("aria-hidden", "true");
      var range = el("span", "cmp-range");
      range.style.left = at(lows[i]);
      range.style.width = ((highs[i] - lows[i]) / span) * 100 + "%";
      var point = el("span", "cmp-point");
      point.style.left = at(rows[i].elo);
      add(td, add(track, range, point),
        el("span", "cmp-delta", int.format(lows[i]) + " to " + int.format(highs[i]) + (elos.gaps[i] ? " · " + int.format(elos.gaps[i]) + " behind" : "")));
    });

    Object.keys(MEASURES).forEach(function (key, n) {
      var spec = MEASURES[key];
      var values = rows.map(function (r) { return r[key]; });
      var result = compare(values, spec.digits, spec.low);
      var full = spec.full || Math.max.apply(null, values.concat([0]));
      tableRow(body, n + 1, spec.label, spec.low ? "lower is better" : "", function (i, td) {
        figure(td, value(key, values[i]), result.best.indexOf(i) >= 0);
        var track = el("span", "cmp-bar");
        track.setAttribute("aria-hidden", "true");
        var fill = el("span", "cmp-fill");
        fill.style.width = (full ? (values[i] / full) * 100 : 0) + "%";
        add(td, add(track, fill), el("span", "cmp-delta", result.gaps[i] ? delta(key, result.gaps[i]) : ""));
      });
    });
    add(table, body);

    if (!state.animated) {
      /* the one moment: bars grow once, on the first comparison of this page view */
      state.animated = true;
      table.classList.add("cmp-grow");
      window.setTimeout(function () { table.classList.remove("cmp-grow"); }, 900);
    }
    renderMore(rows);
  }

  function renderMore(rows) {
    var table = $("cmpMore");
    table.textContent = "";
    table.classList.toggle("cmp-tape", state.ids.length === 2);
    tableHead(table);
    var body = el("tbody");
    var lines = [
      { label: "Bradley-Terry", key: "bt_rating", fmt: int.format, best: "high" },
      { label: "Record", hint: "won, lost, tied", text: function (r) { return r.wins + " - " + r.losses + " - " + r.ties; } },
      { label: "Rated games", key: "battles", fmt: int.format },
      { label: "Rank range", text: function (r) { return r.rank_low == null ? "No data" : r.rank_low === r.rank_high ? "P" + r.rank_low : "P" + r.rank_low + " to P" + r.rank_high; } },
      { label: "Score per dollar", key: "quality_per_dollar", fmt: int.format, best: "high", none: "Free" },
      { label: "Steps per solve", hint: "lower is better", key: "steps_per_solve", fmt: one.format, best: "low", none: "No solve yet" },
      { label: "Judge agreement", text: function (r) {
        if (r.judge_agreement_votes < r.judge_agreement_min_votes || r.judge_agreement == null) return "Too few votes";
        return one.format(r.judge_agreement) + "%";
      } }
    ];
    lines.forEach(function (line, n) {
      /* a free agent has no score per dollar but beats every priced one, so no best is marked */
      var values = line.best ? rows.map(function (r) { return r[line.key]; }) : [];
      var skip = line.key === "quality_per_dollar" && values.indexOf(null) >= 0;
      var result = line.best && !skip ? compare(values, 1, line.best === "low") : { best: [] };
      tableRow(body, n, line.label, line.hint, function (i, td) {
        var r = rows[i];
        var text = line.text ? line.text(r) : r[line.key] == null ? line.none || "No data" : line.fmt(r[line.key]);
        figure(td, text, result.best.indexOf(i) >= 0);
      });
    });
    add(table, body);
  }

  /* ---------- categories and head to head ---------- */

  function renderCategories(boards) {
    var table = $("cmpCats");
    table.textContent = "";
    stackable(table);
    var head = roled(add(el("tr"), add(roled(el("th"), "columnheader"), el("span", "visually-hidden", "Category"))), "row");
    state.ids.forEach(function (id) {
      var th = roled(add(el("th"), named("cmp-cats-name", byId(id))), "columnheader");
      th.scope = "col";
      add(head, th);
    });
    add(table, add(el("thead"), head));
    var body = el("tbody");
    CATEGORIES.forEach(function (category, n) {
      var rows = state.ids.map(function (id) { return boards[n][id]; });
      var result = compare(rows.map(function (r) { return r.battles ? r.elo : null; }), 0, false);
      var tr = roled(el("tr", category === state.category ? "cmp-current" : ""), "row");
      var th = roled(el("th", "", AA.categoryLabels[category]), "rowheader");
      th.scope = "row";
      add(tr, th);
      rows.forEach(function (r, i) {
        var td = roled(el("td"), "cell");
        add(td, named("cmp-cell-name", byId(state.ids[i])));
        if (!r.battles) add(td, el("span", "cmp-hint", "No rated games"));
        else {
          figure(td, int.format(r.elo), result.best.indexOf(i) >= 0);
          add(td, el("span", "cmp-hint", int.format(r.win_rate) + "% of " + plural(r.battles, "game")));
        }
        add(tr, td);
      });
      add(body, tr);
    });
    add(table, body);
  }

  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  function renderH2h(matrix) {
    var box = $("cmpH2h");
    box.textContent = "";
    var index = {};
    matrix.agents.forEach(function (a, i) { index[a.agent_id] = i; });
    /* the grid of three or four needs the whole width; a duel sits beside the categories */
    box.closest(".cmp-duo").classList.toggle("cmp-many", state.ids.length > 2);
    function cell(a, b) { return matrix.cells[index[a]][index[b]]; }

    if (state.ids.length === 2) {
      var c = cell(state.ids[0], state.ids[1]);
      var duel = el("div", "cmp-duel");
      var met = c && c.games;
      state.ids.forEach(function (id, i) {
        var won = met ? (i ? c.losses : c.wins) : null;
        var other = met ? (i ? c.wins : c.losses) : null;
        var side = add(el("div", "cmp-side"), met ? el("span", "cmp-score" + (won > other ? " aa-best" : ""), won) : null, named("cmp-side-name", byId(id)));
        add(duel, side);
      });
      add(box, duel, el("p", "cmp-h2h-note", met
        ? plural(c.games, "recorded vote") + " between them, seeded season not included" + (c.ties ? ", " + plural(c.ties, "tie") : "")
        : "No head-to-head votes yet. A vote counts for two agents when it picks one of them, or is a tie."));
      return;
    }
    var table = el("table", "cmp-grid");
    stackable(table);
    var head = roled(add(el("tr"), add(roled(el("th"), "columnheader"), el("span", "visually-hidden", "Agent"))), "row");
    state.ids.forEach(function (id) {
      var th = roled(add(el("th"), named("cmp-cats-name", byId(id))), "columnheader");
      th.scope = "col";
      add(head, th);
    });
    add(table, add(el("thead"), head));
    var body = el("tbody");
    state.ids.forEach(function (a) {
      var th = roled(add(el("th"), named("cmp-cats-name", byId(a))), "rowheader");
      th.scope = "row";
      var tr = roled(add(el("tr"), th), "row");
      state.ids.forEach(function (b) {
        var td = roled(el("td", a === b ? "cmp-self" : ""), "cell");
        add(td, named("cmp-cell-name", byId(b)));
        var c = a === b ? null : cell(a, b);
        if (a === b) add(td, el("span", "cmp-hint", "—"));
        else if (!c || !c.games) add(td, el("span", "cmp-hint", "No votes yet"));
        else add(td, el("span", "cmp-value" + (c.wins > c.losses ? " aa-best" : ""), c.wins + " : " + c.losses),
          el("span", "cmp-hint", plural(c.games, "vote")));
        add(tr, td);
      });
      add(body, tr);
    });
    add(box, add(table, body), el("p", "cmp-h2h-note", "Recorded votes won and lost, read along each row. The seeded season is not included."));
  }

  /* ---------- same task, side by side ---------- */

  function loadSame(run) {
    var box = $("cmpSame");
    var ids = state.ids.slice();
    AA.showLoading(box, "Looking for a task they share…");
    function stale() { return run !== state.run; }
    history(0, []).then(function (battles) {
      if (stale()) return null;
      var shared = sharedBattles(battles, ids, state.category);
      if (!shared.length) return renderNoShared(box, run);
      var first = shared.slice(0, LOOKUPS);
      return Promise.all(first.map(function (b) { return get("/api/battles/" + b.id); })).then(function (details) {
        if (stale()) return;
        var differs = details.map(function (d) {
          var kinds = d.participants.filter(function (p, i) {
            var item = first[details.indexOf(d)].participants.filter(function (h) { return h.label === p.label; })[0];
            return item && ids.indexOf(item.agent_id) >= 0;
          }).map(function (p) { return resultOf(p).kind; });
          return kinds.some(function (k) { return k !== kinds[0]; });
        });
        renderShared(box, shared, Math.max(differs.indexOf(true), 0), run);
      });
    }).catch(function (err) {
      if (!stale()) AA.showError(box, "The shared tasks could not be loaded. " + err.message, function () { loadSame(run); });
    });
  }

  function renderShared(box, shared, start, run) {
    box.textContent = "";
    var bar = el("div", "cmp-taskbar");
    var select = el("select", "form-select cmp-task");
    select.id = "cmpTask";
    select.setAttribute("aria-label", "Task");
    shared.forEach(function (b, i) {
      add(select, new Option(b.task.title + " (" + AA.categoryLabels[b.task.category] + ")", i));
    });
    select.value = start;
    add(bar, select, el("span", "cmp-hint", plural(shared.length, "shared task")));
    var view = el("div", "cmp-run");
    add(box, bar, view);
    function show() { renderBattle(view, shared[Number(select.value)], run); }
    select.addEventListener("change", show);
    show();
  }

  function renderBattle(view, item, run) {
    AA.showLoading(view, "Loading the answers…");
    var ids = state.ids.slice();
    Promise.all([get("/api/battles/" + item.id), get("/api/tasks/" + item.task.id)]).then(function (both) {
      /* a slower answer for another task or agent set must not overwrite the current one */
      if (run !== state.run || view.dataset.battle !== String(item.id)) return;
      var detail = both[0];
      var task = both[1].task;
      view.textContent = "";

      var rail = el("div", "cmp-rail");
      var checks = { judge_only: "Judged by the judge agent", exact: "Exact answer check", numeric: "Numeric check", contains: "Text check", regex: "Pattern check" };
      var replay = el("a", "link-arrow", "Open replay");
      replay.href = "/battle/" + item.id + "/replay";
      add(rail, el("span", "aa-label", "Test"), el("span", "cmp-rail-check", checks[task.check_type] || task.check_type), replay);

      var cols = add(el("div", "cmp-results" + (ids.length > 3 ? " cmp-crowded" : "")), rail);
      cols.style.setProperty("--cmp-cols", ids.length);
      ids.forEach(function (id) {
        var who = item.participants.filter(function (p) { return p.agent_id === id; })[0];
        var p = who && detail.participants.filter(function (d) { return d.label === who.label; })[0];
        add(cols, resultColumn(byId(id), p));
      });

      var prompt = add(el("details", "cmp-prompt"), el("summary", "", "Task prompt"), el("p", "wrap-anywhere", task.prompt));
      add(view, prompt, cols);
      cols.querySelectorAll(".cmp-answer-text").forEach(clampToggle);
      punchline(cols);
    }).catch(function (err) {
      if (run === state.run && view.dataset.battle === String(item.id)) {
        AA.showError(view, "The answers could not be loaded. " + err.message, function () { renderBattle(view, item, run); });
      }
    });
    view.dataset.battle = item.id;
  }

  function resultColumn(agent, p) {
    var col = el("article", "aa-panel cmp-result");
    var head = add(el("div", "cmp-verdict"), named("cmp-result-name", agent));
    add(col, head);
    if (!p) {
      col.classList.add("cmp-absent");
      add(head, el("span", "cmp-word", "Did not run this task"));
      return col;
    }
    var result = resultOf(p);
    col.classList.add(result.kind === "pass" ? "cmp-pass" : result.kind === "fail" ? "cmp-fail" : "cmp-judged");
    var word = el("span", "cmp-word");
    if (result.kind !== "judged") {
      var icon = el("i", "bi " + (result.kind === "pass" ? "bi-check-lg" : "bi-x-lg"));
      icon.setAttribute("aria-hidden", "true");
      add(word, icon);
    }
    add(head, add(word, document.createTextNode(result.word)));
    var answer = p.final_answer || "No answer.";
    var body = el("div", "cmp-result-body");
    add(body, el("span", "aa-label", "Answer"), el("pre", "cmp-answer-text wrap-anywhere" + (answer.length <= 48 ? " cmp-short" : ""), answer));
    var score = p.score || {};
    if (score.reason) add(body, el("p", "cmp-reason", score.reason));
    var facts = el("dl", "cmp-facts");
    [
      ["Score", score.final_score == null ? "-" : one.format(score.final_score)],
      ["Time", one.format(p.duration_ms / 1000) + "s"],
      ["Cost", usd.format(p.cost_usd)],
      ["Steps", p.steps]
    ].forEach(function (f) {
      add(facts, add(el("div"), el("dt", "aa-label", f[0]), el("dd", "", f[1])));
    });
    add(col, body, facts);
    return col;
  }

  /* the verdict words are stamped in once they are on screen; without the observer they are simply there */
  function punchline(cols) {
    if (!window.IntersectionObserver || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    cols.classList.add("cmp-wait");
    var seen = new window.IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      cols.classList.remove("cmp-wait");
      cols.classList.add("cmp-stamp");
      seen.disconnect();
    }, { threshold: 0.1 });
    seen.observe(cols);
  }

  /* "Show all" only where eight lines do not hold the answer */
  function clampToggle(pre) {
    if (pre.scrollHeight <= pre.clientHeight + 1) return;
    var btn = el("button", "btn btn-link-quiet cmp-showall", "Show all");
    btn.type = "button";
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", function () {
      var open = pre.classList.toggle("cmp-open");
      btn.setAttribute("aria-expanded", String(open));
      btn.textContent = open ? "Show less" : "Show all";
    });
    pre.after(btn);
  }

  /* no shared task: offer to make one. A side battle shows names, takes no vote and moves no Elo */
  function renderNoShared(box, run) {
    return get("/api/tasks").then(function (b) {
      if (run !== state.run) return;
      box.textContent = "";
      var scope = state.category === "all" ? "" : " in " + AA.categoryLabels[state.category];
      var panel = el("div", "aa-panel aa-panel-body cmp-none");
      add(panel, el("p", "cmp-none-title", "These agents have not shared a task" + scope + " yet."));
      var off = state.ids.map(byId).filter(function (a) { return !a.enabled; });
      var select = el("select", "form-select cmp-task");
      select.setAttribute("aria-label", "Task to run");
      b.tasks.forEach(function (t) {
        if (!t.submitted && (state.category === "all" || t.category === state.category)) add(select, new Option(t.title, t.id));
      });
      var go = el("button", "btn btn-primary btn-go", "Run one side by side");
      go.type = "button";
      go.disabled = off.length > 0 || !select.options.length;
      var error = el("p", "cmp-run-error");
      error.setAttribute("role", "alert");
      go.addEventListener("click", function () {
        go.disabled = true;
        error.textContent = "";
        AA.fetchJson("/api/battles", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task_id: Number(select.value), agent_ids: state.ids, mode: "side" })
        }).then(function (made) {
          window.location.href = "/battle/" + made.battle_id;
        }).catch(function (err) {
          go.disabled = false;
          error.textContent = err.message;
        });
      });
      add(panel, add(el("div", "cmp-taskbar"), select, go), el("p", "cmp-hint", off.length
        ? off.map(function (a) { return a.name; }).join(", ") + " is not available for new battles."
        : "Side by side battles take no vote and do not move Elo."), error);
      add(box, panel);
    });
  }

  /* ---------- page states ---------- */

  function renderTooFew() {
    var status = $("cmpStatus");
    status.textContent = "";
    var box = el("div", "cmp-pick");
    add(box, el("h2", "aa-hero", state.ids.length ? "Pick one more agent" : "Pick two agents"),
      el("p", "cmp-confidence", "Choose from the list above, or start with the leaders."));
    var top = el("button", "btn btn-primary btn-go", "Compare the top two");
    top.type = "button";
    top.addEventListener("click", function () {
      var run = state.run;
      board(state.category).then(function (rows) {
        if (run === state.run) setIds(topTwo(rows), "cmpAdd"); /* unless the visitor has moved on */
      }).catch(function (err) {
        if (run === state.run) AA.showError($("cmpStatus"), "The comparison could not be loaded. " + err.message, load);
      });
    });
    add(status, add(box, top));
  }

  /* agent ids, best Elo first; equal Elo falls back to the id, so the order never changes */
  function ranked(rows) {
    return Object.keys(rows).map(function (k) { return rows[k]; })
      .sort(function (a, b) { return b.elo - a.elo || a.agent_id - b.agent_id; })
      .map(function (r) { return r.agent_id; });
  }

  function topTwo(rows) { return ranked(rows).slice(0, 2); }

  /* each side's result word per battle, read from the battle itself; an unreadable one is skipped */
  function resultKinds(battles) {
    var kinds = {};
    return Promise.all(battles.map(function (item) {
      return get("/api/battles/" + item.id).then(function (detail) {
        var byLabel = {};
        item.participants.forEach(function (p) { byLabel[p.label] = p.agent_id; });
        kinds[item.id] = {};
        detail.participants.forEach(function (p) { kinds[item.id][byLabel[p.label]] = resultOf(p).kind; });
      }).catch(function () {});
    })).then(function () { return kinds; });
  }

  /* the opening pair: one with something to show side by side, or the top two when no pair has.
     The skeleton stays up until this is known, so the page never swaps one pair for another */
  function defaultPair(category) {
    return Promise.all([board(category), history(0, []).catch(function () { return []; })]).then(function (got) {
      var visible = got[1].filter(function (b) {
        return (category === "all" || b.task.category === category) &&
          b.participants.filter(function (p) { return p.agent_id != null; }).length >= 2;
      }).slice(0, DEFAULT_LOOKUPS);
      return resultKinds(visible).then(function (kinds) {
        return pickPair(ranked(got[0]), visible, kinds, category) || topTwo(got[0]);
      });
    });
  }

  function load() {
    var run = ++state.run;
    var status = $("cmpStatus");
    var body = $("cmpBody");
    if (state.ids.length < 2) {
      body.hidden = true;
      status.hidden = false;
      renderTooFew();
      return;
    }
    var category = state.category;
    body.classList.add("cmp-busy");
    Promise.all([board(category), get("/api/leaderboard/matrix?category=" + category)].concat(CATEGORIES.map(board))).then(function (got) {
      if (run !== state.run) return;
      var rows = state.ids.map(function (id) { return got[0][id]; });
      status.hidden = true;
      status.textContent = "";
      body.hidden = false;
      body.classList.remove("cmp-busy");
      renderAnswer(rows);
      renderScorecard(rows);
      renderCategories(got.slice(2));
      renderH2h(got[1]);
      loadSame(run);
    }).catch(function (err) {
      if (run !== state.run) return;
      body.hidden = true;
      status.hidden = false;
      AA.showError(status, "The comparison could not be loaded. " + err.message, load);
    });
  }

  /* the opening pair of the category on screen: one picked while it loads starts over, whether
     the old one's requests answer or fail */
  function openingPair() {
    var category = state.category;
    return defaultPair(category).then(function (ids) {
      return category === state.category ? ids : openingPair();
    }, function (err) {
      if (category === state.category) throw err;
      return openingPair();
    });
  }

  function start() {
    state.failed = false;
    Promise.all([AA.loadAgents(), board("all")]).then(function (got) {
      state.agents = got[0];
      var query = parseQuery(window.location.search, state.agents.map(function (a) { return a.id; }));
      state.choosing = !query.ids;
      var pick = query.ids ? Promise.resolve(query.ids) : openingPair();
      return pick.then(function (ids) {
        state.choosing = false;
        state.ids = ids;
        if (query.dropped) {
          $("cmpNote").textContent = "Some agents in the address were left out: unknown, repeated or more than four.";
          $("cmpNote").hidden = false;
        }
        writeAddress();
        renderPicker();
        load();
      });
    }).catch(function (err) {
      state.choosing = false;
      state.failed = true;
      AA.showError($("cmpStatus"), "The comparison could not be loaded. " + err.message, start);
    });
  }

  AA.chips.bind($("cmpCategories"), "data-category", function (category) {
    state.category = category;
    /* still loading: the choice is read when the agents arrive. After a failed load it is a retry */
    if (state.failed) return start();
    if (!state.agents.length || state.choosing) return;
    writeAddress();
    load();
  });
  /* the address is read before any click can land, and never again over a visitor's choice */
  state.category = parseQuery(window.location.search, []).category;
  AA.chips.press($("cmpCategories"), "data-category", state.category);
  $("cmpAdd").addEventListener("change", function (e) {
    if (e.target.value) setIds(state.ids.concat([Number(e.target.value)]), "cmpAdd");
  });
  start();
})();
