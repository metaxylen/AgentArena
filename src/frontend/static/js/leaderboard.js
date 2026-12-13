/* AgentArena — leaderboard (leaderboard.html)
   A timing tower sorted by the chosen ranking (Elo, Bradley-Terry, score per dollar or steps per
   solve, T-415), with the 95% Elo interval as a whisker and the rank spread (T-413), a bar chart
   that follows the same ranking, and the head-to-head win matrix as a heat map table (T-415). */
(function () {
  "use strict";

  /* rows of the current category and ranking, from /api/leaderboard (fresh after every vote) */
  let currentRows = [];
  let arenaReference = null;

  /* Intl formatters instead of toFixed, so separators follow the locale (1,642 not 1642) */
  const int = new Intl.NumberFormat("en-US");
  const dec1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const usd4 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

  const ns = "http://www.w3.org/2000/svg";

  /* T-415: what each ranking shows. `value` reads the row, `fmt` writes it, `lowFirst` when fewer is better */
  const RANKINGS = {
    elo: {
      label: "Elo", head: null, chart: "Elo, side by side", note: "Bars start at 1,200 Elo \u00b7 whisker: 95% interval",
      value: function (r) { return r.elo; }, fmt: function (v) { return int.format(v); }, base: 1200
    },
    bt: {
      label: "Bradley-Terry", head: "BT", chart: "Bradley-Terry rating", note: "Bars start at 1,200 \u00b7 fitted to every game at once",
      value: function (r) { return r.bt; }, fmt: function (v) { return int.format(v); }, base: 1200
    },
    quality_per_dollar: {
      label: "Score per dollar", head: "Score / $", chart: "Final score per dollar", note: "Free agents first, then score per US dollar",
      value: function (r) { return r.qpd; }, fmt: function (v) { return compact.format(v); }, base: 0
    },
    steps_per_solve: {
      label: "Steps per solve", head: "Steps / solve", chart: "Steps per correct answer", note: "Fewer is better \u00b7 agents without a solve last",
      value: function (r) { return r.steps; }, fmt: function (v) { return dec1.format(v); }, base: 0, lowFirst: true
    }
  };

  const state = {
    category: "all",
    rankBy: "elo",
    sortKey: "rank",
    sortDir: "asc"
  };

  function ranking() { return RANKINGS[state.rankBy]; }

  /* null sorts last in either direction */
  function cmpNullable(va, vb, dir) {
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return dir === "asc" ? va - vb : vb - va;
  }

  function getSortedRows() {
    const rows = currentRows.slice();
    rows.sort(function (a, b) {
      const key = state.sortKey;
      if (key === "name") {
        return state.sortDir === "asc" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      }
      if (key === "rank") return state.sortDir === "asc" ? a.pos - b.pos : b.pos - a.pos;
      if (key === "metric") {
        /* free agents (no score per dollar) lead that ranking, so its own order is the best "high first" */
        if (state.rankBy === "quality_per_dollar") return state.sortDir === "desc" ? a.pos - b.pos : b.pos - a.pos;
        return cmpNullable(ranking().value(a), ranking().value(b), state.sortDir);
      }
      return cmpNullable(a[key], b[key], state.sortDir);
    });
    return rows;
  }

  function updateHeaderSortIndicators() {
    const headers = document.querySelectorAll("#leaderboardTable thead th[data-sort]");
    headers.forEach(function (th) {
      const key = th.dataset.sort;
      const icon = th.querySelector("i");
      if (key === state.sortKey) {
        th.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
        if (icon) icon.className = state.sortDir === "asc" ? "bi bi-caret-up-fill" : "bi bi-caret-down-fill";
      } else {
        th.setAttribute("aria-sort", "none");
        if (icon) icon.className = "bi bi-arrow-down-up text-muted-custom";
      }
    });
  }

  /* T-508: places moved since the last visit, per category and ranking, kept in localStorage */
  const MOVES_KEY = "aa-lb-ranks";
  const baseRanks = {};

  function boardKey() { return state.rankBy === "elo" ? state.category : state.category + ":" + state.rankBy; }

  function readRanks() {
    try { return JSON.parse(localStorage.getItem(MOVES_KEY) || "{}") || {}; } catch (e) { return {}; }
  }

  function rememberRanks(byPos) {
    const all = readRanks();
    const ranks = {};
    byPos.forEach(function (r) { ranks[r.id] = r.pos; });
    all[boardKey()] = ranks;
    try { localStorage.setItem(MOVES_KEY, JSON.stringify(all)); } catch (e) { /* private mode: no arrows */ }
  }

  function moveCell(prev, rank) {
    const span = document.createElement("span");
    if (!prev) {
      span.className = "move move-same";
      span.textContent = "\u2013";
      span.title = "No earlier position on this device";
      return span;
    }
    const d = prev - rank;
    span.className = "move " + (d > 0 ? "move-up" : d < 0 ? "move-down" : "move-same");
    span.textContent = d > 0 ? "\u25b2" + d : d < 0 ? "\u25bc" + (-d) : "\u2013";
    span.title = d > 0 ? "Up " + d + " since your last visit" : d < 0 ? "Down " + (-d) + " since your last visit" : "Same place as your last visit";
    const sr = document.createElement("span");
    sr.className = "visually-hidden";
    sr.textContent = d > 0 ? " (up " + d + ")" : d < 0 ? " (down " + (-d) + ")" : "";
    span.appendChild(sr);
    return span;
  }

  function td(className, text) {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    if (text != null) cell.textContent = text;
    return cell;
  }

  /* ---------- T-413: interval whisker and rank spread ---------- */

  /* x position of value v on a track `width` px wide whose ends (inside `pad`) are lo and hi */
  function scaleX(v, lo, hi, width, pad) {
    if (hi <= lo) return width / 2;
    return pad + ((v - lo) / (hi - lo)) * (width - pad * 2);
  }

  /* one shared scale for every whisker in the table, so the lines compare across rows */
  function whiskerDomain(rows) {
    const lows = rows.map(function (r) { return r.eloLow != null ? r.eloLow : r.elo; });
    const highs = rows.map(function (r) { return r.eloHigh != null ? r.eloHigh : r.elo; });
    const lo = Math.min.apply(null, lows);
    const hi = Math.max.apply(null, highs);
    const pad = Math.max(10, (hi - lo) * 0.04);
    return [lo - pad, hi + pad];
  }

  function whisker(row, domain) {
    const W = 92, H = 18, pad = 3;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(H));
    svg.setAttribute("class", "ci-whisker lb-whisker");
    svg.setAttribute("aria-hidden", "true");
    const x = function (v) { return scaleX(v, domain[0], domain[1], W, pad); };
    function line(x1, y1, x2, y2, cls) {
      const l = document.createElementNS(ns, "line");
      l.setAttribute("x1", String(x1)); l.setAttribute("y1", String(y1));
      l.setAttribute("x2", String(x2)); l.setAttribute("y2", String(y2));
      l.setAttribute("class", cls);
      svg.appendChild(l);
    }
    line(pad, H / 2, W - pad, H / 2, "ci-track");
    const lo = row.eloLow != null ? row.eloLow : row.elo;
    const hi = row.eloHigh != null ? row.eloHigh : row.elo;
    line(x(lo), H / 2, x(hi), H / 2, "ci-range");
    line(x(lo), H / 2 - 4, x(lo), H / 2 + 4, "ci-range");
    line(x(hi), H / 2 - 4, x(hi), H / 2 + 4, "ci-range");
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(x(row.elo)));
    dot.setAttribute("cy", String(H / 2));
    dot.setAttribute("r", "3.5");
    dot.setAttribute("class", "ci-dot");
    dot.style.fill = row.color;
    svg.appendChild(dot);
    return svg;
  }

  function spreadText(row) {
    if (row.rankLow == null || row.rankHigh == null) return "\u2013";
    return row.rankLow === row.rankHigh ? String(row.rankLow) : row.rankLow + "\u2013" + row.rankHigh;
  }

  /* ---------- table ---------- */

  function metricCell(row) {
    const r = ranking();
    const cell = td("lb-num lb-metric font-mono tabular-nums");
    const v = r.value(row);
    if (state.rankBy === "quality_per_dollar" && v == null) {
      const free = document.createElement("span");
      free.className = "aa-badge lb-free";
      free.textContent = "Free";
      free.title = "No model cost, ranked by average score";
      cell.appendChild(free);
    } else if (v == null) {
      cell.textContent = "\u2013";
      if (state.rankBy === "steps_per_solve") cell.title = "No correct run yet";
    } else {
      cell.textContent = r.fmt(v);
      if (state.rankBy === "quality_per_dollar") cell.title = int.format(Math.round(v)) + " points per US dollar";
    }
    return cell;
  }

  function gapText(row, leader) {
    if (row === leader) return "Leader";
    const r = ranking();
    const v = r.value(row), lv = r.value(leader);
    if (v == null || lv == null) return "\u2013";
    const d = Math.abs(v - lv);
    const sign = r.lowFirst ? "+" : "\u2212";
    return sign + (state.rankBy === "steps_per_solve" ? dec1.format(d) : int.format(Math.round(d)));
  }

  function agentLink(row) {
    const a = document.createElement("a");
    a.className = "lb-agent-name";
    a.href = "/agents/" + row.agentId;
    a.textContent = row.name;
    a.title = "Open the agent card";
    return a;
  }

  function renderTable(rows) {
    const tbody = document.getElementById("leaderboardBody");
    if (!tbody) return;
    tbody.textContent = "";

    /* Pos is the server's order for this ranking, not the row position: sorting by name must not renumber */
    const byPos = currentRows.slice().sort(function (a, b) { return a.pos - b.pos; });
    const leader = byPos[0];
    const domain = whiskerDomain(currentRows);
    const showMetric = state.rankBy !== "elo";
    /* compare with the places saved on the previous page view, read once per board, so
       re-sorting the table on this view does not reset the arrows */
    if (!(boardKey() in baseRanks)) baseRanks[boardKey()] = readRanks()[boardKey()] || {};
    const before = baseRanks[boardKey()];

    rows.forEach(function (row) {
      const tr = document.createElement("tr");
      const rankNum = row.pos;
      if (rankNum === 1) tr.className = "lb-leader";

      const tdRank = td("lb-pos");
      const posWrap = document.createElement("div");
      posWrap.className = "lb-pos-wrap";
      const rankBadge = document.createElement("span");
      rankBadge.className = "lb-rank-badge tabular-nums" + (rankNum <= 3 ? " lb-rank-" + rankNum : "");
      rankBadge.textContent = String(rankNum);
      posWrap.appendChild(rankBadge);
      posWrap.appendChild(moveCell(before[row.id], rankNum));
      tdRank.appendChild(posWrap);

      const tdAgent = td("lb-agent-cell");
      tdAgent.style.setProperty("--chip", row.color);
      const agentWrap = document.createElement("div");
      agentWrap.className = "lb-agent";
      const text = document.createElement("div");
      text.className = "lb-agent-text";
      text.appendChild(agentLink(row));
      const provBadge = document.createElement("span");
      provBadge.className = "lb-agent-sub";
      provBadge.textContent = row.provider;
      text.appendChild(provBadge);
      agentWrap.appendChild(text);

      /* Same model family present in the public Arena text leaderboard: show its Arena score (reference only) */
      const ref = arenaReference;
      const match = ref && ref.matches && ref.matches[row.id];
      if (match) {
        const chip = document.createElement("span");
        chip.className = "aa-badge aa-badge-arena font-mono tabular-nums";
        chip.textContent = "Arena " + int.format(Math.round(match.score));
        chip.title = match.model + ", Arena " + match.board + " score, rank " + match.rank + " (snapshot " + ref.dates.text + ")";
        agentWrap.appendChild(chip);
      }
      tdAgent.appendChild(agentWrap);

      tr.appendChild(tdRank);
      tr.appendChild(tdAgent);

      const tdSpread = td("lb-num lb-spread font-mono tabular-nums", spreadText(row));
      if (row.rankLow != null) {
        tdSpread.title = row.rankLow === row.rankHigh ? "Place " + row.rankLow + " whatever the intervals"
          : "Could place anywhere from " + row.rankLow + " to " + row.rankHigh + " given the intervals";
      }
      tr.appendChild(tdSpread);

      const tdElo = td("lb-num lb-elo-cell");
      const eloWrap = document.createElement("div");
      eloWrap.className = "lb-elo-wrap";
      eloWrap.appendChild(whisker(row, domain));
      const eloNum = document.createElement("span");
      eloNum.className = "lb-elo font-mono tabular-nums";
      eloNum.textContent = int.format(row.elo);
      eloWrap.appendChild(eloNum);
      tdElo.appendChild(eloWrap);
      if (row.eloLow != null) {
        const sr = document.createElement("span");
        sr.className = "visually-hidden";
        sr.textContent = ", 95% interval " + int.format(row.eloLow) + " to " + int.format(row.eloHigh);
        tdElo.appendChild(sr);
        tdElo.title = "95% interval " + int.format(row.eloLow) + " \u2013 " + int.format(row.eloHigh);
      }
      tr.appendChild(tdElo);

      if (showMetric) tr.appendChild(metricCell(row));
      tr.appendChild(td("lb-num lb-gap font-mono tabular-nums", gapText(row, leader)));

      const tdBattles = td("lb-num font-mono tabular-nums");
      const bWrap = document.createElement("div");
      bWrap.className = "lb-stack";
      bWrap.appendChild(document.createTextNode(int.format(row.battles)));
      const wlt = document.createElement("span");
      wlt.className = "lb-stack-sub";
      wlt.textContent = row.wins + "-" + row.losses + "-" + row.ties;
      wlt.title = "Wins, losses, ties";
      bWrap.appendChild(wlt);
      tdBattles.appendChild(bWrap);
      tr.appendChild(tdBattles);

      const tdWin = td("lb-num font-mono tabular-nums");
      const winWrap = document.createElement("div");
      winWrap.className = "lb-rate";
      const winBar = document.createElement("span");
      winBar.className = "lb-rate-bar";
      winBar.setAttribute("aria-hidden", "true");
      winBar.style.setProperty("--p", String(Math.max(0, Math.min(100, row.winRate))));
      winWrap.appendChild(winBar);
      winWrap.appendChild(document.createTextNode(dec1.format(row.winRate) + "%"));
      tdWin.appendChild(winWrap);
      tr.appendChild(tdWin);

      tr.appendChild(td("lb-num font-mono tabular-nums", dec1.format(row.avgScore)));
      tr.appendChild(td("lb-num font-mono tabular-nums", dec1.format(row.avgTime) + "s"));
      tr.appendChild(td("lb-num font-mono tabular-nums", usd4.format(row.avgCost)));
      tr.appendChild(td("lb-num font-mono tabular-nums", dec1.format(row.voteWinRate) + "%"));
      tr.appendChild(td("lb-num font-mono tabular-nums", row.agreement == null ? "\u2013" : dec1.format(row.agreement) + "%"));

      tbody.appendChild(tr);
    });

    rememberRanks(byPos);
    const meta = document.getElementById("lbMeta");
    if (meta) {
      const battles = currentRows.reduce(function (n, r) { return n + r.battles; }, 0);
      meta.textContent = currentRows.length + " agents \u00b7 " + int.format(battles) + " agent battles \u00b7 " +
        (window.AgentArena.categoryLabels[state.category] || "All");
    }
  }

  function syncMetricHead() {
    const head = document.getElementById("metricHead");
    const text = document.getElementById("metricHeadText");
    const r = ranking();
    if (head) head.hidden = !r.head;
    if (text && r.head) text.textContent = r.head;
    const chartHeading = document.getElementById("chartHeading");
    if (chartHeading) chartHeading.textContent = r.chart;
    const note = document.getElementById("chartNote");
    if (note) note.textContent = r.note;
  }

  /* ---------- chart: follows the ranking; Elo bars carry the interval ---------- */
  var lastRows = [];

  function renderEloChart(rows, animate) {
    lastRows = rows;
    const container = document.getElementById("eloChartContainer");
    if (!container) return;
    container.textContent = "";
    if (!rows.length) return;

    const r = ranking();
    const width = Math.max(260, Math.floor(container.clientWidth));
    const stacked = width < 560;
    const rowHeight = stacked ? 46 : 30;
    const labelWidth = stacked ? 0 : 130;
    const valueWidth = 56;
    const barX = labelWidth;
    const chartWidth = width - labelWidth - valueWidth - 8;
    const barH = stacked ? 12 : 14;
    const height = rows.length * rowHeight + 4;

    const values = rows.map(function (row) { return r.value(row); }).filter(function (v) { return v != null; });
    const highs = state.rankBy === "elo" ? rows.map(function (row) { return row.eloHigh != null ? row.eloHigh : row.elo; }) : values;
    const minV = r.base;
    let maxV = values.length ? Math.max.apply(null, highs) : 1;
    maxV = r.base ? Math.max(1700, maxV + 20) : (maxV * 1.08 || 1);
    const x = function (v) { return barX + Math.max(0, Math.min(1, (v - minV) / (maxV - minV))) * chartWidth; };

    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("class", "elo-chart-svg" + (animate ? " is-animating" : ""));
    svg.setAttribute("role", "img");
    /* the text alternative always reads in ranking order, whatever the table's sort */
    const byPos = rows.slice().sort(function (a, b) { return a.pos - b.pos; });
    svg.setAttribute("aria-label", "Bar chart of " + r.label + ", " + (window.AgentArena.categoryLabels[state.category] || "All") +
      " category, in ranking order: " + byPos.map(function (row) {
        const v = r.value(row);
        return row.name + " " + (v == null ? (state.rankBy === "quality_per_dollar" ? "free" : "none") : r.fmt(v));
      }).join(", "));

    rows.forEach(function (row, idx) {
      const y = idx * rowHeight;
      const barY = stacked ? y + 22 : y + (rowHeight - barH) / 2;
      const v = r.value(row);

      const label = document.createElementNS(ns, "text");
      label.setAttribute("x", "0");
      label.setAttribute("y", String(stacked ? y + 14 : y + rowHeight / 2 + 4.5));
      label.setAttribute("class", "elo-label");
      label.setAttribute("font-size", "13");
      label.setAttribute("font-weight", "600");
      label.textContent = row.name;
      svg.appendChild(label);

      const bgBar = document.createElementNS(ns, "rect");
      bgBar.setAttribute("x", String(barX));
      bgBar.setAttribute("y", String(barY));
      bgBar.setAttribute("width", String(chartWidth));
      bgBar.setAttribute("height", String(barH));
      bgBar.setAttribute("rx", "2");
      bgBar.setAttribute("class", "elo-track");
      svg.appendChild(bgBar);

      const free = v == null && state.rankBy === "quality_per_dollar";
      if (v != null || free) {
        const barW = free ? chartWidth : Math.max(Math.round(chartWidth * 0.03), Math.round(x(v) - barX));
        const bar = document.createElementNS(ns, "rect");
        bar.setAttribute("class", "elo-bar" + (free ? " is-free" : ""));
        bar.setAttribute("x", String(barX));
        bar.setAttribute("y", String(barY));
        bar.setAttribute("width", String(barW));
        bar.setAttribute("height", String(barH));
        bar.setAttribute("rx", "2");
        bar.setAttribute("fill", row.color);
        bar.style.animationDelay = (idx * 45) + "ms";
        svg.appendChild(bar);
      }

      /* the 95% interval drawn over the end of the Elo bar */
      if (state.rankBy === "elo" && row.eloLow != null) {
        const cy = barY + barH / 2;
        const lo = x(row.eloLow), hi = x(row.eloHigh);
        [[lo, cy, hi, cy], [lo, cy - 6, lo, cy + 6], [hi, cy - 6, hi, cy + 6]].forEach(function (c) {
          const l = document.createElementNS(ns, "line");
          l.setAttribute("x1", String(c[0])); l.setAttribute("y1", String(c[1]));
          l.setAttribute("x2", String(c[2])); l.setAttribute("y2", String(c[3]));
          l.setAttribute("class", "elo-ci");
          svg.appendChild(l);
        });
      }

      const val = document.createElementNS(ns, "text");
      val.setAttribute("x", String(barX + chartWidth + 8));
      val.setAttribute("y", String(barY + barH / 2 + 4.5));
      val.setAttribute("class", "elo-value");
      val.setAttribute("font-size", "13");
      val.setAttribute("font-weight", "700");
      val.textContent = free ? "Free" : v == null ? "\u2013" : r.fmt(v);
      svg.appendChild(val);
    });

    container.appendChild(svg);
  }

  /* ---------- T-415: head-to-head win matrix, a real table whose cells are shaded by win rate ---------- */

  /* win rate 0..100 -> {tone: "win" | "loss", strength 0..1 = distance from 50%}; null when never met */
  function heatTone(rate) {
    if (rate == null) return null;
    return { tone: rate >= 50 ? "win" : "loss", strength: Math.min(1, Math.abs(rate - 50) / 50) };
  }

  function shortName(name) {
    return name.length > 12 ? name.slice(0, 11) + "\u2026" : name;
  }

  function renderMatrix(data) {
    const wrap = document.getElementById("matrixWrap");
    if (!wrap) return;
    wrap.textContent = "";
    const agents = data.agents || [];
    const anyGame = (data.cells || []).some(function (row) { return row.some(function (c) { return c && c.games; }); });
    if (!agents.length || !anyGame) {
      window.AgentArena.showEmpty(wrap, "No head-to-head votes in this category yet.", { href: "/arena", label: "Start a battle" });
      return;
    }

    const table = document.createElement("table");
    table.className = "matrix";
    const caption = document.createElement("caption");
    caption.className = "visually-hidden";
    caption.textContent = "Win rate of each row agent against each column agent in human votes, " +
      (window.AgentArena.categoryLabels[state.category] || "All") + " category. Ties count half.";
    table.appendChild(caption);

    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    const corner = document.createElement("td");
    corner.className = "matrix-corner aa-label";
    corner.textContent = "Row vs column";
    hr.appendChild(corner);
    agents.forEach(function (a) {
      const th = document.createElement("th");
      th.scope = "col";
      th.className = "matrix-col";
      th.style.setProperty("--chip", a.color);
      th.title = a.display_name;
      const s = document.createElement("span");
      s.textContent = shortName(a.display_name);
      th.appendChild(s);
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    agents.forEach(function (a, i) {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.scope = "row";
      th.className = "matrix-row";
      th.style.setProperty("--chip", a.color);
      const link = document.createElement("a");
      link.href = "/agents/" + a.agent_id;
      link.textContent = a.display_name;
      th.appendChild(link);
      tr.appendChild(th);
      agents.forEach(function (b, j) {
        const c = data.cells[i][j];
        const cell = document.createElement("td");
        if (i === j) {
          cell.className = "matrix-cell is-self";
          cell.appendChild(visuallyHidden("same agent"));
        } else if (!c || !c.games) {
          cell.className = "matrix-cell is-none";
          cell.title = a.display_name + " never met " + b.display_name + " in a vote";
          cell.appendChild(visuallyHidden("never met"));
        } else {
          const tone = heatTone(c.win_rate);
          const shade = Math.round(16 + tone.strength * 74);
          cell.className = "matrix-cell is-" + tone.tone + (tone.tone === "win" && shade >= 60 ? " is-strong" : "");
          cell.style.setProperty("--s", String(shade));
          const pct = document.createElement("span");
          pct.className = "matrix-pct";
          pct.textContent = Math.round(c.win_rate) + "%";
          cell.appendChild(pct);
          const rec = document.createElement("span");
          rec.className = "matrix-rec";
          rec.textContent = c.wins + "-" + c.losses + "-" + c.ties;
          cell.appendChild(rec);
          cell.title = a.display_name + " vs " + b.display_name + ": " + c.wins + " wins, " + c.losses + " losses, " +
            c.ties + " ties (" + dec1.format(c.win_rate) + "%)";
        }
        tr.appendChild(cell);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
  }

  function visuallyHidden(text) {
    const s = document.createElement("span");
    s.className = "visually-hidden";
    s.textContent = text;
    return s;
  }

  function loadMatrix() {
    const wrap = document.getElementById("matrixWrap");
    window.AgentArena.showLoading(wrap, "Loading the matrix\u2026");
    return window.AgentArena.fetchJson("/api/leaderboard/matrix?category=" + encodeURIComponent(state.category))
      .then(renderMatrix)
      .catch(function () { window.AgentArena.showError(wrap, "The win matrix could not be loaded.", loadMatrix); });
  }

  /* ---------- loading ---------- */

  function loadRows() {
    const body = document.getElementById("leaderboardBody");
    const chart = document.getElementById("eloChartContainer");
    window.AgentArena.showLoading(body, "Loading the leaderboard\u2026");
    window.AgentArena.showLoading(chart, "Loading the chart\u2026");
    return window.AgentArena.loadLeaderboard(state.category, state.rankBy).then(function (rows) {
      rows.forEach(function (row, i) { row.pos = i + 1; });
      currentRows = rows;
      renderAll();
    }).catch(function () {
      window.AgentArena.showError(body, "The leaderboard could not be loaded.", loadRows);
      if (chart) chart.textContent = "";
    });
  }

  function renderAll() {
    syncMetricHead();
    const rows = getSortedRows();
    if (!rows.length) {
      const empty = { href: "/arena", label: "Start a battle" };
      window.AgentArena.showEmpty(document.getElementById("leaderboardBody"),
        "No votes in this category yet. Battle a task from it and vote to put agents on the board.", empty);
      const chart = document.getElementById("eloChartContainer");
      if (chart) chart.textContent = "";
      return;
    }
    updateHeaderSortIndicators();
    renderTable(rows);
    renderEloChart(rows, true);
  }

  function pressOne(group, btn, attr) {
    group.querySelectorAll("button[" + attr + "]").forEach(function (b) {
      const active = b === btn;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  /* ?category= and ?rank_by= keep the view in the address, so a link opens the same board */
  function syncUrl() {
    const q = new URLSearchParams(window.location.search);
    if (state.category === "all") q.delete("category"); else q.set("category", state.category);
    if (state.rankBy === "elo") q.delete("rank_by"); else q.set("rank_by", state.rankBy);
    const s = q.toString();
    history.replaceState(null, "", window.location.pathname + (s ? "?" + s : "") + window.location.hash);
  }

  document.addEventListener("DOMContentLoaded", function () {
    const params = new URLSearchParams(window.location.search);
    const tabs = document.getElementById("leaderboardTabs");
    const rankTabs = document.getElementById("rankByTabs");

    const cat = params.get("category");
    const catBtn = tabs && cat ? tabs.querySelector('button[data-category="' + cat + '"]') : null;
    if (catBtn) {
      state.category = cat;
      pressOne(tabs, catBtn, "data-category");
    }
    const rb = params.get("rank_by");
    if (rankTabs && rb && Object.prototype.hasOwnProperty.call(RANKINGS, rb)) {
      state.rankBy = rb;
      pressOne(rankTabs, rankTabs.querySelector('button[data-rank="' + rb + '"]'), "data-rank");
    }

    if (tabs) {
      tabs.addEventListener("click", function (e) {
        const btn = e.target.closest("button[data-category]");
        if (!btn) return;
        state.category = btn.dataset.category;
        pressOne(tabs, btn, "data-category");
        syncUrl();
        loadRows();
        loadMatrix();
      });
    }

    if (rankTabs) {
      rankTabs.addEventListener("click", function (e) {
        const btn = e.target.closest("button[data-rank]");
        if (!btn || !Object.prototype.hasOwnProperty.call(RANKINGS, btn.dataset.rank)) return;
        state.rankBy = btn.dataset.rank;
        /* a new ranking starts in its own order */
        state.sortKey = "rank";
        state.sortDir = "asc";
        pressOne(rankTabs, btn, "data-rank");
        syncUrl();
        loadRows();
      });
    }

    const headers = document.querySelectorAll("#leaderboardTable thead th[data-sort]");
    headers.forEach(function (th) {
      const btn = th.querySelector("button");
      if (!btn) return;
      btn.addEventListener("click", function () {
        const key = th.dataset.sort;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "name" || key === "rank" || key === "avgTime" || key === "avgCost" ||
            (key === "metric" && ranking().lowFirst) ? "asc" : "desc";
        }
        renderAll();
      });
    });

    /* the Arena reference file is only needed for the small "Arena: 1,417" chips next to our agents */
    window.AgentArena.fetchJson("/api/arena-reference").then(function (ref) { arenaReference = ref; }).catch(function () {}).then(loadRows);
    loadMatrix();

    var chartBox = document.getElementById("eloChartContainer");
    if (chartBox && window.ResizeObserver) {
      var lastWidth = chartBox.clientWidth;
      new ResizeObserver(function () {
        var w = chartBox.clientWidth;
        if (Math.abs(w - lastWidth) < 2) return;
        lastWidth = w;
        renderEloChart(lastRows, false);
      }).observe(chartBox);
    }
  });
})();
