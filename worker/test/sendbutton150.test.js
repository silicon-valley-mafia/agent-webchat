// TODO #150: a Send button on every device (web/sendbutton.js). Web Chat shows its microphone button IN PLACE OF the send
// button when speech recognition is available; on phones Enter adds a new line (#146), so there was no way to send.
// Imported from pin.test.js (CI list unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

// Minimal element: classes, attributes, children, listeners, querySelector by the selectors the module uses.
function el(tag, cls = "") {
  const e = {
    tagName: tag.toUpperCase(), className: cls, children: [], attrs: {}, listeners: {}, style: {}, innerHTML: "", type: "",
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    appendChild(c) { this.children.push(c); return c; },
    fire(t, ev = {}) { for (const fn of this.listeners[t] || []) fn(ev); },
    all() { return this.children.flatMap((c) => [c, ...c.all()]); },
    querySelector(sel) {
      const has = (c, k) => (" " + c.className + " ").includes(" " + k + " ");
      const ok = (c) => sel.split(",").some((s) => {
        s = s.trim();
        if (s.startsWith(".")) return has(c, s.slice(1));
        if (s === "textarea") return c.tagName === "TEXTAREA";
        if (s.startsWith("input")) return c.tagName === "INPUT";
        if (s.includes("icrophone")) return has(c, "mic");
        return false;
      });
      return this.all().find(ok) || null;
    },
  };
  return e;
}
function sendBox({ webchatSend = false, mic = true, text = true } = {}) {
  const box = el("div", "webchat__send-box"), main = el("div", "webchat__send-box__main");
  box.appendChild(main);
  main.appendChild(el("button", "webchat__upload-button"));
  if (text) main.appendChild(el("textarea"));
  if (mic) main.appendChild(el("button", "mic"));
  if (webchatSend) main.appendChild(el("button", "webchat__send-button"));
  return { box, main };
}
function page({ cfg = {}, boxes = [], store = null } = {}) {
  const head = el("head");
  const document = {
    body: {}, head, documentElement: head,
    createElement: (t) => el(t),
    addEventListener: () => {},
    querySelectorAll: (sel) => (sel === ".webchat__send-box" ? boxes : []),
  };
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", ...cfg },
    document,
    // Real browser (2026-12-09): the button text colour is black, the skin colour is on the SVG fill.
    getComputedStyle: () => ({ color: "rgb(0, 0, 0)", fill: window._fill || "rgb(22, 163, 74)" }),
    MutationObserver: function (cb) { this.observe = () => {}; window._mo = cb; },
    __agentWebchat: store ? { cur: () => ({ store }) } : undefined,
  };
  const ctx = vm.createContext({ window, setTimeout });
  vm.runInContext(web("sendbutton.js"), ctx, { filename: "sendbutton.js" });
  return { window, S: window.AgentSendButton, head };
}

test("#150 adds ONE Send button when the microphone took its place; none when Web Chat has its own", () => {
  const phone = sendBox({ mic: true });
  const pc = sendBox({ webchatSend: true, mic: false });
  const { S } = page({ boxes: [phone.box, pc.box] });
  // ensure() ran on start (body present)
  const ours = phone.main.children.filter((c) => c.className.includes("aw-send"));
  assert.equal(ours.length, 1, "one button next to the microphone");
  assert.equal(ours[0].className, "webchat__send-button aw-send", "Web Chat's class too, for app.js / starters.js");
  assert.equal(ours[0].getAttribute("aria-label"), "Send");
  assert.equal(ours[0].type, "button");
  assert.equal(ours[0].style.color, "rgb(22, 163, 74)", "takes the icon FILL colour, not the black button text");
  assert.equal(pc.main.children.filter((c) => c.className.includes("aw-send")).length, 0, "Web Chat's own button kept alone");
  assert.equal(S.ensure(), 0, "idempotent: a second pass adds nothing");
  assert.equal(S.state().added, 1);
});

test("#150 colour follows a skin change; unusable colours ignored", () => {
  const b = sendBox();
  const { S, window } = page({ boxes: [b.box] });
  const btn = b.main.children.find((c) => c.className.includes("aw-send"));
  window._fill = "rgb(136, 192, 208)"; // another skin
  S.ensure();
  assert.equal(btn.style.color, "rgb(136, 192, 208)");
  for (const bad of ["", "none", "transparent", "url(#g)", "rgba(0, 0, 0, 0)"]) assert.equal(S.usable(bad), false, bad);
  assert.equal(S.usable("#16a34a"), true);
  window._fill = "none"; // nothing usable: keep the last good colour
  S.ensure();
  assert.equal(btn.style.color, "rgb(136, 192, 208)");
});

test("#150 click submits through Web Chat's store; press keeps the keyboard open", () => {
  const sent = [];
  const store = { dispatch: (a) => sent.push(a) };
  const b = sendBox();
  const { S } = page({ boxes: [b.box], store });
  const btn = b.main.children.find((c) => c.className.includes("aw-send"));
  let prevented = 0;
  btn.fire("pointerdown", { preventDefault: () => prevented++ });
  btn.fire("mousedown", { preventDefault: () => prevented++ });
  assert.equal(prevented, 2, "focus stays in the text box");
  btn.fire("click");
  assert.equal(JSON.stringify(sent), JSON.stringify([{ type: "WEB_CHAT/SUBMIT_SEND_BOX", payload: { method: "button" } }]));
  assert.equal(S.state().clicks, 1);
});

test("#150 no chat yet: click does nothing; empty shell box gets no button; off switch", () => {
  const b = sendBox();
  const { S } = page({ boxes: [b.box] });
  assert.equal(S.submit(), false, "no store, no throw");
  const shell = sendBox({ text: false });
  assert.equal(S.needsButton(shell.box), false, "no text box = not a real send box yet");
  assert.equal(S.needsButton(null), false);
  const off = sendBox();
  const p = page({ cfg: { alwaysSendButton: false }, boxes: [off.box] });
  assert.equal(p.S.enabled(), false);
  assert.equal(p.S.ensure(), 0);
  assert.equal(off.main.children.some((c) => c.className.includes("aw-send")), false, "off = untouched");
});

test("#150 page wiring: index.html loads sendbutton.js before app.js; config key", () => {
  const at = (html, s) => html.indexOf('src="' + s + '"');
  const idx = web("index.html");
  assert.ok(at(idx, "sendbutton.js") > 0 && at(idx, "sendbutton.js") < at(idx, "app.js"));
  assert.ok(web("config.js").includes("alwaysSendButton: true"));
});
