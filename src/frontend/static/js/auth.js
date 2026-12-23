/* AgentArena — login and register forms (S-07): checked in the browser, then sent to the
   account API (S-06) as JSON with the session's CSRF token. Success opens the arena. */
(function () {
  "use strict";

  /* Screen readers only hear a field's error when the field points at it, so after the first
     submit each field gets aria-invalid and, while it is wrong, aria-describedby = its message. */
  function markField(input) {
    var bad = !input.validity.valid;
    input.setAttribute("aria-invalid", bad ? "true" : "false");
    if (bad && document.getElementById(input.id + "Error")) {
      input.setAttribute("aria-describedby", input.id + "Error");
    } else {
      input.removeAttribute("aria-describedby");
    }
  }

  function markFields(form) {
    Array.prototype.forEach.call(form.querySelectorAll("input[id]"), markField);
  }

  /* ---------- the account API (S-06): a CSRF token from /api/auth/me, then the JSON post ---------- */

  function csrfToken() {
    return fetch("/api/auth/me", { headers: { Accept: "application/json" } })
      .then(function (res) { return res.json(); })
      .then(function (body) { return body.csrf_token; });
  }

  /* Resolves with {status, body}. An expired or missing token ("csrf_failed") is fetched again
     and the post is retried once. */
  function postAccount(path, payload, retried) {
    return csrfToken().then(function (token) {
      return fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": token },
        body: JSON.stringify(payload)
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        var code = body.error && body.error.code;
        if (code === "csrf_failed" && !retried) return postAccount(path, payload, true);
        return { status: res.status, body: body };
      });
    });
  }

  /* One message above the fields (main.js's error box, role="alert"), or none. */
  function showAlert(form, text) {
    var box = form.querySelector("#authAlert") || document.getElementById("authAlert");
    if (!box) return;
    box.textContent = "";
    if (text) window.AgentArena.showError(box, text);
  }

  /* The server refused one field: show its message under that field, like a browser check. */
  function serverError(input, message) {
    input.setCustomValidity(message);
    var feedback = document.getElementById(input.id + "Error");
    if (feedback) feedback.textContent = message;
    markField(input);
    input.focus();
    input.addEventListener("input", function clear() {
      input.setCustomValidity("");
      if (feedback) feedback.textContent = feedback.getAttribute("data-default");
      input.removeEventListener("input", clear);
    });
  }

  function wire(form, path, fields, onError) {
    if (!form) return;
    var button = form.querySelector('button[type="submit"]');
    var busy = false;
    Array.prototype.forEach.call(form.querySelectorAll(".invalid-feedback[id]"), function (el) {
      el.setAttribute("data-default", el.textContent);
    });
    form.addEventListener("input", function (e) {
      if (!form.classList.contains("was-validated")) return; /* no red before the first submit */
      if (typeof form.beforeCheck === "function") form.beforeCheck();
      if (e.target.id) markFields(form);
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (busy) return; /* second Enter or double tap: one request only */
      if (typeof form.beforeCheck === "function") form.beforeCheck();
      form.classList.add("was-validated");
      markFields(form);
      if (!form.checkValidity()) {
        var firstBad = form.querySelector(":invalid");
        if (firstBad) firstBad.focus();
        return;
      }
      busy = true;
      button.disabled = true;
      showAlert(form, "");
      postAccount(path, { username: fields.username.value, password: fields.password.value })
        .then(function (result) {
          if (result.status === 200 || result.status === 201) {
            window.location.href = "/arena";
            return;
          }
          busy = false;
          button.disabled = false;
          var message = (result.body.error && result.body.error.message) || "Request failed (" + result.status + ")";
          onError(result.status, message);
        })
        .catch(function () {
          busy = false;
          button.disabled = false;
          showAlert(form, "Could not reach the server. Check the connection and try again.");
        });
    });
  }

  /* Back after a sign-in can restore the form from the back/forward cache, locked and stale:
     load the page again, as the server now sees this visitor. */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) window.location.reload();
  });

  var login = document.getElementById("loginForm");
  if (login) {
    var loginFields = {
      username: document.getElementById("loginUsername"),
      password: document.getElementById("loginPassword")
    };
    wire(login, "/api/auth/login", loginFields, function (status, message) {
      showAlert(login, message); /* 401: the same message whether the name or the password is wrong */
      login.classList.remove("was-validated"); /* or the emptied field shows a second error */
      loginFields.password.removeAttribute("aria-invalid");
      loginFields.password.value = "";
      loginFields.password.focus();
    });
  }

  var register = document.getElementById("registerForm");
  var pwd = document.getElementById("regPassword");
  var confirmPwd = document.getElementById("regPasswordConfirm");
  if (register && pwd && confirmPwd) {
    var syncMatch = function () {
      if (confirmPwd.value && confirmPwd.value !== pwd.value) {
        confirmPwd.setCustomValidity("Passwords do not match");
      } else {
        confirmPwd.setCustomValidity("");
      }
    };
    pwd.addEventListener("input", syncMatch);
    confirmPwd.addEventListener("input", syncMatch);
    register.beforeCheck = syncMatch;
    var regUsername = document.getElementById("regUsername");
    wire(register, "/api/auth/register", { username: regUsername, password: pwd }, function (status, message) {
      if (status === 409) serverError(regUsername, message + ". Pick another one.");
      else showAlert(register, message);
    });
  }
})();
