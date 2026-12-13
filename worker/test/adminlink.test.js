// 2026-12-13 (owner 06:19 IST): on the chat page "(admin)" next to an admin code's name links to admin.html.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const APP = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
const SRC = /\n  function paintWho\(s\) \{[\s\S]*?\n  \}\n/.exec(APP)[0];

// A tiny DOM: text nodes and elements with attributes, enough for paintWho.
function run(s, cfg = {}) {
  const who = { kids: [], set textContent(v) { this.kids = v ? [{ text: v }] : []; }, appendChild(n) { this.kids.push(n); } };
  const document = {
    createTextNode: (t) => ({ text: t }),
    createElement: (tag) => ({ tag }),
  };
  const ctx = vm.createContext({ el: { who }, cfg, document });
  vm.runInContext(SRC + "\npaintWho(S);", Object.assign(ctx, { S: s }));
  return who.kids;
}
const text = (kids) => kids.map((k) => k.text !== undefined ? k.text : k.textContent).join("");

test("admin link: admin codes get '(admin)' linking to admin.html in a new tab", () => {
  const k = run({ name: "Deepesh", admin: true });
  assert.equal(text(k), "Deepesh (admin)");
  const a = k.find((x) => x.tag === "a");
  assert.ok(a, "admin is a link");
  assert.deepEqual([a.id, a.href, a.target, a.rel], ["adminlink", "admin.html", "_blank", "noopener"]);
});

test("admin link: normal codes, no name, and the off switch", () => {
  assert.equal(text(run({ name: "Ravi", admin: false })), "Ravi");
  assert.equal(run({ name: "Ravi" }).some((x) => x.tag), false, "no link for a normal code");
  assert.deepEqual(run({ name: "", admin: true }), [], "no name, nothing shown");
  const off = run({ name: "Deepesh", admin: true }, { adminLink: false });
  assert.equal(text(off), "Deepesh (admin)");
  assert.equal(off.some((x) => x.tag), false, "adminLink: false = plain text as before");
  // a name is never parsed as HTML
  assert.equal(run({ name: "<b>x</b>", admin: true })[0].text, "<b>x</b>");
});

test("admin link: wired in (header + config switch + CSS)", () => {
  assert.match(APP, /\n    paintWho\(s\);\n/);
  assert.doesNotMatch(APP, /s\.admin \? " \(admin\)"/, "old plain-text line gone");
  assert.match(fs.readFileSync(new URL("../../web/config.js", import.meta.url), "utf8"), /adminLink: true,/);
  assert.match(fs.readFileSync(new URL("../../web/app.css", import.meta.url), "utf8"), /#who a \{ color: inherit;/);
});
