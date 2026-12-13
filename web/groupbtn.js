// W2 (2026-12-13): the 🧪 Group button, moved out of index.html (inline onclick + inline script are blocked by the CSP).
// groupChat: false in config.js hides it; otherwise a click opens group.html.
(function () {
  var b = document.getElementById("groupbtn");
  if (!b) return;
  if ((window.AGENT_WEBCHAT_CONFIG || {}).groupChat === false) { b.hidden = true; return; }
  b.addEventListener("click", function () { location.href = "group.html"; });
})();
