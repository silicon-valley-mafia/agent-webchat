/* agent-webchat: TODO #50 - Copy / Reuse buttons on the messages you send.
 *
 * Every bubble you sent (".webchat__bubble--from-user") gets a small bar under it:
 *   Copy  - copies the text you typed (clipboard, with a fallback for older browsers)
 *   Reuse - puts that text back into the send box so you can edit and send it again
 * The session header added by header.js (#51) is not part of what you typed, so it is removed from the copy:
 *   "[session header]\n...\n[end of header]\n\n<your text>" -> "<your text>"
 * Bubbles without text (attachment only) get no bar. Works in every open chat (Chats sidebar #23) because it
 * watches the page for new bubbles. app.js is unchanged.
 * Off switch: copyPrompt: false in web/config.js.
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var api = {};
  var HEAD = "[session header]\n";
  var END = "\n[end of header]";
  /** Send box: multi-line (multilineInput: true, Web Chat 4.19 textarea) or single-line input. */
  var BOX_SEL = ".webchat__send-box-text-box__html-text-area, .webchat__send-box-text-box__input, .webchat__send-box textarea, .webchat__send-box input[type='text']";
  api.BOX_SEL = BOX_SEL;

  /** Pure: the text the person typed, without a #51 session header block on top. */
  function stripHeader0(text) {
    var t = String(text == null ? "" : text).replace(/\r\n/g, "\n");
    if (t.indexOf(HEAD) !== 0) return t.trim();
    var end = t.indexOf(END, HEAD.length - 1);
    if (end < 0) return t.trim();
    return t.slice(end + END.length).replace(/^\n+/, "").trim();
  }
  /** ...and a #37b "[route: coach]" line, so Copy / Reuse give back only what you typed. */
  // agent review (gaAA01): the route line and the session header can come in either order; stripping only one order
  // left an old "[route: x]" in Resend and route.js added a second one. Strip both, any order, until nothing changes.
  api.stripHeader = function (text) {
    var t = String(text == null ? "" : text), prev;
    for (var i = 0; i < 6; i++) {
      prev = t;
      t = stripHeader0(t.replace(/^\s+/, "")).replace(/^\[route: [A-Za-z0-9_-]+\][ \t]*(\r?\n|$)/, "");
      if (t === prev) break;
    }
    return t.trim();
  };

  function legacyCopy(doc, text) {
    var ta = doc.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    doc.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = doc.execCommand("copy"); } catch (e) {}
    ta.remove();
    return ok;
  }
  api.copy = function (text, btn) {
    var doc = root.document;
    var done = function () {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = "Copied \u2713";
      setTimeout(function () { btn.textContent = old; }, 1500);
    };
    var nav = root.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      return nav.clipboard.writeText(text).then(done, function () { if (legacyCopy(doc, text)) done(); });
    }
    if (legacyCopy(doc, text)) done();
    return Promise.resolve();
  };

  /** The send box of the chat that contains this bubble (or the first visible one). */
  function sendBox(bubble) {
    var doc = root.document;
    var sel = BOX_SEL;
    var n = bubble;
    while (n && n !== doc.body) {
      if (n.querySelector) {
        var box = n.querySelector(sel);
        if (box) return box;
      }
      n = n.parentNode;
    }
    var all = doc.querySelectorAll(sel);
    for (var i = 0; i < all.length; i++) if (all[i].offsetParent !== null) return all[i];
    return all[0] || null;
  }
  /** Sets a React-controlled input's value so Web Chat notices it. */
  api.fill = function (box, text) {
    if (!box) return false;
    var proto = box.tagName === "TEXTAREA" ? root.HTMLTextAreaElement : root.HTMLInputElement;
    var desc = proto && Object.getOwnPropertyDescriptor(proto.prototype, "value");
    if (desc && desc.set) desc.set.call(box, text); else box.value = text;
    box.dispatchEvent(new root.Event("input", { bubbles: true }));
    box.focus();
    try { box.setSelectionRange(text.length, text.length); } catch (e) {}
    return true;
  };

  /** Reuse: the typed text into the open chat's send box through Web Chat's store (like the File button), else the DOM box. */
  api.reuse = function (bubble) {
    var text = typedText(bubble), box = sendBox(bubble);
    var a = root.__agentWebchat, s = a && a.cur ? a.cur() : null;
    if (s && s.store && typeof s.store.dispatch === "function") {
      s.store.dispatch({ type: "WEB_CHAT/SET_SEND_BOX", payload: { text: text } });
      if (box) setTimeout(function () { try { box.focus(); box.setSelectionRange(text.length, text.length); } catch (e) {} }, 0);
      return true;
    }
    return api.fill(box, text);
  };

  function contentOf(b) { return b.querySelector(".webchat__bubble__content") || b; }
  function typedText(b) {
    // #56: gfm.js renders the prompt and keeps the raw text on the bubble
    if (typeof b.__awRaw === "string") return api.stripHeader(b.__awRaw);
    return api.stripHeader(contentOf(b).innerText || contentOf(b).textContent || "");
  }

  // ---------- #28 (owner OK 2026-11-29 12:12 IST): Resend under each prompt, Regenerate under the newest reply ----------
  // Copilot Studio has no "regenerate" API: both simply send the prompt again into the same chat (the agent also sees
  // its earlier answer). Sent through Web Chat's store like a typed message, so the session header (#51), pinned
  // text (#38) and the prompt queue (#35) all apply. Main chat only (needs __agentWebchat). Off: resendPrompt: false.
  function canSend() { var a = root.__agentWebchat; return cfg.resendPrompt !== false && !!a && typeof a.cur === "function"; }
  api.canSend = canSend;
  /** Sends text into the open chat; false when there is nothing to send or no chat. */
  api.resend = function (text) {
    var a = root.__agentWebchat, s = a && typeof a.cur === "function" ? a.cur() : null;
    var t = String(text == null ? "" : text).trim();
    if (!t || !s || !s.store || typeof s.store.dispatch !== "function") return false;
    // awResend (agent review 2026-12-14): app.js then leaves the staged files alone (Resend is text only)
    s.store.dispatch({ type: "WEB_CHAT/SEND_MESSAGE", payload: { text: t, method: "keyboard", channelData: { awResend: true } } });
    return true;
  };
  /** Pure: bubbles in page order [{user, text}] -> {bot, user}: the newest agent reply and the prompt before it, or null. */
  api.lastPair = function (list) {
    list = list || [];
    var bot = -1;
    for (var i = list.length - 1; i >= 0; i--) if (list[i] && !list[i].user) { bot = i; break; }
    if (bot < 0) return null;
    for (var j = bot - 1; j >= 0; j--) if (list[j] && list[j].user && list[j].text) return { bot: bot, user: j };
    return null;
  };
  /** Puts the one "Regenerate" button under the newest visible agent reply (moves it when a newer reply arrives). */
  api.placeRegen = function (scope) {
    var d = root.document;
    if (!d || typeof d.querySelector !== "function" || !canSend()) return false;
    var where = scope && typeof scope.querySelectorAll === "function" ? scope : d;
    if (typeof where.querySelectorAll !== "function") return false;
    var all = where.querySelectorAll(".webchat__bubble");
    var list = [], els = [];
    for (var i = 0; i < all.length; i++) {
      var b = all[i];
      if (b.offsetParent === null) continue; // a parked chat (Chats sidebar) or hidden
      var u = !!(b.classList && b.classList.contains("webchat__bubble--from-user"));
      list.push({ user: u, text: u ? typedText(b) : "" });
      els.push(b);
    }
    var p = api.lastPair(list), want = p ? els[p.bot] : null;
    var old = d.querySelector(".aw-regen");
    if (old && want && old.parentNode === want && old.__awFor === els[p.user]) return false;
    if (old) old.remove();
    if (!want) return false;
    var prompt = els[p.user];
    var bar = d.createElement("div");
    bar.className = "aw-ptools aw-regen";
    bar.__awFor = prompt;
    bar.appendChild(btn("\u21bb Regenerate", "Ask the agent the prompt before this reply again (same chat - it also sees this answer)", function () { api.resend(typedText(prompt)); }));
    want.appendChild(bar);
    return true;
  };

  function btn(label, title, onClick) {
    var x = root.document.createElement("button");
    x.type = "button";
    x.className = "aw-ptool";
    x.textContent = label;
    x.title = title;
    x.setAttribute("aria-label", title);
    x.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); onClick(x); });
    return x;
  }
  api.decorate = function (scope) {
    var list = (scope || root.document).querySelectorAll(".webchat__bubble--from-user");
    var added = 0;
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (b.__awPrompt) continue;
      if (!typedText(b)) continue; // attachment only, or not rendered yet
      b.__awPrompt = true;
      var bar = root.document.createElement("div");
      bar.className = "aw-ptools";
      (function (bubble) {
        bar.appendChild(btn("Copy", "Copy this prompt", function (x) { api.copy(typedText(bubble), x); }));
        bar.appendChild(btn("Reuse", "Put this prompt back in the send box to edit it and send it again", function () { api.reuse(bubble); }));
        // #28: Resend = the same prompt again, as it is (text only; attachments are not sent again)
        if (canSend()) bar.appendChild(btn("Resend", "Send this prompt again as it is (text only - attachments are not sent again)", function () { api.resend(typedText(bubble)); }));
      })(b);
      b.appendChild(bar);
      added++;
    }
    try { api.placeRegen(scope); } catch (e) {} // #28: never break the Copy / Reuse bars
    return added;
  };

  root.AgentCopyPrompt = api;
  if (cfg.copyPrompt === false) return;
  var doc = root.document;
  if (!doc || typeof root.MutationObserver !== "function") return;

  var css = doc.createElement("style");
  css.textContent =
    ".aw-ptools{display:flex;gap:6px;justify-content:flex-end;margin-top:2px;opacity:.55;transition:opacity .15s}" +
    ".webchat__bubble--from-user:hover .aw-ptools,.aw-ptools:focus-within{opacity:1}" +
    ".aw-ptool{font:inherit;font-size:11px;line-height:1.4;padding:1px 7px;border-radius:9px;border:1px solid currentColor;" +
    "background:transparent;color:inherit;cursor:pointer;opacity:.8}.aw-ptool:hover{opacity:1}" +
    ".aw-regen{justify-content:flex-start}.webchat__bubble:hover .aw-regen{opacity:1}" +
    "@media (hover:none){.aw-ptools{opacity:.8}}";
  (doc.head || doc.documentElement).appendChild(css);

  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; api.decorate(); }, 150);
  }
  function start() {
    if (root.AgentDom && root.AgentDom.watch) root.AgentDom.watch(schedule, { text: true }); // one shared observer (domwatch.js)
    else new root.MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true, characterData: true });
    schedule();
  }
  if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
})(typeof window !== "undefined" ? window : globalThis);
