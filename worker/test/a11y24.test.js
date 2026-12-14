// Agent review 2026-12-13 (TODO-6 REV1b), batch G: gaAA01's accessibility / performance list (report 2.4, fixed
// 2026-12-14): shared page watcher, dialogs (aria-modal, Tab trap, focus back), silent seconds counter, sidebar and
// pin chip repaint only on change, reduced motion, reasoning saved at most once a second.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

// ---- a very small fake DOM: just what domwatch.js / dialogs.js use ----
function makeDoc() {
  const doc = { listeners: {}, activeElement: null, visibilityState: "visible" };
  function el(tag, attrs = {}) {
    const e = {
      nodeType: 1, tagName: tag.toUpperCase(), attrs: { ...attrs }, children: [], parentNode: null, hidden: !!attrs.hidden,
      tabIndex: attrs.tabindex != null ? +attrs.tabindex : (/^(button|input|textarea|select)$/.test(tag) ? 0 : -1),
      get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === doc.body; },
      getAttribute(k) { return k in this.attrs ? String(this.attrs[k]) : null; },
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === "tabindex") this.tabIndex = +v; },
      hasAttribute(k) { return k in this.attrs; },
      removeAttribute(k) { delete this.attrs[k]; },
      appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; },
      closest(sel) {
        for (let n = this; n && n.nodeType === 1; n = n.parentNode) {
          if (sel === "[hidden]" && n.hidden) return n;
          if (sel === "[data-aw-quiet]" && "data-aw-quiet" in n.attrs) return n;
          if (sel.indexOf("role='dialog'") >= 0 && n.attrs.role === "dialog") return n;
        }
        return null;
      },
      all() { return this.children.flatMap((c) => [c, ...c.all()]); },
      querySelectorAll(sel) {
        if (sel.indexOf("role='dialog'") >= 0) return this.all().filter((n) => n.attrs.role === "dialog");
        return this.all().filter((n) => /^(BUTTON|INPUT|TEXTAREA|SELECT)$/.test(n.tagName) && !("disabled" in n.attrs));
      },
      focus() { doc.activeElement = this; },
    };
    return e;
  }
  doc.body = el("body");
  doc.el = el;
  doc.addEventListener = (t, f) => { (doc.listeners[t] = doc.listeners[t] || []).push(f); };
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  return doc;
}
function run(file, window) {
  const ctx = vm.createContext({ window, Object, JSON, Number, String, Array, Promise, Math, Date, RegExp, setTimeout, clearTimeout, console });
  vm.runInContext(read("web/" + file), ctx, { filename: file });
  return window;
}

test("a11y 2.4: every file this batch touched still parses", () => {
  for (const f of ["domwatch.js", "dialogs.js", "app.js", "rail.js", "pin.js", "thinking.js", "copyprompt.js", "gfm.js", "planboard.js",
    "starters.js", "timestamps.js", "extras.js", "mobileenter.js", "sendbutton.js", "config.js"]) {
    assert.doesNotThrow(() => new vm.Script(read("web/" + f), { filename: f }), f);
  }
});

