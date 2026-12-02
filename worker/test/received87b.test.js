// TODO-6 #87 part 2: web/received.js (banner for files an agent sent back) + the /log agentFiles.savedFiles list.
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../web/received.js";

const R = globalThis.AgentReceived;
const saved = (n, extra = {}) => ({ message: n, name: "report" + n + ".docx", repo: "silicon-valley-mafia/artifcats-2", path: "webchat-received/2026-12-03/x/000" + n + "-1-report" + n + ".docx", bytes: 2048, ...extra });

test("one saved file: names it, gives size and a link to the copy", () => {
  const m = R.message(R.pick({ saved: 1, savedFiles: [saved(4)], notSaved: [] }, "c1", {}));
  assert.match(m.text, /^📎 Agent file saved: report4\.docx \(2 KB\)\.$/);
  assert.equal(m.warn, false);
  assert.equal(m.links.length, 1);
  assert.equal(m.links[0].href, "https://github.com/silicon-valley-mafia/artifcats-2/blob/HEAD/webchat-received/2026-12-03/x/0004-1-report4.docx");
});

test("not saved: warns with the reason and tells the user to download now", () => {
  const m = R.message(R.pick({ saved: 0, notSaved: [{ message: 2, name: "big.zip", reason: "file is 30 MB, over the 2 MB limit for agent files (agentFilesMaxMB)" }] }, "c1", {}));
  assert.equal(m.warn, true);
  assert.match(m.text, /⚠ Agent file not saved: big\.zip — file is 30 MB, over the 2 MB limit/);
  assert.match(m.text, /Download it from the chat now/);
  assert.equal(m.links.length, 0);
});

test("mixed and many: counts, first three reasons, ellipsis", () => {
  const bad = [1, 2, 3, 4].map((n) => ({ message: n, name: "f" + n, reason: "r" + n }));
  const m = R.message(R.pick({ saved: 2, savedFiles: [saved(5), saved(6)], notSaved: bad }, "c1", {}));
  assert.match(m.text, /^📎 2 agent files saved to the artifacts repo\. ⚠ 4 agent files not saved: f1 \(r1\); f2 \(r2\); f3 \(r3\); …\./);
  assert.equal(m.links.length, 2);
});

test("the same report twice (retry) shows nothing the second time; other conversations are separate", () => {
  const seen = {};
  const af = { saved: 1, savedFiles: [saved(4)], notSaved: [] };
  assert.ok(R.message(R.pick(af, "c1", seen)));
  assert.equal(R.message(R.pick(af, "c1", seen)), null);
  assert.ok(R.message(R.pick(af, "c2", seen)));
});

test("older Worker (count only) still gets a banner, without links", () => {
  const m = R.message(R.pick({ saved: 3, notSaved: [] }, "c1", {}));
  assert.equal(m.text, "📎 3 agent files saved to the artifacts repo.");
  assert.equal(m.links.length, 0);
});

test("nothing to say / junk input", () => {
  assert.equal(R.message(R.pick(undefined, "c1", {})), null);
  assert.equal(R.message(R.pick({ saved: 0, notSaved: [] }, "c1", {})), null);
  assert.equal(R.message(R.pick({ savedFiles: "x", notSaved: [null, 5] }, "c1", {})), null);
});

test("links: path segments are encoded, bad repo names give no link", () => {
  assert.equal(R.link({ repo: "o/r", path: "a b/c#d.txt" }), "https://github.com/o/r/blob/HEAD/a%20b/c%23d.txt");
  assert.equal(R.link({ repo: "javascript:alert(1)//x", path: "p" }), "");
  assert.equal(R.link({ repo: "o/r" }), "");
  const m = R.message(R.pick({ saved: 1, savedFiles: [{ message: 1, name: "x", repo: "bad repo", path: "p", bytes: 1 }] }, "c", {}));
  assert.equal(m.links.length, 0);
});

test("sizes", () => {
  assert.equal(R.fmtBytes(500), "500 B");
  assert.equal(R.fmtBytes(1536), "1.5 KB");
  assert.equal(R.fmtBytes(3 * 1024 * 1024), "3 MB");
});
