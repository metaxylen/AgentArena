/* AgentArena — login and register form behaviour (demo only, nothing is sent to the server) */
(function () {
  "use strict";

  function wire(form, onValid) {
    if (!form) return;
    var sent = false;
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (sent) return; /* second Enter or double tap: one request only */
      if (typeof form.beforeCheck === "function") form.beforeCheck();
      form.classList.add("was-validated");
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
