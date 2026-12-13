/* AgentArena — filter chips (chips.js, T-508)

   One behaviour for every row of chips, the `.aa-seg` groups of <button data-…> on the arena,
   tasks, history, leaderboard and agent pages:
     - the pressed chip has the `active` class and aria-pressed="true", every other one "false";
     - a click on another chip presses it and calls onPick(value); the pressed chip does nothing;
     - Left / Right move the focus to the previous / next chip of the row (wrapping), Home / End to
       the first / last; Enter and Space press it, as on any button. Every chip stays in the Tab
       order, so a keyboard user can also simply tab through.
   AgentArena.chips.bind(group, attr, onPick) wires a row; press(group, attr, value) sets the
   pressed chip from the page's state (a value from the address, say) and returns it or null. */
(function () {
  "use strict";

  var AA = window.AgentArena = window.AgentArena || {};

  /* where the focus goes for a key, from chip `i` of `n`; -1 when the key is not ours */
  function nextIndex(i, n, key) {
    if (n < 1) return -1;
    switch (key) {
      case "ArrowRight": return (i + 1) % n;
      case "ArrowLeft": return (i - 1 + n) % n;
      case "Home": return 0;
      case "End": return n - 1;
      default: return -1;
    }
  }

  function chipsOf(group, attr) {
    return Array.prototype.slice.call(group.querySelectorAll("button[" + attr + "]"));
  }

  function press(group, attr, value) {
    if (!group) return null;
    var hit = null;
    chipsOf(group, attr).forEach(function (b) {
      if (!hit && b.getAttribute(attr) === String(value)) hit = b;
    });
    if (!hit) return null;
    chipsOf(group, attr).forEach(function (b) {
      var on = b === hit;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    return hit;
  }

  function bind(group, attr, onPick) {
    if (!group) return;
    group.addEventListener("click", function (e) {
      var btn = e.target.closest("button[" + attr + "]");
      if (!btn || !group.contains(btn) || btn.getAttribute("aria-pressed") === "true") return;
      press(group, attr, btn.getAttribute(attr));
      onPick(btn.getAttribute(attr), btn);
    });
    group.addEventListener("keydown", function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var list = chipsOf(group, attr);
      var to = nextIndex(list.indexOf(document.activeElement), list.length, e.key);
      if (to < 0 || list.indexOf(document.activeElement) < 0) return;
      e.preventDefault();
      list[to].focus();
    });
  }

  AA.chips = { bind: bind, press: press, nextIndex: nextIndex };
})();
