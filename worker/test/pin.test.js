// TODO #38: 📌 pinned text (web/pin.js) added through web/header.js inside the session header block.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import "./feedback.test.js"; // 2026-11-29 batch: #69 feedback (the CI list in worker.yml stays unchanged)
import "./web77.test.js"; // 2026-11-29 batch: #62 verify, #3 thinking, #24 retry save, page script tags
import "./thinking.test.js"; // TODO #3: POST /thinking -> <session folder>/thinking/<HHMMSS>-<hex>.md
import "./pool.test.js"; // TODO #70: artifacts repo pool, storage notice, step D refusals
import "./reasoning.test.js"; // TODO #3 part 3: 💭 reasoning in History View / Download / Save
import "./history29.test.js"; // TODO #29: paged History
import "./colors56.test.js"; // TODO #56c: agent colours from the config repo
import "./manage20.test.js"; // TODO #20: Manage agents (hide / reorder / default, per browser)
import "./rules7.test.js"; // TODO #7: per-person upload rules
import "./gate7.test.js"; // TODO #7: code expiry + per-person rate limit
import "./extras.test.js"; // #28 ideas: draft autosave, reconnect banner, version stamp
import "./resend28.test.js"; // #28 resend / regenerate + #33 step 3 other devices
import "./thinkpref75.test.js"; // #75 owner-only 💭 Show thinking switch
import "./prompt74.test.js"; // #74 multi-line prompt: every line once
import "./skins26.test.js"; // #26 more skins, layouts (full redesigns), 🎨 menu
import "./skins26b.test.js"; // #26 round 2: 10 more skins + 7 more layouts
import "./skins26c.test.js"; // #26 round 3: 10 more skins + 7 more layouts
import "./skins26d.test.js"; // #26 round 4: 10 more skins + 7 more layouts
import "./audit26.test.js"; // #26 audit: contrast, avatar hiding, menu keyboard / placement, phones (web/skins-a11y.css)
import "./wccompat.test.js"; // any Web Chat version: 4.19+ class aliases, CDN fallbacks
import "./mobileenter146.test.js"; // #146 phones: Enter adds a new line in the send box / group box
import "./sendbutton150.test.js"; // #150 a Send button on every device (also when the microphone takes its place)
import "./attach104.test.js"; // #104 attachment name readable in your own bubble (every skin)
import "./phone190.test.js"; // #187 sidebar closed on phones, #189 paste image, #190 phone layout
import "./rev1c.test.js"; // agent review batch C: W13d W14a W17 W19 W20 W23
import "./people191.test.js"; // #191 People page: add / edit / remove users (worker/src/peopleadmin.js)

function page(cfg, header, store = new Map()) {
  const posted = [];
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", ...cfg },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    fetch: async () => ({ ok: true, clone() { return { json: async () => ({ token: "T1", conversationId: "C1", header }) }; } }),
    WebChat: { createDirectLine: (opts) => ({ token: opts.token, postActivity(a) { posted.push(a); return {}; } }) },
  };
  const ctx = vm.createContext({ window, Object, JSON, Promise, Number, Math, String, Map });
  for (const f of ["pin.js", "header.js"]) vm.runInContext(fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8"), ctx, { filename: f });
  return { window, posted, store };
}
async function open(p) {
  await p.window.fetch("https://w.example/token", {});
  return p.window.WebChat.createDirectLine({ token: "T1" });
}

test("#38 next message only: added once, then switched off", async () => {
  const p = page({}, null);
  p.window.AgentPin.set("_", { text: "Rules: answer in IST", mode: "once", on: true });
  const dl = await open(p);
  dl.postActivity({ type: "message", text: "a" });
  dl.postActivity({ type: "message", text: "b" });
  assert.equal(p.posted[0].text, "[session header]\n📌 pinned:\nRules: answer in IST\n[end of header]\n\na");
  assert.equal(p.posted[1].text, "b");
  assert.equal(p.window.AgentPin.get("_").on, false, "switched itself off");
  assert.equal(p.window.AgentPin.get("_").text, "Rules: answer in IST", "text kept for next time");
});

