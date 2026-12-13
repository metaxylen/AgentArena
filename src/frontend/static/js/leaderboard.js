/* AgentArena — Sortable Leaderboard & Horizontal SVG Elo Chart (leaderboard.html) */
(function () {
  "use strict";

  /* rows of the current category, loaded from /api/leaderboard (fresh after every vote) */
  let currentRows = [];
  let arenaReference = null;

  /* Intl formatters instead of toFixed, so separators follow the locale (1,642 not 1642) */
  const int = new Intl.NumberFormat("en-US");
  const dec1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const usd4 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });

  const state = {
    category: "all",
    sortKey: "elo",
    sortDir: "desc"
  };

  function getSortedRows() {
    const rows = currentRows.slice();
    rows.sort(function (a, b) {
      let va = a[state.sortKey];
      let vb = b[state.sortKey];

      if (state.sortKey === "name") {
        return state.sortDir === "asc"
          ? va.localeCompare(vb)
          : vb.localeCompare(va);
      }

      if (state.sortKey === "rank") {
        va = a.elo;
        vb = b.elo;
        return state.sortDir === "asc" ? vb - va : va - vb;
      }

      if (state.sortKey === "wlt") {
        va = a.wins;
        vb = b.wins;
      }

      return state.sortDir === "asc" ? va - vb : vb - va;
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
        if (icon) {
          icon.className = state.sortDir === "asc" ? "bi bi-caret-up-fill" : "bi bi-caret-down-fill";
        }
      } else {
        th.setAttribute("aria-sort", "none");
        if (icon) {
          icon.className = "bi bi-arrow-down-up text-muted-custom";
        }
      }
    });
  }

  function renderTable(rows) {
    const tbody = document.getElementById("leaderboardBody");
    if (!tbody) return;
    tbody.textContent = "";

    /* Rank is the Elo order, not the row position: sorting by name must not renumber the agents */
    const byElo = currentRows.slice().sort(function (a, b) { return b.elo - a.elo; });

    rows.forEach(function (row) {
      const tr = document.createElement("tr");

      // Rank
      const tdRank = document.createElement("td");
      const rankBadge = document.createElement("span");
      const rankNum = byElo.indexOf(row) + 1;
      rankBadge.className = "lb-rank-badge tabular-nums" + (rankNum <= 3 ? " lb-rank-" + rankNum : "");
      rankBadge.textContent = String(rankNum);
      tdRank.appendChild(rankBadge);

      // Agent
      const tdAgent = document.createElement("td");
      const agentWrap = document.createElement("div");
      agentWrap.className = "lb-agent";
      const dot = document.createElement("span");
      dot.className = "lane-dot";
      dot.style.backgroundColor = row.color;
      dot.setAttribute("aria-hidden", "true");
      const nameSpan = document.createElement("span");
      nameSpan.className = "fw-semibold";
      nameSpan.textContent = row.name;
      const provBadge = document.createElement("span");
      provBadge.className = "aa-badge aa-badge-neutral";
      provBadge.textContent = row.provider;
      agentWrap.appendChild(dot);
      agentWrap.appendChild(nameSpan);
      agentWrap.appendChild(provBadge);

      /* Same model family present in the public Arena text leaderboard: show its Arena score (reference only) */
      const ref = arenaReference;
      const match = ref && ref.matches && ref.matches[row.id];
      if (match) {
        const chip = document.createElement("span");
        chip.className = "aa-badge aa-badge-arena font-mono tabular-nums";
        chip.textContent = "Arena: " + int.format(Math.round(match.score));
        chip.title = match.model + ", Arena " + match.board + " score, rank " + match.rank + " (snapshot " + ref.dates.text + ")";
        agentWrap.appendChild(chip);
      }
      tdAgent.appendChild(agentWrap);

      // Numeric cells
      const cells = [
        { text: int.format(row.elo), cls: "fw-bold font-mono tabular-nums" },
        { text: int.format(row.battles), cls: "font-mono tabular-nums" },
        { text: row.wins + "-" + row.losses + "-" + row.ties, cls: "font-mono tabular-nums" },
        { text: dec1.format(row.winRate) + "%", cls: "font-mono tabular-nums" },
        { text: dec1.format(row.avgScore), cls: "font-mono tabular-nums" },
        { text: dec1.format(row.avgTime) + "s", cls: "font-mono tabular-nums" },
        { text: usd4.format(row.avgCost), cls: "font-mono tabular-nums" },
        { text: dec1.format(row.voteWinRate) + "%", cls: "font-mono tabular-nums" }
      ];

      tr.appendChild(tdRank);
      tr.appendChild(tdAgent);

      cells.forEach(function (c) {
        const td = document.createElement("td");
        td.className = c.cls;
        td.textContent = c.text;
        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    });
  }

  /* The chart is drawn in real pixels (1 SVG unit = 1 CSS px) so the text stays 13px
     at every width. Below 560px each label sits above its bar. */
  var lastRows = [];

  function renderEloChart(rows, animate) {
    lastRows = rows;
    const container = document.getElementById("eloChartContainer");
    if (!container) return;
    container.textContent = "";

    const ns = "http://www.w3.org/2000/svg";
    const width = Math.max(260, Math.floor(container.clientWidth));
    const stacked = width < 560;
    const rowHeight = stacked ? 50 : 34;
    const labelWidth = stacked ? 0 : 150;
    const valueWidth = 46;
    const barX = labelWidth;
    const chartWidth = width - labelWidth - valueWidth - 8;
    const barH = stacked ? 14 : 18;
    const height = rows.length * rowHeight + 4;

    const minElo = 1200;
    const maxElo = Math.max(1700, Math.max.apply(null, rows.map(function (r) { return r.elo; })) + 30);

    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("class", "elo-chart-svg" + (animate ? " is-animating" : ""));
    svg.setAttribute("role", "img");
    /* The bars follow the table's sort, but the text alternative always gives the ranking,
       highest Elo first, so "sort by time" does not make a screen reader start with the last place */
    const byElo = rows.slice().sort(function (a, b) { return b.elo - a.elo; });
    svg.setAttribute("aria-label", "Horizontal bar chart of Elo ratings, " + (window.AgentArena.categoryLabels[state.category] || "All") +
      " category, highest first: " + byElo.map(function (r) { return r.name + " " + r.elo; }).join(", "));

    rows.forEach(function (row, idx) {
      const y = idx * rowHeight;
      const barY = stacked ? y + 22 : y + (rowHeight - barH) / 2;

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
      bgBar.setAttribute("rx", "4");
      bgBar.setAttribute("class", "elo-track");
      svg.appendChild(bgBar);

      const ratio = Math.max(0.06, (row.elo - minElo) / (maxElo - minElo));
      const barW = Math.round(ratio * chartWidth);

      const bar = document.createElementNS(ns, "rect");
      bar.setAttribute("class", "elo-bar");
      bar.setAttribute("x", String(barX));
      bar.setAttribute("y", String(barY));
      bar.setAttribute("width", String(barW));
      bar.setAttribute("height", String(barH));
      bar.setAttribute("rx", "4");
      bar.setAttribute("fill", row.color);
      bar.style.animationDelay = (idx * 45) + "ms";
      svg.appendChild(bar);

      const val = document.createElementNS(ns, "text");
      val.setAttribute("x", String(barX + chartWidth + 8));
      val.setAttribute("y", String(barY + barH / 2 + 4.5));
      val.setAttribute("class", "elo-value");
      val.setAttribute("font-size", "13");
      val.setAttribute("font-weight", "700");
      val.setAttribute("font-family", "ui-monospace, SFMono-Regular, Menlo, monospace");
      val.textContent = int.format(row.elo);
      svg.appendChild(val);
    });

    container.appendChild(svg);
  }

  function loadRows() {
    const body = document.getElementById("leaderboardBody");
    const chart = document.getElementById("eloChartContainer");
    window.AgentArena.showLoading(body, "Loading the leaderboard…");
    window.AgentArena.showLoading(chart, "Loading the chart…");
    return window.AgentArena.loadLeaderboard(state.category).then(function (rows) {
      currentRows = rows;
      renderAll();
    }).catch(function () {
      window.AgentArena.showError(body, "The leaderboard could not be loaded.", loadRows);
      if (chart) chart.textContent = "";
    });
  }

  function renderAll() {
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

  document.addEventListener("DOMContentLoaded", function () {
    const tabs = document.getElementById("leaderboardTabs");
    if (tabs) {
      tabs.addEventListener("click", function (e) {
        const btn = e.target.closest("button[data-category]");
        if (!btn) return;
        state.category = btn.dataset.category;
        tabs.querySelectorAll("button[data-category]").forEach(function (b) {
          const active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", active ? "true" : "false");
        });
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
          state.sortDir = key === "name" || key === "avgTime" || key === "avgCost" ? "asc" : "desc";
        }
        renderAll();
      });
    });

    /* the Arena reference file is only needed for the small "Arena: 1,417" chips next to our agents */
    window.AgentArena.fetchJson("/api/arena-reference").then(function (ref) { arenaReference = ref; }).catch(function () {}).then(loadRows);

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