test("a11y 2.4 domwatch: one observer; text batches wake only text subscribers; quiet widgets wake nobody", () => {
  const doc = makeDoc();
  let observed = null;
  const window = { AGENT_WEBCHAT_CONFIG: {}, document: doc, console: { error() {} },
    MutationObserver: class { constructor(f) { this.f = f; } observe(t, o) { observed = { t, o }; } } };
  run("domwatch.js", window);
  const D = window.AgentDom;
  assert.ok(D && observed && observed.t === doc.body);
  assert.equal(observed.o.characterData, true);
  assert.deepEqual([...observed.o.attributeFilter], ["hidden", "open"]);
  const calls = { child: 0, text: 0, attrs: 0 };
  D.watch(() => calls.child++);
  D.watch(() => calls.text++, { text: true });
  D.watch(() => calls.attrs++, { attrs: true });
  const chat = doc.body.appendChild(doc.el("div"));
  const work = doc.body.appendChild(doc.el("span", { "data-aw-quiet": "" }));
  D.dispatch([{ type: "characterData", target: { nodeType: 3, parentNode: chat } }]);
  assert.deepEqual(calls, { child: 0, text: 1, attrs: 0 });
  D.dispatch([{ type: "childList", target: chat }]);
  assert.deepEqual(calls, { child: 1, text: 2, attrs: 1 });
  D.dispatch([{ type: "childList", target: work }, { type: "characterData", target: { nodeType: 3, parentNode: work } }]);
  assert.deepEqual(calls, { child: 1, text: 2, attrs: 1 }, "the seconds counter / sidebar / chip / reasoning box repainting wakes nobody");
  D.dispatch([{ type: "attributes", target: chat }]);
  assert.deepEqual(calls, { child: 1, text: 2, attrs: 2 });
  D.watch(() => { throw new Error("boom"); });
  assert.doesNotThrow(() => D.dispatch([{ type: "childList", target: chat }]), "one failing subscriber doesn't stop the others");
  assert.equal(calls.child, 2);
});