test("#38 every message: stays on; events untouched", async () => {
  const p = page({}, null);
  p.window.AgentPin.set("_", { text: "R", mode: "every", on: true });
  const dl = await open(p);
  dl.postActivity({ type: "event", name: "startConversation" });
  dl.postActivity({ type: "message", text: "a" });
  dl.postActivity({ type: "message", text: "b" });
  assert.equal(p.posted[0].text, undefined);
  assert.ok(p.posted[1].text.startsWith("[session header]\n📌 pinned:\nR\n"));
  assert.ok(p.posted[2].text.endsWith("\n\nb") && p.posted[2].text.includes("📌 pinned:"));
});

test("#38 with #62 identity and #51 text: one block, order identity, text, pin", async () => {
  const p = page({}, { text: "Team", every: 0, first: "ID" });
  p.window.AgentPin.set("_", { text: "PIN", mode: "once", on: true });
  const dl = await open(p);
  dl.postActivity({ type: "message", text: "m" });
  assert.equal(p.posted[0].text, "[session header]\nID\n\nTeam\n\n📌 pinned:\nPIN\n[end of header]\n\nm");
});

test("#38 per agent: the conversation's agent (agents.js map) decides which pin", async () => {
  const store = new Map([["agentConvAgent", JSON.stringify({ C1: "fyp" })]]);
  const p = page({}, null, store);
  p.window.AgentPin.set("spark", { text: "S", mode: "every", on: true });
  p.window.AgentPin.set("fyp", { text: "F", mode: "every", on: true });
  const dl = await open(p);
  dl.postActivity({ type: "message", text: "x" });
  assert.ok(p.posted[0].text.includes("📌 pinned:\nF\n"));
  assert.ok(!p.posted[0].text.includes("\nS\n"));
});

test("#38 off, empty, too long, switch", async () => {
  const off = page({ pinContext: false }, null);
  off.window.AgentPin.set("_", { text: "R", mode: "every", on: true });
  const d1 = await open(off);
  d1.postActivity({ type: "message", text: "a" });
  assert.equal(off.posted[0].text, "a", "pinContext: false");
  const empty = page({}, null);
  empty.window.AgentPin.set("_", { text: "   ", mode: "every", on: true });
  const d2 = await open(empty);
  d2.postActivity({ type: "message", text: "a" });
  assert.equal(empty.posted[0].text, "a", "blank text adds nothing");
  assert.equal(empty.window.AgentPin.norm({ text: "x".repeat(5000) }).text.length, 4000);
  assert.equal(empty.window.AgentPin.norm({ mode: "weird" }).mode, "once");
  const noHeader = page({ sessionHeader: false }, { text: "Team", every: 0 });
  noHeader.window.AgentPin.set("_", { text: "P", mode: "once", on: true });
  const d3 = await open(noHeader);
  d3.postActivity({ type: "message", text: "a" });
  assert.equal(noHeader.posted[0].text, "[session header]\n📌 pinned:\nP\n[end of header]\n\na", "sessionHeader: false drops #51 text, pin still works");
});
import "./rev1d.test.js"; // agent review batch D: low list
import "./rev1e.test.js"; // W25: stale Worker secrets removed
import "./rev1f.test.js"; // W11: access code not in cur(); admin asks once per browser session
import "./rev1g.test.js"; // W5: signed upload ticket + per-person default cap (100 MB, never LFS)
import "./rev1h.test.js"; // W5b: upload cap changeable on the admin page (owner, one-click off)
import "./rev1i.test.js"; // W6: wrong-code guard on every route, IPv6 per prefix, both configurable
import "./rev1j.test.js"; // W15: auto-reconnect through /resume + kill switch (global / per person)
import "./rev1k.test.js"; // 2026-12-14: add-on download sites (jsDelivr / unpkg) + admin order + CSP for KaTeX CSS/fonts
import "./outage-who.test.js"; // 2026-12-14: connection banner says who is down (internet / Worker / Microsoft)
import "./outage-group.test.js"; // 2026-12-14: the group page says who is down too (web/outage.js)
