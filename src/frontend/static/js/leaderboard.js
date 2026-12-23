/* AgentArena — leaderboard (leaderboard.html)
   A timing tower sorted by the chosen ranking (Elo, Bradley-Terry, score per dollar or steps per
   solve, T-415), with the 95% Elo interval as a whisker, the rank spread behind "More columns"
   (T-413), two to four ticked agents that open /compare (T-516), Elo over time and the
   head-to-head win matrix as a heat map table (T-415). */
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
    elo: { head: null, value: function (r) { return r.elo; } },
    bt: { head: "BT", value: function (r) { return r.bt; }, fmt: function (v) { return int.format(v); } },
    quality_per_dollar: { head: "Score / $", value: function (r) { return r.qpd; }, fmt: function (v) { return compact.format(v); } },
    steps_per_solve: { head: "Steps / solve", value: function (r) { return r.steps; }, fmt: function (v) { return dec1.format(v); }, lowFirst: true }
  };

  const state = {
    category: "all",
    rankBy: "elo",
    sortKey: "rank",
    sortDir: "asc"
  };

  /* the newest request of each kind: an older answer, or its error, is dropped */
  const latest = { rows: 0, matrix: 0 };

  /* T-516: ticked agents (agent ids) and phone rows opened, both kept across re-renders */
  const MAX_PICKS = 4;
  const picked = new Set();
  const opened = new Set();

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
        if (icon) icon.className = "bi bi-arrow-down-up";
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
    const d = prev ? prev - rank : 0;
    span.className = "move " + (d > 0 ? "move-up" : d < 0 ? "move-down" : "move-same");
    if (!d) return span;
    span.textContent = d > 0 ? "\u25b2" + d : "\u25bc" + (-d);
    span.title = d > 0 ? "Up " + d : "Down " + (-d);
    const sr = document.createElement("span");
    sr.className = "visually-hidden";
    sr.textContent = d > 0 ? " (up " + d + ")" : " (down " + (-d) + ")";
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
    const W = 240, H = 24, pad = 6;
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
    line(x(lo), H / 2 - 8, x(lo), H / 2 + 8, "ci-range");
    line(x(hi), H / 2 - 8, x(hi), H / 2 + 8, "ci-range");
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(x(row.elo)));
    dot.setAttribute("cy", String(H / 2));
    dot.setAttribute("r", "6");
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

  function agentLink(row) {
    const a = document.createElement("a");
    a.className = "lb-agent-name";
    a.href = "/agents/" + row.agentId;
    a.textContent = row.name;
    a.title = "Open the agent card";
    return a;
  }

  /* an agent with no rated game has no figure to show */
  function orDash(value, format, unit) {
    return value == null ? "\u2013" : format.format(value) + (unit || "");
  }

  /* the best figure of each column: highest, or lowest for time and cost */
  function bestValues(rows) {
    function of(key, pick) {
      return pick.apply(null, rows.map(function (r) { return r[key]; }).filter(function (v) { return v != null; }));
    }
    return { winRate: of("winRate", Math.max), avgScore: of("avgScore", Math.max), avgTime: of("avgTime", Math.min), avgCost: of("avgCost", Math.min) };
  }

  /* a figure cell; the best of its column is marked, but only when there is someone to beat */
  function figureCell(className, text, isBest) {
    const cell = td("lb-num font-mono tabular-nums " + className);
    const value = document.createElement("span");
    value.textContent = text;
    cell.appendChild(value);
    if (isBest && currentRows.length > 1) {
      value.className = "aa-best";
      cell.appendChild(visuallyHidden(" best"));
    }
    return cell;
  }

  function pickCell(row) {
    const cell = td("lb-pick");
    const label = document.createElement("label");
    label.className = "lb-pick-label";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "form-check-input lb-check";
    box.value = String(row.agentId);
    box.checked = picked.has(row.agentId);
    box.setAttribute("aria-label", "Compare " + row.name);
    label.appendChild(box);
    cell.appendChild(label);
    return cell;
  }

  /* phones keep position, name, Elo and win rate; everything else opens under the row */
  function detailRow(row) {
    const tr = document.createElement("tr");
    tr.className = "lb-detail";
    tr.id = "lb-detail-" + row.id;
    tr.hidden = !opened.has(row.id);
    const cell = td("");
    cell.colSpan = 6;
    const dl = document.createElement("dl");
    dl.className = "lb-facts";
    const facts = [
      ["95% interval", row.eloLow == null ? "\u2013" : int.format(row.eloLow) + " to " + int.format(row.eloHigh)],
      ["Judge score", orDash(row.avgScore, dec1)],
      ["Time", orDash(row.avgTime, dec1, "s")],
      ["Cost", orDash(row.avgCost, usd4)],
      ["Rank range", spreadText(row)],
      ["Rated games", int.format(row.battles) + " (" + row.wins + "-" + row.losses + "-" + row.ties + ")"],
      ["Judge agree", row.agreement == null ? "too few votes" : dec1.format(row.agreement) + "%"]
    ];
    const r = ranking();
    if (r.head) {
      const v = r.value(row);
      facts.unshift([r.head, v == null ? (state.rankBy === "quality_per_dollar" ? "Free" : "\u2013") : r.fmt(v)]);
    }
    facts.forEach(function (f) {
      const div = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = f[0];
      const dd = document.createElement("dd");
      dd.className = "font-mono tabular-nums";
      dd.textContent = f[1];
      div.appendChild(dt);
      div.appendChild(dd);
      dl.appendChild(div);
    });
    cell.appendChild(dl);
    tr.appendChild(cell);
    return tr;
  }

  function expandCell(row) {
    const cell = td("lb-expand");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lb-expand-btn";
    btn.setAttribute("aria-expanded", opened.has(row.id) ? "true" : "false");
    btn.setAttribute("aria-controls", "lb-detail-" + row.id);
    btn.setAttribute("aria-label", "More figures for " + row.name);
    btn.innerHTML = '<i class="bi bi-chevron-down" aria-hidden="true"></i>';
    cell.appendChild(btn);
    return cell;
  }

  /* Same model family present in the public Arena text leaderboard: its Arena score, reference
     only. It is a separate file and may arrive after the rows, so it is added to them in place */
  const subLines = {};

  function addArena(slug) {
    const ref = arenaReference;
    const match = ref && ref.matches && ref.matches[slug];
    const sub = subLines[slug];
    if (!match || !sub || sub.querySelector(".lb-arena")) return;
    const arena = document.createElement("span");
    arena.className = "lb-arena";
    arena.textContent = ", Arena " + int.format(Math.round(match.score));
    arena.title = match.model + ", Arena " + match.board + " score, rank " + match.rank + " (snapshot " + ref.dates.text + ")";
    sub.appendChild(arena);
  }

  function renderTable(rows) {
    const tbody = document.getElementById("leaderboardBody");
    const curves = historyBySlug();
    if (!tbody) return;
    tbody.textContent = "";

    /* Pos is the server's order for this ranking, not the row position: sorting by name must not renumber */
    const byPos = currentRows.slice().sort(function (a, b) { return a.pos - b.pos; });
    const domain = whiskerDomain(currentRows);
    const best = bestValues(currentRows);
    const showMetric = state.rankBy !== "elo";
    /* compare with the places saved on the previous page view, read once per board, so
       re-sorting the table on this view does not reset the arrows */
    if (!(boardKey() in baseRanks)) baseRanks[boardKey()] = readRanks()[boardKey()] || {};
    const before = baseRanks[boardKey()];

    rows.forEach(function (row) {
      const tr = document.createElement("tr");
      tr.dataset.slug = row.id;
      const rankNum = row.pos;
      tr.className = "lb-row" + (rankNum === 1 ? " lb-leader" : "") + (picked.has(row.agentId) ? " is-picked" : "");
      tr.style.setProperty("--chip", row.color);

      tr.appendChild(pickCell(row));

      const tdRank = td("lb-pos");
      const posWrap = document.createElement("div");
      posWrap.className = "lb-pos-wrap";
      const rankBadge = document.createElement("span");
      rankBadge.className = "lb-rank-badge tabular-nums" + (rankNum <= 3 ? " lb-rank-" + rankNum : "");
      rankBadge.textContent = String(rankNum);
      posWrap.appendChild(rankBadge);
      posWrap.appendChild(moveCell(before[row.id], rankNum));
      tdRank.appendChild(posWrap);
      tr.appendChild(tdRank);

      const tdAgent = td("lb-agent-cell");
      tdAgent.style.setProperty("--chip", row.color);
      const text = document.createElement("div");
      text.className = "lb-agent-text";
      if (rankNum === 1) {
        const flag = document.createElement("span");
        flag.className = "lb-leader-tag";
        flag.textContent = "Leader";
        text.appendChild(flag);
      }
      text.appendChild(agentLink(row));
      const sub = document.createElement("span");
      sub.className = "lb-agent-sub";
      sub.textContent = row.provider;
      subLines[row.id] = sub;
      addArena(row.id);
      text.appendChild(sub);
      tdAgent.appendChild(text);
      tr.appendChild(tdAgent);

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
        tdElo.appendChild(visuallyHidden(", 95% interval " + int.format(row.eloLow) + " to " + int.format(row.eloHigh)));
        tdElo.title = "95% interval " + int.format(row.eloLow) + " \u2013 " + int.format(row.eloHigh);
      }
      tr.appendChild(tdElo);

      if (showMetric) tr.appendChild(metricCell(row));

      tr.appendChild(figureCell("lb-col-win", orDash(row.winRate, dec1, "%"), row.winRate === best.winRate));
      tr.appendChild(figureCell("lb-col-main", orDash(row.avgScore, dec1), row.avgScore === best.avgScore));
      tr.appendChild(figureCell("lb-col-main", orDash(row.avgTime, dec1, "s"), row.avgTime === best.avgTime));
      tr.appendChild(figureCell("lb-col-main", orDash(row.avgCost, usd4), row.avgCost === best.avgCost));

      /* S-09: the Elo trend, last 24 points in the agent's colour */
      const tdTrend = td("lb-trend lb-col-trend");
      if (curves[row.id]) tdTrend.appendChild(EH.sparkline(curves[row.id]));
      tr.appendChild(tdTrend);

      const tdSpread = td("lb-num lb-extra font-mono tabular-nums", spreadText(row));
      if (row.rankLow != null) {
        tdSpread.title = row.rankLow === row.rankHigh ? "Place " + row.rankLow + " whatever the intervals"
          : "Could place anywhere from " + row.rankLow + " to " + row.rankHigh + " given the intervals";
      }
      tr.appendChild(tdSpread);

      const tdBattles = td("lb-num lb-extra font-mono tabular-nums", int.format(row.battles));
      const wlt = document.createElement("span");
      wlt.className = "lb-stack-sub";
      wlt.textContent = row.wins + "-" + row.losses + "-" + row.ties;
      wlt.title = "Wins, losses, ties";
      tdBattles.appendChild(wlt);
      tr.appendChild(tdBattles);

      tr.appendChild(td("lb-num lb-extra font-mono tabular-nums", row.agreement == null ? "\u2013" : dec1.format(row.agreement) + "%"));
      tr.appendChild(expandCell(row));

      tbody.appendChild(tr);
      tbody.appendChild(detailRow(row));
    });

    rememberRanks(byPos);
    syncPicks();
  }

  /* ---------- T-516: tick two to four agents, then compare them ---------- */

  /* /compare reads the ids in board order and the category on screen */
  function compareHref(ids, category) {
    return "/compare?agents=" + ids.join(",") + (category && category !== "all" ? "&category=" + encodeURIComponent(category) : "");
  }

  function syncPicks() {
    const ids = currentRows.slice().sort(function (a, b) { return a.pos - b.pos; })
      .filter(function (r) { return picked.has(r.agentId); })
      .map(function (r) { return r.agentId; });
    const btn = document.getElementById("compareBtn");
    const hint = document.getElementById("compareHint");
    if (btn) {
      btn.hidden = ids.length < 2;
      btn.textContent = "Compare " + ids.length + " agents";
      btn.href = compareHref(ids, state.category);
    }
    if (hint) {
      hint.hidden = ids.length >= 2;
      hint.textContent = ids.length === 1 ? "Tick one more agent" : "Tick two to four agents to compare";
    }
    document.querySelectorAll("#leaderboardBody .lb-check").forEach(function (box) {
      const full = ids.length >= MAX_PICKS && !box.checked;
      box.disabled = full;
      box.title = full ? "Four agents at most" : "";
    });
  }

  function onBodyChange(e) {
    const box = e.target;
    if (!box.classList.contains("lb-check")) return;
    if (box.checked) picked.add(Number(box.value)); else picked.delete(Number(box.value));
    box.closest("tr").classList.toggle("is-picked", box.checked);
    syncPicks();
  }

  function onBodyClick(e) {
    const btn = e.target.closest(".lb-expand-btn");
    if (!btn) return;
    const slug = btn.closest("tr").dataset.slug;
    const open = !opened.has(slug);
    if (open) opened.add(slug); else opened.delete(slug);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    document.getElementById("lb-detail-" + slug).hidden = !open;
  }

  function syncMetricHead() {
    const head = document.getElementById("metricHead");
    const text = document.getElementById("metricHeadText");
    const r = ranking();
    if (head) head.hidden = !r.head;
    if (text && r.head) text.textContent = r.head;
    const select = document.getElementById("rankBySelect");
    if (select) select.value = state.rankBy;
  }

  /* ---------- T-415: head-to-head win matrix, a real table whose cells are shaded by win rate ---------- */

  /* win rate 0..100 -> {tone: "win" | "loss", strength 0..1 = distance from 50%}; null without games */
  function heatTone(rate) {
    if (rate == null) return null;
    return { tone: rate >= 50 ? "win" : "loss", strength: Math.min(1, Math.abs(rate - 50) / 50) };
  }

  /* one game says less than four: the shade fades with the number of games */
  function gameWeight(games) {
    return Math.min(1, 0.25 + games * 0.1875);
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
      s.textContent = a.display_name;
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
          cell.title = "No head-to-head votes yet between " + a.display_name + " and " + b.display_name;
          cell.appendChild(visuallyHidden("no votes yet"));
        } else {
          const tone = heatTone(c.win_rate);
          const shade = Math.round((16 + tone.strength * 74) * gameWeight(c.games));
          cell.className = "matrix-cell is-" + tone.tone;
          cell.style.setProperty("--s", String(shade));
          const pct = document.createElement("span");
          pct.className = "matrix-pct";
          pct.textContent = Math.round(c.win_rate) + "%";
          cell.appendChild(pct);
          const rec = document.createElement("span");
          rec.className = "matrix-rec";
          rec.textContent = c.games === 1 ? "1 game" : c.wins + "-" + c.losses + "-" + c.ties;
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
    const run = ++latest.matrix;
    window.AgentArena.showLoading(wrap, "Loading the matrix\u2026");
    return window.AgentArena.fetchJson("/api/leaderboard/matrix?category=" + encodeURIComponent(state.category))
      .then(function (data) { if (run === latest.matrix) renderMatrix(data); })
      .catch(function () {
        if (run === latest.matrix) window.AgentArena.showError(wrap, "The win matrix could not be loaded.", loadMatrix);
      });
  }

  /* ---------- loading ---------- */

  function loadRows() {
    const body = document.getElementById("leaderboardBody");
    const run = ++latest.rows;
    window.AgentArena.showLoading(body, "Loading the leaderboard\u2026");
    return Promise.all([
      window.AgentArena.loadLeaderboard(state.category, state.rankBy),
      EH.load(state.category).catch(function () { return null; })
    ]).then(function (loaded) {
      if (run !== latest.rows) return;
      const rows = loaded[0];
      rows.forEach(function (row, i) { row.pos = i + 1; });
      currentRows = rows;
      eloData = loaded[1];
      renderAll();
    }).catch(function () {
      if (run !== latest.rows) return;
      window.AgentArena.showError(body, "The leaderboard could not be loaded.", loadRows);
    });
  }

  function renderAll() {
    syncMetricHead();
    const rows = getSortedRows();
    if (!rows.length) {
      const empty = { href: "/arena", label: "Start a battle" };
      window.AgentArena.showEmpty(document.getElementById("leaderboardBody"),
        "No votes in this category yet. Battle a task from it and vote to put agents on the board.", empty);
      return;
    }
    updateHeaderSortIndicators();
    renderTable(rows);
    const arrived = pendingArrival != null && eloData ? EH.arrival(eloData.agents, pendingArrival) : null;
    pendingArrival = null;
    if (arrived && state.rankBy === "elo" && state.sortKey === "rank") {
      lastArrival = arrived;
      playArrival(arrived);
    } else {
      renderHistory(null);
    }
  }

  /* ---------- S-09: Elo over time, and the board after the visitor's own vote ---------- */

  const EH = window.AgentArena.eloHistory;
  const ARRIVAL_KEY = "aa-voted-battle";
  let eloData = null;
  let historyChart = null;
  let lastArrival = null;
  let pendingArrival = readArrival();

  /* ?from=battle/<id>, or the flag the battle page leaves after a vote (fresh for 15 minutes) */
  function readArrival() {
    const m = /^battle\/(\d+)$/.exec(new URLSearchParams(window.location.search).get("from") || "");
    let id = m ? Number(m[1]) : null;
    try {
      const raw = sessionStorage.getItem(ARRIVAL_KEY);
      sessionStorage.removeItem(ARRIVAL_KEY);
      const flag = raw ? JSON.parse(raw) : null;
      if (id == null && flag && Date.now() - flag.at < 15 * 60 * 1000) id = Number(flag.battle);
    } catch (e) { /* no storage: only ?from= works */ }
    return id;
  }

  function historyBySlug() {
    const map = {};
    if (eloData) eloData.agents.forEach(function (a) { map[a.slug] = a; });
    return map;
  }

  function renderStory() {
    const strap = document.getElementById("ehStory");
    if (!strap) return;
    const story = eloData ? EH.storyLine(eloData.agents, eloData.seed_rounds) : null;
    strap.textContent = "";
    if (!story) return;
    function part(label, value, ink) {
      const span = document.createElement("span");
      span.className = "eh-story-part";
      span.appendChild(document.createTextNode(label + " "));
      const b = document.createElement("strong");
      b.textContent = value;
      if (ink) b.style.setProperty("--lane-ink", EH.laneInk(ink, document.documentElement.getAttribute("data-bs-theme") === "dark"));
      span.appendChild(b);
      strap.appendChild(span);
    }
    part("Leader", story.leader.display_name + (story.margin ? " by " + int.format(story.margin) : ""), story.leader.color);
    part("Votes", int.format(story.votes));
  }

  function renderHistory(drawFrom, delay) {
    const box = document.getElementById("ehChart");
    if (!box) return;
    renderStory();
    if (!eloData) {
      box.textContent = "";
      return;
    }
    historyChart = EH.chart(box, eloData, {
      drawFrom: drawFrom,
      delay: delay,
      onPick: function (slug) {
        const row = currentRows.find(function (r) { return r.id === slug; });
        if (row) window.location.href = "/agents/" + row.agentId;
      }
    });
  }

  function placeOf(order, slug) { return order.indexOf(slug) + 1; }

  /* The vote's story in words: the banner above the board, also what a screen reader hears */
  function renderArrivalBanner(arr) {
    const box = document.getElementById("ehArrival");
    if (!box) return;
    const names = {};
    const colors = {};
    currentRows.forEach(function (r) { names[r.id] = r.name; colors[r.id] = r.color; });
    const board = currentRows.slice().sort(function (a, b) { return a.pos - b.pos; }).map(function (r) { return r.id; })
      .filter(function (id) { return id in arr.after; });
    /* the places just before and just after this vote, whatever has been voted on since */
    const was = EH.rankOrder(arr.before, board);
    const now = EH.rankOrder(arr.after, board);
    const moved = arr.slugs.slice().sort(function (a, b) {
      return (arr.after[b] - arr.before[b]) - (arr.after[a] - arr.before[a]);
    });
    const top = moved[0];
    const gain = arr.after[top] - arr.before[top];
    const climbed = placeOf(was, top) - placeOf(now, top);
    let headline;
    if (gain <= 0) headline = "A tie: the ratings moved closer together.";
    else if (climbed > 0) headline = names[top] + " climbs to " + EH.ordinal(placeOf(now, top)) + ".";
    else headline = names[top] + " gains " + int.format(gain) + " Elo and holds " + EH.ordinal(placeOf(now, top)) + ".";

    box.textContent = "";
    const head = document.createElement("div");
    head.className = "eh-arrival-head";
    const eyebrow = document.createElement("span");
    eyebrow.className = "aa-eyebrow";
    eyebrow.textContent = "Your vote just landed";
    head.appendChild(eyebrow);
    const h = document.createElement("p");
    h.className = "eh-arrival-title";
    h.textContent = headline;
    head.appendChild(h);
    if (currentRows.some(function (r) { return arr.after[r.id] !== r.elo; })) {
      const since = document.createElement("p");
      since.className = "eh-arrival-since";
      since.textContent = "Your vote alone. Later votes have moved the board since.";
      head.appendChild(since);
    }
    box.appendChild(head);

    const list = document.createElement("ul");
    list.className = "eh-arrival-list";
    moved.forEach(function (slug) {
      const d = arr.after[slug] - arr.before[slug];
      const li = document.createElement("li");
      li.style.setProperty("--chip", colors[slug]);
      const name = document.createElement("span");
      name.className = "eh-arrival-name";
      name.textContent = names[slug];
      li.appendChild(name);
      const elo = document.createElement("span");
      elo.className = "font-mono tabular-nums eh-arrival-elo";
      elo.textContent = int.format(arr.before[slug]) + " \u2192 " + int.format(arr.after[slug]);
      li.appendChild(elo);
      const delta = document.createElement("span");
      delta.className = "eh-delta " + (d > 0 ? "is-up" : d < 0 ? "is-down" : "is-flat");
      delta.textContent = EH.signed(d);
      li.appendChild(delta);
      const p0 = placeOf(was, slug), p1 = placeOf(now, slug);
      const place = document.createElement("span");
      place.className = "eh-arrival-place";
      place.textContent = p0 === p1 ? EH.ordinal(p1) : EH.ordinal(p0) + " \u2192 " + EH.ordinal(p1);
      li.appendChild(place);
      list.appendChild(li);
    });
    box.appendChild(list);

    const actions = document.createElement("div");
    actions.className = "eh-arrival-actions";
    const replay = document.createElement("button");
    replay.type = "button";
    replay.className = "btn btn-outline-secondary btn-sm";
    replay.innerHTML = '<i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i> Replay';
    replay.addEventListener("click", function () {
      if (!lastArrival) return;
      /* the rows glide in the board's own order, whatever column it was sorted by since */
      state.sortKey = "rank";
      state.sortDir = "asc";
      updateHeaderSortIndicators();
      renderTable(getSortedRows());
      playArrival(lastArrival, true);
    });
    replay.hidden = EH.reduceMotion;
    actions.appendChild(replay);
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn btn-link-quiet btn-sm eh-arrival-close";
    close.setAttribute("aria-label", "Dismiss");
    close.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
    close.addEventListener("click", function () { box.hidden = true; });
    actions.appendChild(close);
    box.appendChild(actions);
    box.hidden = false;
  }

  /* the vote's story belongs to the board it arrived on: another category or ranking drops it */
  function dropArrival() {
    pendingArrival = null;
    lastArrival = null;
    const box = document.getElementById("ehArrival");
    if (!box) return;
    box.textContent = "";
    box.hidden = true;
  }

  /* count a number from `from` to `to` in the element's text */
  function countTo(node, from, to, delay, duration) {
    if (!node) return;
    node.textContent = int.format(from);
    const start = performance.now() + delay;
    function tick(now) {
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = int.format(Math.round(from + (to - from) * eased));
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* one bar of light across a row the vote moved, once it has settled; it removes itself */
  function sweep(tr, d, delay, color) {
    const scroller = tr.closest && tr.closest(".lb-scroll");
    if (!scroller) return;
    const clip = document.createElement("div");
    clip.className = "lb-sweep" + (d > 0 ? " is-up" : "");
    clip.setAttribute("aria-hidden", "true");
    clip.style.top = (tr.offsetTop + tr.closest("table").offsetTop) + "px";
    clip.style.height = tr.offsetHeight + "px";
    clip.style.setProperty("--chip", color);
    const beam = document.createElement("span");
    clip.appendChild(beam);
    scroller.appendChild(clip);
    beam.animate([{ transform: "translateX(-100%)" }, { transform: "translateX(260%)" }],
      { duration: 900, delay: delay, easing: "ease-in-out", fill: "both" }).onfinish = function () { clip.remove(); };
  }

  /* Arriving from a vote: the voted rows glide from their old places to their new ones (FLIP),
     their Elo counts up, the new chart points draw in. Under reduced motion only the end state
     shows, with the same deltas and the banner. So it does once later votes have moved the board:
     counting up to today's figures would start from ratings nobody ever had. */
  function playArrival(arr, again) {
    if (!again) renderArrivalBanner(arr);
    renderHistory(arr.seq - 1, 250);
    const tbody = document.getElementById("leaderboardBody");
    if (!tbody) return;
    const trs = Array.prototype.slice.call(tbody.querySelectorAll("tr.lb-row"));
    /* an agent nobody has rated is not in the history: it is listed last and stays where it is */
    const now = trs.map(function (tr) { return tr.dataset.slug; }).filter(function (slug) { return slug in arr.after; });
    const elo = {};
    currentRows.forEach(function (r) { elo[r.id] = r.elo; });
    const moved = currentRows.some(function (r) { return r.id in arr.after && arr.after[r.id] !== r.elo; });
    const was = moved ? now : EH.rankOrder(arr.before, now);
    const tops = trs.map(function (tr) { return tr.offsetTop; });
    trs.forEach(function (tr, i) {
      const slug = tr.dataset.slug;
      const voted = arr.slugs.indexOf(slug) !== -1;
      if (!voted) return;
      const d = arr.after[slug] - arr.before[slug];
      tr.classList.add("eh-voted");
      const move = tr.querySelector(".move");
      const oldPlace = was.indexOf(slug) + 1;
      if (move && oldPlace !== i + 1) move.replaceWith(moveCell(oldPlace, i + 1));
      const wrap = tr.querySelector(".lb-elo-wrap");
      if (wrap) {
        const chip = document.createElement("span");
        chip.className = "eh-delta " + (d > 0 ? "is-up" : d < 0 ? "is-down" : "is-flat");
        chip.textContent = EH.signed(d);
        chip.title = "Elo change from your vote";
        wrap.insertBefore(chip, wrap.firstChild);
        if (!EH.reduceMotion) chip.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
          { duration: 450, delay: 2300, easing: "ease-out", fill: "backwards" });
      }
      if (EH.reduceMotion || moved) return;
      const oldIndex = was.indexOf(slug);
      const dy = tops[oldIndex] - tops[i];
      /* first the number counts, then the row overtakes; a climber passes over the rows it beats */
      tr.style.zIndex = d > 0 ? "5" : "3";
      const lift = d > 0 ? " scale(1.025)" : "";
      tr.animate([
        { transform: "translateY(" + dy + "px)" },
        { transform: "translateY(" + (dy / 2) + "px)" + lift, offset: 0.5 },
        { transform: "none" }
      ], { duration: 1100, delay: 1500, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "backwards" });
      countTo(tr.querySelector(".lb-elo"), arr.before[slug], elo[slug], 500, 1000);
      sweep(tr, d, 2350, (currentRows.find(function (r) { return r.id === slug; }) || {}).color);
      const badge = tr.querySelector(".lb-rank-badge");
      if (badge && oldIndex !== i) {
        badge.textContent = String(oldIndex + 1);
        setTimeout(function () {
          badge.textContent = String(i + 1);
          badge.animate([{ transform: "scale(1.35)" }, { transform: "none" }], { duration: 300, easing: "ease-out" });
        }, 2050);
      }
      const spark = tr.querySelector(".eh-spark-line");
      if (spark && spark.getTotalLength) {
        const len = spark.getTotalLength();
        spark.style.strokeDasharray = len + " " + len;
        spark.animate([{ strokeDashoffset: len * 0.18 }, { strokeDashoffset: 0 }],
          { duration: 700, delay: 300, easing: "ease-out", fill: "backwards" });
      }
    });
  }

  /* the CSV links (S-12) download the board and category on screen */
  function syncDownloads() {
    const board = document.getElementById("csvBoard");
    const votes = document.getElementById("csvVotes");
    const category = "category=" + encodeURIComponent(state.category);
    if (board) board.href = "/api/leaderboard.csv?" + category + "&rank_by=" + encodeURIComponent(state.rankBy);
    if (votes) votes.href = "/api/votes.csv?" + category;
  }

  /* ?category= and ?rank_by= keep the view in the address, so a link opens the same board */
  function syncUrl() {
    syncDownloads();
    const q = new URLSearchParams(window.location.search);
    if (state.category === "all") q.delete("category"); else q.set("category", state.category);
    if (state.rankBy === "elo") q.delete("rank_by"); else q.set("rank_by", state.rankBy);
    q.delete("from");
    const s = q.toString();
    history.replaceState(null, "", window.location.pathname + (s ? "?" + s : "") + window.location.hash);
  }

  document.addEventListener("DOMContentLoaded", function () {
    const params = new URLSearchParams(window.location.search);
    const tabs = document.getElementById("leaderboardTabs");
    const rankTabs = document.getElementById("rankByTabs");

    const cat = params.get("category");
    if (cat && window.AgentArena.chips.press(tabs, "data-category", cat)) state.category = cat;
    const rb = params.get("rank_by");
    if (rankTabs && rb && Object.prototype.hasOwnProperty.call(RANKINGS, rb)) {
      state.rankBy = rb;
      window.AgentArena.chips.press(rankTabs, "data-rank", rb);
    }

    if (params.has("from")) syncUrl();
    syncDownloads();

    /* a row under the pointer or the keyboard lights up its line in the chart */
    const body = document.getElementById("leaderboardBody");
    if (body) {
      body.addEventListener("change", onBodyChange);
      body.addEventListener("click", onBodyClick);
      const hot = function (e) {
        const tr = e.target.closest && e.target.closest("tr[data-slug]");
        if (historyChart) historyChart.highlight(tr ? tr.dataset.slug : null);
      };
      body.addEventListener("mouseover", hot);
      body.addEventListener("focusin", hot);
      body.addEventListener("mouseleave", function () { if (historyChart) historyChart.highlight(null); });
      body.addEventListener("focusout", function () { if (historyChart) historyChart.highlight(null); });
    }
    EH.onTheme(function () {
      if (!currentRows.length) return;
      renderTable(getSortedRows());
      renderHistory(null);
    });
    const historyBox = document.getElementById("ehChart");
    if (historyBox && window.ResizeObserver) {
      let lastHistoryWidth = historyBox.clientWidth;
      new ResizeObserver(function () {
        const w = historyBox.clientWidth;
        if (Math.abs(w - lastHistoryWidth) < 2) return;
        lastHistoryWidth = w;
        if (eloData) renderHistory(null);
      }).observe(historyBox);
    }

    /* category and ranking chips: chips.js, the same row as on the arena, tasks and history */
    window.AgentArena.chips.bind(tabs, "data-category", function (value) {
      state.category = value;
      dropArrival();
      syncUrl();
      loadRows();
      loadMatrix();
    });

    const rankSelect = document.getElementById("rankBySelect");
    rankSelect.addEventListener("change", function () {
      window.AgentArena.chips.press(rankTabs, "data-rank", rankSelect.value);
      chooseRanking(rankSelect.value);
    });

    const moreBtn = document.getElementById("lbMoreBtn");
    moreBtn.addEventListener("click", function () {
      const on = document.getElementById("leaderboardTable").classList.toggle("is-more");
      moreBtn.setAttribute("aria-pressed", on ? "true" : "false");
    });

    window.AgentArena.chips.bind(rankTabs, "data-rank", chooseRanking);

    function chooseRanking(value) {
      if (!Object.prototype.hasOwnProperty.call(RANKINGS, value)) return;
      state.rankBy = value;
      dropArrival();
      /* a new ranking starts in its own order */
      state.sortKey = "rank";
      state.sortDir = "asc";
      syncUrl();
      loadRows();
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

    loadRows();
    loadMatrix();
    /* only for the small "Arena 1,417" notes next to our agents, so the board never waits for it */
    window.AgentArena.arenaReference().then(function (ref) {
      arenaReference = ref;
      currentRows.forEach(function (r) { addArena(r.id); });
    }).catch(function () {});
  });
})();