test("a11y 2.4 domwatch: domWatch false = no hub; every module keeps its own observer as fallback; load order", () => {
  const window = { AGENT_WEBCHAT_CONFIG: { domWatch: false }, document: makeDoc(), MutationObserver: class { observe() {} } };
  run("domwatch.js", window);
  assert.equal(window.AgentDom, undefined);
  for (const f of ["copyprompt.js", "gfm.js", "planboard.js", "starters.js", "timestamps.js", "extras.js", "mobileenter.js", "sendbutton.js"]) {
    const s = read("web/" + f);
    assert.match(s, /if \(root\.AgentDom && root\.AgentDom\.watch\) [^\n]*root\.AgentDom\.watch\(/, f + " uses the shared watcher");
    assert.match(s, /\n\s*else (if \([^\n]*?\) \{?\s*(var mo = )?)?new (root\.)?MutationObserver/, f + " keeps its own observer as the fallback");
  }
  const html = read("web/index.html");
  const at = (f) => html.indexOf('<script src="' + f + '"');
  assert.ok(at("domwatch.js") > 0 && at("domwatch.js") < at("extras.js") && at("dialogs.js") > 0 && at("dialogs.js") < at("agents.js"), "loaded before the modules that watch");
  const g = read("web/group.html");
  assert.ok(g.indexOf('src="domwatch.js"') > 0 && g.indexOf('src="dialogs.js"') > 0 && g.indexOf('src="domwatch.js"') < g.indexOf('src="mobileenter.js"'));
});

test("a11y 2.4 dialogs: aria-modal, focus moves in, Tab wraps both ways, focus goes back on close (hidden or removed)", () => {
  const doc = makeDoc();
  const window = { AGENT_WEBCHAT_CONFIG: {}, document: doc, queueMicrotask };
  run("dialogs.js", window);
  const A = window.AgentDialogs;
  const opener = doc.body.appendChild(doc.el("button"));
  opener.focus();
  doc.listeners.focusin.forEach((f) => f({ target: opener }));
  const dlg = doc.el("div", { role: "dialog" });
  const b1 = dlg.appendChild(doc.el("input")), b2 = dlg.appendChild(doc.el("button")), b3 = dlg.appendChild(doc.el("button"));
  dlg.appendChild(doc.el("button", { disabled: "" }));
  doc.body.appendChild(dlg);
  A.sync();
  assert.equal(dlg.getAttribute("aria-modal"), "true");
  assert.equal(doc.activeElement, b1, "focus moved into the panel");
  const key = (shiftKey) => { const e = { key: "Tab", shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; A.onKey(e); return e; };
  b3.focus();
  assert.equal(key(false).defaultPrevented, true);
  assert.equal(doc.activeElement, b1, "Tab on the last wraps to the first");
  assert.equal(key(true).defaultPrevented, true);
  assert.equal(doc.activeElement, b3, "Shift+Tab on the first wraps to the last");
  b2.focus();
  assert.equal(key(false).defaultPrevented, false, "in the middle the browser moves on");
  opener.focus();
  key(false);
  assert.equal(doc.activeElement, b1, "focus outside the open panel is pulled back in");
  dlg.hidden = true;
  doc.activeElement = doc.body;
  A.sync();
  assert.equal(doc.activeElement, opener, "closing (hidden) gives focus back");
  dlg.hidden = false;
  A.sync();
  assert.equal(doc.activeElement, b1);
  dlg.remove();
  A.sync();
  assert.equal(doc.activeElement, opener, "closing (removed) gives focus back");
  assert.equal(key(false).defaultPrevented, false, "no panel open: Tab untouched");
  assert.equal(A.open().length, 0);
});

test("a11y 2.4 dialogs: a click outside makes the panel non-modal until focus comes back (no backdrop)", () => {
  const doc = makeDoc();
  const window = { AGENT_WEBCHAT_CONFIG: {}, document: doc, queueMicrotask };
  run("dialogs.js", window);
  const A = window.AgentDialogs;
  const send = doc.body.appendChild(doc.el("button"));
  const dlg = doc.el("div", { role: "dialog" });
  const inner = dlg.appendChild(doc.el("button"));
  doc.body.appendChild(dlg);
  A.sync();
  assert.equal(dlg.getAttribute("aria-modal"), "true");
  doc.listeners.pointerdown.forEach((f) => f({ target: inner }));
  assert.equal(dlg.getAttribute("aria-modal"), "true", "a click inside changes nothing");
  doc.listeners.pointerdown.forEach((f) => f({ target: send }));
  assert.equal(dlg.getAttribute("aria-modal"), null, "clicked outside: no longer claims to be modal");
  send.focus();
  const e = { key: "Tab", shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  A.onKey(e);
  assert.equal(e.defaultPrevented, false, "Tab is not pulled back into a panel the user left");
  doc.listeners.focusin.forEach((f) => f({ target: inner }));
  assert.equal(dlg.getAttribute("aria-modal"), "true", "focus back inside: modal again");
  const pre = doc.el("div", { role: "dialog", "aria-modal": "true" });
  doc.body.appendChild(pre);
  A.sync();
  doc.listeners.pointerdown.forEach((f) => f({ target: send }));
  assert.equal(pre.getAttribute("aria-modal"), "true", "a panel that set aria-modal itself keeps it");
});

test("a11y 2.4: the note says \"Agent finished\" only when the chat on screen stopped working", () => {
  const app = read("web/app.js");
  assert.match(app, /s && s\.conversationId === workConv \? "Agent finished"/);
  assert.match(app, /workConv = s\.conversationId;\s*sayWork\("Agent is working" \+ more\);/);
});

test("a11y 2.4 dialogs: a panel's own focus is kept, a module's focus after close is kept; off switch", () => {
  const doc = makeDoc();
  const window = { AGENT_WEBCHAT_CONFIG: {}, document: doc, queueMicrotask };
  run("dialogs.js", window);
  const opener = doc.body.appendChild(doc.el("button"));
  const box = doc.body.appendChild(doc.el("textarea"));
  opener.focus();
  const dlg = doc.el("div", { role: "dialog" });
  dlg.appendChild(doc.el("button"));
  const ta = dlg.appendChild(doc.el("textarea"));
  doc.body.appendChild(dlg);
  ta.focus();
  window.AgentDialogs.sync();
  assert.equal(doc.activeElement, ta);
  dlg.hidden = true;
  box.focus(); // e.g. insert.js puts focus in the send box after inserting
  window.AgentDialogs.sync();
  assert.equal(doc.activeElement, box);
  const w2 = { AGENT_WEBCHAT_CONFIG: { dialogFocus: false }, document: makeDoc() };
  run("dialogs.js", w2);
  assert.equal(w2.AgentDialogs, undefined);
});

test("a11y 2.4: silent timer + a note that speaks only on real changes; sidebar / chip / reduced motion wiring", () => {
  for (const f of ["web/index.html", "templates/v2-fluent-copilot/index.html"]) {
    assert.match(read(f), /<span id="workstate" hidden role="timer" aria-live="off" data-aw-quiet><\/span>/, f);
  }
  const app = read("web/app.js");
  assert.match(app, /n\.setAttribute\("aria-live", "polite"\)/);
  assert.match(app, /function sayWork\(t\) \{\s*if \(t === workSaid\) return;/);
  assert.match(app, /sayWork\("Agent is working" \+ more\)/, "the spoken text has no seconds in it");
  assert.match(read("web/app.css"), /\.aw-sr \{ position: absolute; width: 1px; height: 1px;/);
  assert.match(read("web/rail.css"), /@media \(prefers-reduced-motion: reduce\) \{ \.railwork \{ animation: none; \} \}/);
  const rail = read("web/rail.js");
  assert.match(rail, /if \(real\.__awKey === key && real\.__awHtml === real\.innerHTML\) return;/);
  assert.match(rail, /refocus\(real, spot\);/);
  assert.match(rail, /b\.setAttribute\("data-key", "c:" \+ id\);/);
  assert.doesNotMatch(rail, /els\.list\.innerHTML = ""/);
  const pin = read("web/pin.js");
  assert.match(pin, /if \(chip\.getAttribute\("data-words"\) !== words/);
  assert.match(pin, /var a2 = api\.agentOf\(""\), q = api\.get\(a2\); q\.on = false; api\.set\(a2, q\);/);
  assert.match(read("templates/v2-fluent-copilot/index.html"), /"wccompat\.js", "domwatch\.js", "dialogs\.js", "groupbtn\.js"/);
});

test("a11y 2.4 reasoning: streamed chunks don't rewrite localStorage; at most once a second, at once when finished", () => {
  let writes = 0;
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { writes++; store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const timers = [];
  const window = { AGENT_WEBCHAT_CONFIG: { thinkingLog: false, showThinking: false }, localStorage, addEventListener() {} };
  const ctx = vm.createContext({ window, Object, JSON, Number, String, Array, Promise, Math, Date, RegExp, console,
    setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: () => {} });
  vm.runInContext(read("web/thinking.js"), ctx, { filename: "thinking.js" });
  const T = window.AgentThinking;
  const chunk = (t) => T.take({ type: "typing", text: t, conversation: { id: "c1" }, channelData: { streamType: "informative", streamId: "s1" } });
  chunk("a");
  chunk("ab");
  chunk("abc");
  assert.equal(writes, 0, "no write per chunk");
  assert.equal(T.entries("c1")[0].text, "abc", "the box still shows the live text");
  assert.equal(timers.length, 1, "one pending save");
  timers[0]();
  assert.equal(writes, 1);
  assert.equal(JSON.parse(store.agentThinking).c1[0].text, "abc");
  chunk("abcd");
  T.take({ type: "message", text: "answer", conversation: { id: "c1" } });
  assert.equal(writes, 2, "the finished entry is saved at once");
  assert.equal(JSON.parse(store.agentThinking).c1[0].text, "abcd");
  timers[1]();
  assert.equal(writes, 2, "the old pending save doesn't write again");
});

test("Mermaid pinned at 11.x >= 11.16.1 (past every published advisory fix) with its SRI hash, strict mode kept", () => {
  const g = read("web/gfm.js");
  const m = /lib\("mermaid@(\d+)\.(\d+)\.(\d+)\/dist\/mermaid\.min\.js", "(sha256-[A-Za-z0-9+/=]{44})"\)/.exec(g);
  assert.ok(m, "mermaid pin found");
  const v = [+m[1], +m[2], +m[3]];
  assert.ok(v[0] === 11 && (v[1] > 16 || (v[1] === 16 && v[2] >= 1)), "11.x at or after 11.16.1, got " + v.join("."));
  assert.equal(m[4], "sha256-WB7X10vZBI0OOpE2OSfXLvIpQtdyJUayf3zCnjU5Drg=");
  assert.match(g, /securityLevel: "strict"/);
});
