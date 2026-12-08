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
  var PROVIDER_LABELS = { gemini: "Gemini", groq: "Groq", openrouter: "OpenRouter", ollama: "Ollama", mock: "Mock" };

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
      difficulty: cap(t.difficulty), checkType: t.check_type.replace("_", " "), prompt: t.prompt, source: t.source || null
    };
  }

  function toAgent(a) {
    return {
      id: a.id, slug: a.slug, name: a.display_name, provider: PROVIDER_LABELS[a.provider] || a.provider, model: a.model,
      enabled: a.enabled, disabledReason: a.disabled_reason, color: a.color, tools: a.tools || []
    };
  }

  function toRow(r) {
    return {
      id: r.slug, name: r.display_name, provider: PROVIDER_LABELS[r.provider] || r.provider, color: r.color,
      elo: r.elo, battles: r.battles, wins: r.wins, losses: r.losses, ties: r.ties, winRate: r.win_rate,
      avgScore: r.avg_score, avgTime: r.avg_duration_ms / 1000, avgCost: r.avg_cost_usd, voteWinRate: r.vote_win_rate
    };
  }

  function loadTasks() { return fetchJson("/api/tasks").then(function (b) { return b.tasks.map(toTask); }); }
  function loadAgents() { return fetchJson("/api/agents").then(function (b) { return b.agents.map(toAgent); }); }
  function loadLeaderboard(category) {
    return fetchJson("/api/leaderboard?category=" + encodeURIComponent(category || "all")).then(function (b) { return b.rows.map(toRow); });
  }

  window.AgentArena = {
    showToast: showToast,
    getCategoryBadgeClass: getCategoryBadgeClass,
    getDifficultyBadgeClass: getDifficultyBadgeClass,
    categoryLabels: CATEGORY_LABELS,
    fetchJson: fetchJson,
    loadTasks: loadTasks,
    loadAgents: loadAgents,
    loadLeaderboard: loadLeaderboard
  };
})();
