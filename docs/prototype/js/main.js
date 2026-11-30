/* AgentArena — Shared Utilities (Toast Helper, Nav Active State, Category Helpers) */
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

  function setActiveNav() {
    const path = window.location.pathname;
    const file = path.substring(path.lastIndexOf("/") + 1) || "index.html";
    const links = document.querySelectorAll(".aa-navbar .nav-link[data-nav]");
    links.forEach(function (link) {
      const target = link.getAttribute("data-nav");
      const isMatch = target === file || (file === "" && target === "index.html");
      link.classList.toggle("active", isMatch);
      if (isMatch) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  window.AgentArena = {
    showToast: showToast,
    getCategoryBadgeClass: getCategoryBadgeClass,
    getDifficultyBadgeClass: getDifficultyBadgeClass
  };

  document.addEventListener("DOMContentLoaded", setActiveNav);
})();
