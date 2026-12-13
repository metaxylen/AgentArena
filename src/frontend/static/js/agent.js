/* AgentArena — agent card (agent.html, T-415)
   Reads GET /api/agents/<id> (profile, leaderboard row, per-category Elo, record per opponent,
   recent battles this visitor may see named) and the overall leaderboard for the Elo position. */
(function () {
  "use strict";

  var api = window.AgentArena;
  var page = document.getElementById("agentPage");
  if (!page) return;
  var agentId = Number(page.dataset.agentId);

  var int = new Intl.NumberFormat("en-US");
  var dec1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var usd4 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  var compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  var ns = "http://www.w3.org/2000/svg";

  var TOOL_LABELS = { python_exec: "Python", calculator: "Calculator", file_read: "File reader" };

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function pct(v) { return v == null ? "\u2013" : dec1.format(v) + "%"; }

  /* the same whisker as the leaderboard: track, 95% interval with caps, dot at the rating */
  function whisker(elo, lo, hi, domain, color, width) {
    var W = width || 120, H = 18, pad = 3;
    var x = function (v) { return pad + ((v - domain[0]) / (domain[1] - domain[0])) * (W - pad * 2); };
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(H));
    svg.setAttribute("class", "ci-whisker lb-whisker");
    svg.setAttribute("aria-hidden", "true");
    function line(x1, y1, x2, y2, cls) {
      var l = document.createElementNS(ns, "line");
      l.setAttribute("x1", String(x1)); l.setAttribute("y1", String(y1));
      l.setAttribute("x2", String(x2)); l.setAttribute("y2", String(y2));
      l.setAttribute("class", cls);
      svg.appendChild(l);
    }
    line(pad, H / 2, W - pad, H / 2, "ci-track");
    line(x(lo), H / 2, x(hi), H / 2, "ci-range");
    line(x(lo), H / 2 - 4, x(lo), H / 2 + 4, "ci-range");
    line(x(hi), H / 2 - 4, x(hi), H / 2 + 4, "ci-range");
    var dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(x(elo)));
    dot.setAttribute("cy", String(H / 2));
    dot.setAttribute("r", "3.5");
    dot.setAttribute("class", "ci-dot");
    dot.style.fill = color;
    svg.appendChild(dot);
    return svg;
  }

  function rateBar(rate) {
    var wrap = el("div", "lb-rate");
    var bar = el("span", "lb-rate-bar");
    bar.setAttribute("aria-hidden", "true");
    bar.style.setProperty("--p", String(Math.max(0, Math.min(100, rate || 0))));
    wrap.appendChild(bar);
    wrap.appendChild(document.createTextNode(pct(rate)));
    return wrap;
  }

  /* ---------- header and figures ---------- */

  function renderHead(card, position, total) {
    var a = card.agent;
    document.title = a.display_name + " \u2014 Agent card \u2014 AgentArena";
    var head = $("agentHead");
    head.style.setProperty("--chip", a.color);
    $("agentName").textContent = a.display_name;
    $("agentModel").textContent = (api.providerLabels[a.provider] || a.provider) + " \u00b7 " + a.model;

    var tags = $("agentTags");
    tags.textContent = "";
    var status = el("span", "aa-badge " + (a.enabled ? "ag-on" : "ag-off"), a.enabled ? "Enabled" : "Off");
    if (!a.enabled && a.disabled_reason) status.title = a.disabled_reason;
    tags.appendChild(status);
    a.tools.forEach(function (t) {
      var chip = el("span", "aa-badge aa-badge-neutral");
      var i = document.createElement("i");
      i.className = "bi bi-wrench";
      i.setAttribute("aria-hidden", "true");
      chip.appendChild(i);
      chip.appendChild(document.createTextNode(TOOL_LABELS[t] || t));
      tags.appendChild(chip);
    });
    if (!a.enabled && a.disabled_reason) tags.appendChild(el("span", "ag-off-reason", a.disabled_reason));

    $("agentPos").textContent = position ? "P" + position : "\u2013";
    $("agentPosOf").textContent = position ? "of " + total + " agents" : "";
  }

  function figure(label, value, sub, extra) {
    var li = el("li");
    li.appendChild(el("span", "ag-fig-label", label));
    var v = el("strong", "ag-fig-value font-mono tabular-nums", value);
    li.appendChild(v);
    if (extra) li.appendChild(extra);
    if (sub) li.appendChild(el("span", "ag-fig-sub font-mono tabular-nums", sub));
    return li;
  }

  function renderFigures(card) {
    var o = card.overall;
    var list = $("agentFigures");
    list.textContent = "";
    var lo = o.elo_ci_low, hi = o.elo_ci_high;
    var span = Math.max(40, hi - lo);
    var eloFig = figure("Elo", int.format(o.elo), "95% " + int.format(lo) + "\u2013" + int.format(hi),
      whisker(o.elo, lo, hi, [lo - span * 0.6, hi + span * 0.6], card.agent.color, 132));
    eloFig.classList.add("ag-fig-elo");
    list.appendChild(eloFig);
    var spread = o.rank_low === o.rank_high ? String(o.rank_low) : o.rank_low + "\u2013" + o.rank_high;
    list.appendChild(figure("Rank spread", spread, "places the interval allows"));
    list.appendChild(figure("Bradley-Terry", o.bt_rating == null ? "\u2013" : int.format(o.bt_rating), "fitted to every game"));
    list.appendChild(figure("Win rate", pct(o.win_rate), o.wins + "-" + o.losses + "-" + o.ties + " in " + int.format(o.battles)));
    list.appendChild(figure("Judge agreement", pct(o.judge_agreement), "votes that matched the judge"));
  }

  function renderAverages(card) {
    var o = card.overall;
    var dl = $("agentAverages");
    dl.textContent = "";
    [
      ["Final score", dec1.format(o.avg_score), "of 100"],
      ["Time", dec1.format(o.avg_duration_ms / 1000) + "s", "agent clock"],
      ["Cost", usd4.format(o.avg_cost_usd), "model tokens"],
      ["Score per dollar", o.quality_per_dollar == null ? "Free" : compact.format(o.quality_per_dollar), o.quality_per_dollar == null ? "no model cost" : "points per US dollar"],
      ["Steps per solve", o.steps_per_solve == null ? "\u2013" : dec1.format(o.steps_per_solve), o.steps_per_solve == null ? "no correct run yet" : "correct runs only"],
      ["Vote win rate", pct(o.vote_win_rate), "blind votes won"]
    ].forEach(function (s) {
      var div = el("div", "ag-stat");
      div.appendChild(el("dt", null, s[0]));
      var dd = el("dd", "font-mono tabular-nums", s[1]);
      dd.appendChild(el("span", "ag-stat-sub", s[2]));
      div.appendChild(dd);
      dl.appendChild(div);
    });
  }

  function renderCategories(card) {
    var body = $("agentCategories");
    body.textContent = "";
    var rows = card.categories;
    var lo = Math.min.apply(null, rows.map(function (c) { return c.elo_ci_low; }));
    var hi = Math.max.apply(null, rows.map(function (c) { return c.elo_ci_high; }));
    var domain = [lo - 12, hi + 12];
    rows.forEach(function (c) {
      var tr = el("tr");
      var name = api.categoryLabels[c.category] || c.category;
      var tdName = el("td");
      var link = el("a", "ag-cat-link", name);
      link.href = "/leaderboard?category=" + encodeURIComponent(c.category);
      tdName.appendChild(link);
      tr.appendChild(tdName);
      var tdElo = el("td", "lb-num");
      var wrap = el("div", "lb-elo-wrap");
      wrap.appendChild(whisker(c.elo, c.elo_ci_low, c.elo_ci_high, domain, card.agent.color, 92));
      wrap.appendChild(el("span", "lb-elo font-mono tabular-nums", int.format(c.elo)));
      tdElo.appendChild(wrap);
      tdElo.appendChild(el("span", "visually-hidden", ", 95% interval " + c.elo_ci_low + " to " + c.elo_ci_high));
      tdElo.title = "95% interval " + int.format(c.elo_ci_low) + " \u2013 " + int.format(c.elo_ci_high);
      tr.appendChild(tdElo);
      tr.appendChild(el("td", "lb-num font-mono tabular-nums", int.format(c.battles)));
      var tdWin = el("td", "lb-num font-mono tabular-nums");
      tdWin.appendChild(rateBar(c.win_rate));
      tr.appendChild(tdWin);
      body.appendChild(tr);
    });
  }

  function renderOpponents(card) {
    var list = $("agentOpponents");
    list.textContent = "";
    if (!card.opponents.length) {
      api.showEmpty(list, "No head-to-head votes yet.", { href: "/arena", label: "Start a battle" });
      return;
    }
    card.opponents.forEach(function (o) {
      var li = el("li", "ag-opp");
      li.style.setProperty("--chip", o.color);
      var link = el("a", "ag-opp-name", o.display_name);
      link.href = "/agents/" + o.agent_id;
      li.appendChild(link);
      li.appendChild(el("span", "ag-opp-rec font-mono tabular-nums", o.wins + "-" + o.losses + "-" + o.ties));
      var meter = el("span", "ag-opp-meter");
      meter.setAttribute("aria-hidden", "true");
      meter.style.setProperty("--p", String(o.win_rate == null ? 0 : o.win_rate));
      if (o.win_rate != null && o.win_rate >= 50) meter.classList.add("is-ahead");
      li.appendChild(meter);
      li.appendChild(el("span", "ag-opp-rate font-mono tabular-nums", pct(o.win_rate)));
      li.title = card.agent.display_name + " vs " + o.display_name + ": " + o.wins + " wins, " + o.losses + " losses, " + o.ties + " ties";
      list.appendChild(li);
    });
  }

  /* place of this agent in one battle: 1 = best final score */
  function placeIn(battle, mine) {
    var scores = battle.participants.map(function (p) { return p.final_score == null ? -1 : p.final_score; });
    var better = scores.filter(function (s) { return s > (mine.final_score == null ? -1 : mine.final_score); }).length;
    return better + 1;
  }

  function renderRecent(card) {
    var list = $("agentRecent");
    list.textContent = "";
    if (!card.recent_battles.length) {
      api.showEmpty(list, "Blind battles stay hidden here until you vote on them. Vote on a battle with this agent, or run one side by side, and it shows up.",
        { href: "/arena", label: "Start a battle" });
      return;
    }
    card.recent_battles.forEach(function (b) {
      var mine = b.participants.filter(function (p) { return p.agent_id === card.agent.id; })[0];
      var li = el("li");
      var a = el("a", "ag-battle");
      a.href = "/battle/" + b.id;
      var lane = el("span", "lane-tag lane-" + (mine ? mine.label.toLowerCase() : "a"), mine ? mine.label : "?");
      lane.setAttribute("aria-hidden", "true");
      a.appendChild(lane);
      var main = el("span", "ag-battle-main");
      main.appendChild(el("span", "ag-battle-title", b.task.title));
      var others = b.participants.filter(function (p) { return p !== mine; }).map(function (p) { return p.display_name || "Agent " + p.label; });
      main.appendChild(el("span", "ag-battle-sub", "#" + b.id + " \u00b7 " + (api.categoryLabels[b.task.category] || b.task.category) +
        " \u00b7 vs " + others.join(", ") + " \u00b7 " + api.timeAgo(b.created_at)));
      a.appendChild(main);
      var res = el("span", "ag-battle-res");
      if (mine && b.winner_label === mine.label) {
        res.classList.add("is-win");
        res.textContent = "Judge's pick";
      } else if (mine) {
        res.textContent = "P" + placeIn(b, mine) + " of " + b.participants.length;
      }
      a.appendChild(res);
      a.appendChild(el("span", "ag-battle-score font-mono tabular-nums", mine && mine.final_score != null ? dec1.format(mine.final_score) : "\u2013"));
      var arrow = document.createElement("i");
      arrow.className = "bi bi-chevron-right ag-battle-go";
      arrow.setAttribute("aria-hidden", "true");
      a.appendChild(arrow);
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  /* ---------- S-09: this agent's Elo over time, the rest of the board as ghosts ---------- */

  var historySlug = null;
  var historyCategory = "all";

  function renderHistory() {
    var box = $("agentEloChart");
    if (!box || !historySlug) return;
    api.showLoading(box, "Loading the Elo history\u2026");
    var category = historyCategory;
    api.eloHistory.load(category).then(function (data) {
      if (category !== historyCategory) return;
      api.eloHistory.chart(box, data, { focus: historySlug, height: 260 });
      var me = data.agents.filter(function (a) { return a.slug === historySlug; })[0];
      var note = $("agentEloNote");
      if (note && me) {
        var peak = Math.max.apply(null, me.points.map(function (p) { return p.elo; }));
        var votes = me.points.filter(function (p) { return !p.seed; }).length;
        note.textContent = "Peak " + int.format(peak) + " \u00b7 " + votes + (votes === 1 ? " vote" : " votes") + " on this board";
      }
    }).catch(function () {
      api.showError(box, "The Elo history could not be loaded.", renderHistory);
    });
  }

  function setupHistory(slug) {
    var first = historySlug == null;
    historySlug = slug;
    renderHistory();
    if (!first) return;
    var tabs = $("agentEloTabs");
    if (tabs) {
      tabs.addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-category]");
        if (!btn) return;
        historyCategory = btn.dataset.category;
        tabs.querySelectorAll("button[data-category]").forEach(function (b) {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-pressed", b === btn ? "true" : "false");
        });
        renderHistory();
      });
    }
    api.eloHistory.onTheme(renderHistory);
    var box = $("agentEloChart");
    if (box && window.ResizeObserver) {
      var lastWidth = box.clientWidth;
      new ResizeObserver(function () {
        if (Math.abs(box.clientWidth - lastWidth) < 2) return;
        lastWidth = box.clientWidth;
        renderHistory();
      }).observe(box);
    }
  }

  function load() {
    var box = $("agentState");
    box.hidden = true;
    box.textContent = "";
    /* R-05: the loading line sits in the figures strip, which keeps its height, so nothing
       below moves when the card arrives; only an error takes its own row above it */
    var figures = $("agentFigures");
    api.showLoading(figures, "Loading the agent card\u2026");
    if (figures.firstChild) figures.firstChild.className = "ag-fig-loading";
    Promise.all([api.fetchJson("/api/agents/" + agentId), api.loadLeaderboard("all")]).then(function (d) {
      var card = d[0];
      var rows = d[1];
      var position = 0;
      rows.forEach(function (r, i) { if (r.agentId === agentId) position = i + 1; });
      renderHead(card, position, rows.length);
      renderFigures(card);
      renderCategories(card);
      renderAverages(card);
      renderOpponents(card);
      renderRecent(card);
      setupHistory(card.agent.slug);
    }).catch(function (err) {
      figures.textContent = "";
      box.hidden = false;
      api.showError(box, "The agent card could not be loaded. " + err.message, load);
    });
  }

  load();
})();
