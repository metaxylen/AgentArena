/* AgentArena — Shared Utilities (toasts, badge classes, API helpers) */
(function () {
  "use strict";

  function getCategoryBadgeClass(category) {
    switch (category) {
      case "Math": return "aa-badge-math";
      case "Code": return "aa-badge-code";
      case "File QA": return "aa-badge-fileqa";
      case "Reasoning": return "aa-badge-reasoning";
      case "Arena Hard": return "aa-badge-arenahard";
      default: return "aa-badge-neutral";
    }
  }

  function getDifficultyBadgeClass(difficulty) {
    switch (difficulty) {
      case "Easy": return "aa-badge-easy";
      case "Medium": return "aa-badge-medium";
      case "Hard": return "aa-badge-hard";
      default: return "aa-badge-neutral";
    }
  }

  function showToast(message, variant) {
    const container = document.getElementById("toastContainer");
    if (!container) return;

    const tone = variant || "primary";
    const bgClass =
      tone === "success" ? "text-bg-success" :
      tone === "danger" ? "text-bg-danger" :
      tone === "warning" ? "text-bg-warning" :
      "text-bg-dark";

    const toastEl = document.createElement("div");
    toastEl.className = "toast align-items-center border-0 " + bgClass;
    /* the #toastContainer is already the polite live region; a second one on the toast would announce twice */

    const flex = document.createElement("div");
    flex.className = "d-flex";

    const body = document.createElement("div");
    body.className = "toast-body";
    body.textContent = message;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-close btn-close-white me-2 m-auto";
    closeBtn.setAttribute("data-bs-dismiss", "toast");
    closeBtn.setAttribute("aria-label", "Close");

    flex.appendChild(body);
    flex.appendChild(closeBtn);
    toastEl.appendChild(flex);
    container.appendChild(toastEl);

    if (window.bootstrap && window.bootstrap.Toast) {
      const toast = new window.bootstrap.Toast(toastEl, { delay: 3200 });
      toastEl.addEventListener("hidden.bs.toast", function () {
        toastEl.remove();
      });
      toast.show();
    } else {
      toastEl.classList.add("show");
      setTimeout(function () {
        toastEl.remove();
      }, 3200);
    }
  }

  /* ---------- server data: the API speaks snake_case keys and lowercase ids, the pages use display labels ---------- */

  var CATEGORY_LABELS = { math: "Math", code: "Code", file_qa: "File QA", reasoning: "Reasoning", arena_hard: "Arena Hard" };
  var PROVIDER_LABELS = { gemini: "Gemini", groq: "Groq", openrouter: "OpenRouter", ollama: "Ollama", mock: "Mock", anthropic: "Anthropic", openai: "OpenAI", google: "Google" };

  function fetchJson(url, options) {
    return fetch(url, options).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) {
          var message = (body.error && body.error.message) || "Request failed (" + res.status + ")";
          var err = new Error(message);
          err.status = res.status;
          throw err;
        }
        return body;
      });
    });
  }

  function cap(word) { return word.charAt(0).toUpperCase() + word.slice(1); }

  function toTask(t) {
    return {
      id: t.id, title: t.title, categoryKey: t.category, category: CATEGORY_LABELS[t.category] || t.category,
      difficulty: cap(t.difficulty), checkType: t.check_type.replace("_", " "), prompt: t.prompt, source: t.source || null,
      submitted: !!t.submitted /* S-03: a visitor's task, kept out of the home page's quick battle */
    };
  }

  function toAgent(a) {
    return {
      id: a.id, slug: a.slug, name: a.display_name, provider: PROVIDER_LABELS[a.provider] || a.provider, model: a.model,
      enabled: a.enabled, disabledReason: a.disabled_reason, color: a.color, tools: a.tools || [],
      recorded: !!a.recorded, recordedTasks: a.recorded_tasks || []
    };
  }

  function toRow(r) {
    return {
      id: r.slug, name: r.display_name, provider: PROVIDER_LABELS[r.provider] || r.provider, color: r.color,
      elo: r.elo, battles: r.battles, wins: r.wins, losses: r.losses, ties: r.ties, winRate: r.win_rate,
      avgScore: r.avg_score, avgTime: r.avg_duration_ms == null ? null : r.avg_duration_ms / 1000, avgCost: r.avg_cost_usd, voteWinRate: r.vote_win_rate,
      /* stretch fields (T-412, T-414, S-02); null where the server leaves them out */
      agentId: r.agent_id, eloLow: nz(r.elo_ci_low), eloHigh: nz(r.elo_ci_high), rankLow: nz(r.rank_low),
      rankHigh: nz(r.rank_high), bt: nz(r.bt_rating), qpd: nz(r.quality_per_dollar), steps: nz(r.steps_per_solve),
      /* a handful of votes says nothing: below 5 the column stays empty (T-604-B) */
      agreement: (r.judge_agreement_votes == null || r.judge_agreement_votes >= r.judge_agreement_min_votes) ? nz(r.judge_agreement) : null
    };
  }

  function nz(v) { return v == null ? null : v; }

  function loadTasks() { return fetchJson("/api/tasks").then(function (b) { return b.tasks.map(toTask); }); }
  function loadAgents() { return fetchJson("/api/agents").then(function (b) { return b.agents.map(toAgent); }); }
  /* rankBy (T-415): elo, bt, quality_per_dollar or steps_per_solve; the rows come in that order */
  function loadLeaderboard(category, rankBy) {
    var url = "/api/leaderboard?category=" + encodeURIComponent(category || "all");
    if (rankBy && rankBy !== "elo") url += "&rank_by=" + encodeURIComponent(rankBy);
    /* unranked: a recorded agent with too few votes; it has its own group, never a place */
    return fetchJson(url).then(function (b) { return b.rows.filter(function (r) { return !r.unranked; }).map(toRow); });
  }

  /* "2026-12-13T10:15:02Z" -> "5 min ago", "yesterday", "3 Dec" */
  function timeAgo(iso, now) {
    var t = Date.parse(iso);
    if (isNaN(t)) return "";
    var s = Math.max(0, Math.round(((now || Date.now()) - t) / 1000));
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + " min ago";
    if (s < 86400) return Math.floor(s / 3600) + " h ago";
    if (s < 172800) return "yesterday";
    return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }

  /* ---------- T-503: loading, error and empty states shared by every page ---------- */

  /* `target` is the element to fill. A <tbody> gets one full-width row; anything else gets
     the state box itself. The content of `target` is replaced. */
  function placeState(target, box) {
    if (!target) return box;
    target.textContent = "";
    if (target.tagName === "TBODY" || target.tagName === "THEAD") {
      var table = target.closest("table");
      var cols = table ? table.querySelectorAll("thead th").length || 1 : 1;
      var tr = document.createElement("tr");
      var td = document.createElement("td");
      td.colSpan = cols;
      td.appendChild(box);
      tr.appendChild(td);
      target.appendChild(tr);
    } else if (target.tagName === "UL" || target.tagName === "OL") {
      var li = document.createElement("li");
      li.appendChild(box);
      target.appendChild(li);
    } else {
      target.appendChild(box);
    }
    return box;
  }

  function stateText(box, text) {
    var span = document.createElement("span");
    span.textContent = text;
    box.appendChild(span);
  }

  function showLoading(target, text) {
    var box = document.createElement("div");
    box.className = "aa-state aa-state-loading";
    box.setAttribute("role", "status");
    var spinner = document.createElement("span");
    spinner.className = "spinner-border spinner-border-sm";
    spinner.setAttribute("aria-hidden", "true");
    box.appendChild(spinner);
    stateText(box, text || "Loading…");
    return placeState(target, box);
  }

  /* An inline alert with a "Try again" button that calls `retry` (left out when there is none). */
  function showError(target, text, retry) {
    var box = document.createElement("div");
    box.className = "alert alert-danger aa-state aa-state-error mb-0";
    box.setAttribute("role", "alert");
    stateText(box, text);
    if (retry) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-sm btn-outline-danger";
      btn.textContent = "Try again";
      btn.addEventListener("click", function () { retry(); });
      box.appendChild(btn);
    }
    return placeState(target, box);
  }

  /* `action` is {href, label} or {onClick, label}: the next step offered under the message. */
  function showEmpty(target, text, action) {
    var box = document.createElement("div");
    box.className = "aa-state aa-state-empty";
    stateText(box, text);
    if (action) {
      var link;
      if (action.href) {
        link = document.createElement("a");
        link.href = action.href;
      } else {
        link = document.createElement("button");
        link.type = "button";
        link.addEventListener("click", action.onClick);
      }
      link.className = "btn btn-sm btn-outline-secondary";
      link.textContent = action.label;
      box.appendChild(link);
    }
    return placeState(target, box);
  }

  /* R-05: the leaderboard's Arena chips and its Arena tab both need the reference file; one
     request serves both, and a failed one is dropped so "Try again" asks the server again */
  var arenaReferencePromise = null;
  function arenaReference() {
    if (!arenaReferencePromise) {
      arenaReferencePromise = fetchJson("/api/arena-reference").catch(function (err) {
        arenaReferencePromise = null;
        throw err;
      });
    }
    return arenaReferencePromise;
  }

  window.AgentArena = {
    arenaReference: arenaReference,
    showToast: showToast,
    getCategoryBadgeClass: getCategoryBadgeClass,
    getDifficultyBadgeClass: getDifficultyBadgeClass,
    categoryLabels: CATEGORY_LABELS,
    fetchJson: fetchJson,
    loadTasks: loadTasks,
    loadAgents: loadAgents,
    loadLeaderboard: loadLeaderboard,
    providerLabels: PROVIDER_LABELS,
    timeAgo: timeAgo,
    showLoading: showLoading,
    showError: showError,
    showEmpty: showEmpty
  };
})();
