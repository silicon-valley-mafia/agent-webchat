def edit(path, old, new):
    s = open(path, encoding="utf-8").read()
    assert s.count(old) == 1, (path, old[:90])
    s = s.replace(old, new)
    open(path, "w", encoding="utf-8").write(s)

OLD = """  function prompts(scope) {
    var n = 0;
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__bubble--from-user .webchat__bubble__content"), function (c) {
      var src = c.querySelector(".webchat__text-content");
      if (!src) return;
      var key = src.textContent || "";
      if (!key.trim()) return;
      var view = c.querySelector(".aw-prompt");
      if (view && c.__awKey === key && c.__awFrom === "store") { src.classList.add("aw-src"); return; }
      // the exact text from the store (keeps line breaks, indentation, the session header); else what is shown
      var shown = domText(src);
      var act = storeAct(shown, true);
      if (view && c.__awKey === key && !act) { src.classList.add("aw-src"); return; }
      var raw = act ? actText(act) : shown;
      c.__awFrom = act ? "store" : "dom";
      if (!view) { view = doc.createElement("div"); view.className = "aw-prompt aw-md"; src.parentNode.insertBefore(view, src.nextSibling); }
      view.innerHTML = renderPrompt(raw);
      view.setAttribute("data-aw-from", c.__awFrom);
      src.classList.add("aw-src");
      c.__awKey = key;"""

NEW = """  function prompts(scope) {
    var n = 0;
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__bubble--from-user .webchat__bubble__content"), function (c) {
      // #74: Web Chat shows a plain-text prompt as ONE .webchat__text-content element PER LINE. Only the first was
      // hidden before, so every later line stayed visible under the rendered copy ("last line repeated"). All of
      // them are the source now: all hidden, their lines joined.
      var srcs = Array.prototype.slice.call(c.querySelectorAll(".webchat__text-content"));
      if (!srcs.length) return;
      var hideAll = function () { srcs.forEach(function (x) { x.classList.add("aw-src"); }); };
      var key = srcs.map(function (x) { return x.textContent || ""; }).join("\\n");
      if (!key.trim()) return;
      var view = c.querySelector(".aw-prompt");
      if (view && c.__awKey === key && c.__awFrom === "store") { hideAll(); return; }
      // the exact text from the store (keeps line breaks, indentation, the session header); else what is shown
      var shown = srcs.map(domText).join("\\n");
      var act = storeAct(shown, true);
      if (view && c.__awKey === key && !act) { hideAll(); return; }
      var raw = act ? actText(act) : shown;
      c.__awFrom = act ? "store" : "dom";
      var last = srcs[srcs.length - 1];
      if (!view) { view = doc.createElement("div"); view.className = "aw-prompt aw-md"; last.parentNode.insertBefore(view, last.nextSibling); }
      view.innerHTML = renderPrompt(raw);
      view.setAttribute("data-aw-from", c.__awFrom);
      hideAll();
      c.__awKey = key;"""

edit("web/gfm.js", OLD, NEW)
edit("worker/test/pin.test.js",
     'import "./thinkpref75.test.js"; // #75 owner-only 💭 Show thinking switch\n',
     'import "./thinkpref75.test.js"; // #75 owner-only 💭 Show thinking switch\n'
     'import "./prompt74.test.js"; // #74 multi-line prompt: every line once\n')
print("patched")
