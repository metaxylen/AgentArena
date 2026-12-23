/* AgentArena — submit a task (task_new.html, S-03). Checked in the browser, posted as JSON to
   /api/tasks; the new task opens in the arena, picked, so the visitor only adds agents.
   The server checks every field again and makes the task judge-only. */
(function () {
  "use strict";

  var form = document.getElementById("taskForm");
  if (!form) return;
  var title = document.getElementById("taskTitle");
  var prompt = document.getElementById("taskPrompt");
  var category = document.getElementById("taskCategory");
  var difficulty = document.getElementById("taskDifficulty");
  var count = document.getElementById("taskPromptCount");
  var alertBox = document.getElementById("taskAlert");
  var button = form.querySelector('button[type="submit"]');
  var MAX = Number(prompt.getAttribute("maxlength"));
  var busy = false;

  /* a wrong field points at its message (aria-describedby), the way auth.js does it */
  function markField(input) {
    var bad = !input.validity.valid;
    var hint = input.id === "taskPrompt" ? "taskPromptHint" : "";
    input.setAttribute("aria-invalid", bad ? "true" : "false");
    var ids = [hint, bad ? input.id + "Error" : ""].filter(Boolean).join(" ");
    if (ids) input.setAttribute("aria-describedby", ids);
    else input.removeAttribute("aria-describedby");
  }

  function markFields() {
    [title, prompt, category, difficulty].forEach(markField);
  }

  /* minlength only counts after the visitor typed, and the server trims: check the trimmed text */
  function syncLengths() {
    var t = title.value.trim().length;
    title.setCustomValidity(t >= 4 ? "" : "Too short");
    var p = prompt.value.trim().length;
    prompt.setCustomValidity(p >= 20 ? "" : "Too short");
    count.textContent = prompt.value.length + " / " + MAX;
    count.classList.toggle("is-over", prompt.value.length >= MAX);
  }

  function showAlert(text) {
    alertBox.textContent = "";
    if (text) window.AgentArena.showError(alertBox, text);
  }

  form.addEventListener("input", function () {
    syncLengths();
    if (form.classList.contains("was-validated")) markFields();
  });
  form.addEventListener("change", function () {
    if (form.classList.contains("was-validated")) markFields();
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy) return; /* a second Enter or a double tap: one task only */
    syncLengths();
    form.classList.add("was-validated");
    markFields();
    if (!form.checkValidity()) {
      var firstBad = form.querySelector(":invalid");
      if (firstBad) firstBad.focus();
      return;
    }
    busy = true;
    button.disabled = true;
    showAlert("");
    window.AgentArena.fetchJson("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.value,
        prompt: prompt.value,
        category: category.value,
        difficulty: difficulty.value
      })
    }).then(function (body) {
      window.location.href = "/arena?task=" + encodeURIComponent(body.task.id);
    }).catch(function (err) {
      busy = false;
      button.disabled = false;
      showAlert(err.message || "Could not reach the server. Check the connection and try again.");
    });
  });

  /* Back from the arena can restore this page from the back/forward cache with the button
     still disabled: unlock the form. */
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    busy = false;
    button.disabled = false;
  });

  syncLengths();
})();
