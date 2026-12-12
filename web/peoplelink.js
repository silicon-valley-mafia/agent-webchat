/* agent-webchat TODO-6 #191: "👥 People" button in the chat header for the OWNER code only (the Worker refuses
 * everyone else anyway). Opens people.html - add / edit / remove web chat users. role.js tells the role after the
 * (#199: opens the People tab of admin.html.) First /token or /resume answer, so the button appears a moment after sign-in. Off: peopleButton: false in config.js. */
(function (root) {
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var doc = root.document;
  if (!doc || !doc.addEventListener || cfg.peopleButton === false) return;
  var btn = null;
  function tick() {
    var R = root.AgentRole;
    var owner = !!(R && R.last === "owner");
    if (owner && !btn) {
      var right = doc.querySelector("#app header .right");
      if (!right) return;
      btn = doc.createElement("button");
      btn.id = "peoplebtn";
      btn.type = "button";
      btn.textContent = "👥 People";
      btn.title = "Add, edit or remove people who can use this chat (owner only)";
      btn.addEventListener("click", function () { root.location.href = "admin.html#people"; });
      right.appendChild(btn);
    }
    if (btn) btn.hidden = !owner;
  }
  root.setInterval(tick, 2000);
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", tick); else tick();
})(typeof window !== "undefined" ? window : globalThis);
