// TODO-6 #204 (2026-12-13): admin page asks before leaving a tab (or closing the page) with unsaved edits.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import "../../web/admin.js";

const A = globalThis.AgentAdmin;

test("#204 counts: form fields count, search / sort / sign-in fields do not", () => {
  assert.equal(A.counts("fname", "INPUT"), true);
  assert.equal(A.counts("rawtext", "TEXTAREA"), true);
  assert.equal(A.counts("", "select"), true, "unnamed fields in a row count too");
  for (const id of ["idlefind", "pfind", "psort", "acode", "code"]) assert.equal(A.counts(id, "INPUT"), false, id);
  assert.equal(A.counts("x", "BUTTON"), false);
  assert.equal(A.counts("x", "DIV"), false);
});

test("#204 leaveText: only when the tab being left has edits", () => {
  assert.equal(A.leaveText({}, "agents", "idle"), "");
  assert.equal(A.leaveText(null, "agents", "idle"), "");
  assert.equal(A.leaveText({ idle: true }, "agents", "idle"), "", "edits on another tab");
  assert.equal(A.leaveText({ agents: true }, "agents", "agents"), "", "same tab");
  assert.match(A.leaveText({ agents: true }, "agents", "idle"), /unsaved changes.*Leave it anyway\?/);
  assert.match(A.leaveText({ agents: true }, "agents", ""), /Close the page anyway\?/);
});

test("#204 admin.js wires hashchange + beforeunload through leaveText", () => {
  const src = fs.readFileSync(new URL("../../web/admin.js", import.meta.url), "utf8");
  assert.ok(/addEventListener\("beforeunload"/.test(src));
  assert.ok(/addEventListener\("hashchange", function \(\) \{\s*var to = api\.tab\(root\.location\.hash\), q = api\.leaveText\(/.test(src));
  assert.ok(src.includes("st.dirty = {}; // everything was redrawn"), "a reload clears the flags");
});
