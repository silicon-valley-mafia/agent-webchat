// TODO-6 #199: one admin page with tabs (#status, #people, #idle, #access); the People page moved into it.
// No browser in CI: the page wiring is checked on the HTML text (every id the two scripts use exists exactly once).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import "../../web/admin.js";
import "../../web/people.js";

const read = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const idsUsed = (src) => [...new Set([...src.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map((m) => m[1]))];

test("#199 admin.html holds both scripts' elements, each id once, and the four tabs", () => {
  const html = read("admin.html");
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  assert.deepEqual(dup, [], "duplicate ids: the admin and People scripts would fight over them");
  for (const f of ["admin.js", "people.js"]) {
    const missing = idsUsed(read(f)).filter((x) => !ids.includes(x));
    assert.deepEqual(missing, [], `${f} looks up ids that admin.html lacks`);
  }
  const shared = idsUsed(read("admin.js")).filter((x) => idsUsed(read("people.js")).includes(x));
  assert.deepEqual(shared, [], "admin.js and people.js must not share an element (sign-in, messages, reload)");
  for (const t of ["status", "people", "agents", "idle", "access"]) {
    assert.ok(html.includes(`href="#${t}" data-tab="${t}"`), "tab link " + t);
    assert.ok(html.includes(`data-panel="${t}"`), "panel " + t);
  }
  assert.ok(html.indexOf('src="admin.js"') < html.indexOf('src="people.js"'), "admin.js first: people.js borrows its sign-in");
  assert.match(html, /id="idlefind"/);
});

test("#199 people.html forwards to the People tab; the chat's 👥 button opens it", () => {
  const html = read("people.html");
  assert.match(html, /http-equiv="refresh" content="0; url=admin\.html#people"/);
  assert.match(html, /href="admin\.html#people"/);
  assert.ok(!/src="people\.js"/.test(html), "the old page is gone (one place to manage people)");
  assert.match(read("peoplelink.js"), /root\.location\.href = "admin\.html#people"/);
});

test("#199 helpers: tab from hash, readable quota, idle filter, chat address for invites", () => {
  const A = globalThis.AgentAdmin, P = globalThis.AgentPeople;
  assert.equal(A.tab("#idle"), "idle");
  assert.equal(A.tab("#PEOPLE"), "people");
  assert.equal(A.tab(""), "status");
  assert.equal(A.tab("#nope"), "status");
  assert.equal(A.quotaText({ logs: { remaining: 7998, limit: 8000 }, artifacts: { remaining: 8000, limit: 8000 } }),
    "logs 7998 of 8000 left · artifacts 8000 of 8000 left");
  assert.equal(A.quotaText({ ops: { error: "no app" } }), "ops no app");
  assert.equal(A.quotaText(null), "-");
  assert.equal(A.quotaText({}), "-");
  assert.ok(A.matches("Agent: baAB01", "ab01"));
  assert.ok(A.matches("Person: deepesh (owner)", "person  OWNER"));
  assert.ok(!A.matches("Agent: SPARK", "agent fyp"));
  assert.ok(A.matches("Agent: SPARK", ""));
  assert.equal(P.chatUrl("https://x.io/agent-webchat/admin.html#people"), "https://x.io/agent-webchat/");
  assert.equal(P.chatUrl("https://x.io/agent-webchat/people.html?a=1/2"), "https://x.io/agent-webchat/");
  assert.equal(P.chatUrl("https://x.io/agent-webchat/"), "https://x.io/agent-webchat/");
  assert.equal(P.chatUrl("https://x.io/agent-webchat/admin.html#people/x"), "https://x.io/agent-webchat/", "a / in the hash");
  assert.equal(typeof A.code, "function");
});
