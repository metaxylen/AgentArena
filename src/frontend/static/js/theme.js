/* AgentArena — light and dark mode (T-213-a)
   Loaded in <head> without defer, so the theme is set before the first paint and a
   dark-mode visitor never sees a white flash. The choice is kept in localStorage
   under "aa-theme". The race control design is dark-first (T-508): with no saved choice
   the page starts dark, and the navbar toggle switches to the light "paper" theme. */
(function () {
  "use strict";

  var KEY = "aa-theme";
  var root = document.documentElement;

  // localStorage throws in some private windows; the theme then lasts for this page only.
  function saved() {
    try {
      var value = localStorage.getItem(KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch (err) {
      return null;
    }
  }

  function save(theme) {
    try {
      localStorage.setItem(KEY, theme);
    } catch (err) {
      /* not saved; see saved() */
    }
  }

  function preferred() {
    return saved() || "dark";
  }

  /** Put `theme` ("light" or "dark") on <html>, the browser bar colour and the toggle. */
  function apply(theme) {
    root.setAttribute("data-bs-theme", theme);
    // The browser bar takes the navbar colour. Before main.css has loaded --surface is
    // empty, so the first call keeps the meta tag's value and the DOMContentLoaded call sets it.
    var bar = document.querySelector('meta[name="theme-color"]');
    var surface = getComputedStyle(root).getPropertyValue("--bg").trim();
    if (bar && surface) bar.setAttribute("content", surface);

    var button = document.getElementById("themeToggle");
    if (!button) return;
    var dark = theme === "dark";
    button.setAttribute("aria-pressed", dark ? "true" : "false");
    button.setAttribute("title", dark ? "Switch to light mode" : "Switch to dark mode");
    var icon = button.querySelector("i");
    // The icon shows the mode a click switches to.
    if (icon) icon.className = dark ? "bi bi-sun" : "bi bi-moon-stars";
  }

  apply(preferred());

  document.addEventListener("DOMContentLoaded", function () {
    apply(preferred());
    var button = document.getElementById("themeToggle");
    if (!button) return;
    button.addEventListener("click", function () {
      var next = root.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";
      save(next);
      apply(next);
    });
  });

})();
