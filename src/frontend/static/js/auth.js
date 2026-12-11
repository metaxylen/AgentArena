/* AgentArena — login and register form behaviour (demo only, nothing is sent to the server) */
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

  function wire(form, onValid) {
    if (!form) return;
    var sent = false;
    form.addEventListener("input", function (e) {
      if (!form.classList.contains("was-validated")) return; /* no red before the first submit */
      if (typeof form.beforeCheck === "function") form.beforeCheck();
      if (e.target.id) markFields(form);
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (sent) return; /* second Enter or double tap: one request only */
      if (typeof form.beforeCheck === "function") form.beforeCheck();
      form.classList.add("was-validated");
      markFields(form);
      if (!form.checkValidity()) {
        var firstBad = form.querySelector(":invalid");
        if (firstBad) firstBad.focus();
        return;
      }
      sent = true;
      onValid();
    });
  }

  var login = document.getElementById("loginForm");
  wire(login, function () {
    window.AgentArena.showToast("Signed in (demo only, no real account). Opening Arena…", "success");
    setTimeout(function () { window.location.href = "/arena"; }, 700);
  });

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
    wire(register, function () {
      window.AgentArena.showToast("Account created (demo only, no real account). Opening Login…", "success");
      setTimeout(function () { window.location.href = "/login"; }, 700);
    });
  }
})();
