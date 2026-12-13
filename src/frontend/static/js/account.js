/* AgentArena — the navbar's account area (S-07): "Sign out" posts to the account API.
   The token comes from GET /api/auth/me right before the post, so a page left open for a long
   time still signs out. */
(function () {
  "use strict";

  var button = document.getElementById("signOut");
  if (!button) return;

  function csrfToken() {
    return fetch("/api/auth/me", { headers: { Accept: "application/json" } })
      .then(function (res) { return res.json(); })
      .then(function (body) { return body.csrf_token; });
  }

  button.addEventListener("click", function () {
    button.disabled = true;
    csrfToken()
      .then(function (token) {
        return fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRFToken": token } });
      })
      .then(function (res) {
        if (!res.ok) throw new Error("logout " + res.status);
        window.location.reload();
      })
      .catch(function () {
        button.disabled = false;
        window.AgentArena.showToast("Could not sign out. Check the connection and try again.", "danger");
      });
  });
})();
