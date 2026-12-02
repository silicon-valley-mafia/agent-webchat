// TODO-6 #87 part 3: agent files over the Worker's cap are saved by the page through /artifact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { manifestText } from "../src/artifacts.js";
import "../../web/received.js";

const R = globalThis.AgentReceived;
const big = (n, extra = {}) => ({ message: n, name: "big" + n + ".zip", reason: "file is 30 MB, over the 2 MB limit for agent files (agentFilesMaxMB)", tooBig: true, id: "c|" + n, k: 0, ...extra });

test("rescueList: only tooBig items with an activity id and a sane index", () => {
  const items = { notSaved: [big(1), big(2, { id: "" }), big(3, { k: -1 }), big(4, { k: 99 }), { message: 5, name: "x", reason: "host" }, big(6, { tooBig: "yes" }), null] };
  assert.deepEqual(R.rescueList(items).map((f) => f.message), [1]);
  assert.deepEqual(R.rescueList(undefined), []);
});

test("attachmentUrl: newest activity with that id; https or data only", () => {
  const acts = [
    { id: "c|2", attachments: [{ contentUrl: "https://old.example/a" }] },
    { id: "c|1", attachments: [{ contentUrl: "http://plain.example/a" }, { contentUrl: "data:text/plain,hi" }] },
    { id: "c|2", attachments: [{ contentUrl: "https://directline.botframework.com/attachments/x/0?t=TOKEN" }] },
    { id: "c|3", attachments: [{ contentUrl: "javascript:alert(1)" }, { contentUrl: "blob:https://x/y" }] },
  ];
  assert.equal(R.attachmentUrl(acts, "c|2", 0), "https://directline.botframework.com/attachments/x/0?t=TOKEN", "page-side only: the token stays in the browser");
  assert.equal(R.attachmentUrl(acts, "c|1", 0), "");
  assert.equal(R.attachmentUrl(acts, "c|1", 1), "data:text/plain,hi");
  assert.equal(R.attachmentUrl(acts, "c|3", 0), "");
  assert.equal(R.attachmentUrl(acts, "c|3", 1), "");
  assert.equal(R.attachmentUrl(acts, "c|9", 0), "");
  assert.equal(R.attachmentUrl(acts, "c|2", 5), "");
  assert.equal(R.attachmentUrl(undefined, "c|2", 0), "");
});

test("banner: all failures rescuable → 'saving from this page', not a warning, stays up", () => {
  const items = R.pick({ saved: 0, notSaved: [big(1)] }, "c1", {});
  items.rescue = true;
  const m = R.message(items);
  assert.equal(m.text, "📎 Agent file big1.zip is over the Worker's limit — saving from this page instead…");
  assert.equal(m.warn, false);
  assert.equal(m.autoHide, false);
  const two = R.pick({ saved: 1, savedFiles: [{ message: 7, name: "ok.docx", repo: "o/r", path: "p/ok.docx", bytes: 10 }], notSaved: [big(2), big(3)] }, "c1", {});
  two.rescue = true;
  assert.match(R.message(two).text, /^📎 Agent file saved: ok\.docx \(10 B\)\. 📎 2 agent files are over the Worker's limit — saving from this page instead…$/);
});

test("banner: rescue off, or a non-rescuable failure among them → the normal warning", () => {
  const off = R.pick({ saved: 0, notSaved: [big(1)] }, "c1", {});
  assert.match(R.message(off).text, /^⚠ Agent file not saved: big1\.zip — file is 30 MB/);
  const mixed = R.pick({ saved: 0, notSaved: [big(1), { message: 2, name: "x.pdf", reason: "link host evil.example is not on the allowed list" }] }, "c1", {});
  mixed.rescue = true;
  const m = R.message(mixed);
  assert.equal(m.warn, true);
  assert.match(m.text, /⚠ 2 agent files not saved/);
  assert.equal(R.message(R.pick({ saved: 1, savedFiles: [{ message: 1, name: "a", repo: "o/r", path: "a", bytes: 1 }], notSaved: [] }, "c", {})).autoHide, true);
});

test("manifest: an agent file saved by the page says so", () => {
  const f = { name: "big.zip", safeName: "big.zip", type: "application/zip", size: 10, sha256: "", parts: [{ name: "big.zip", bytes: 10, sha256: "", ok: true }] };
  const person = { name: "Deepesh", slug: "deepesh" };
  const a = manifestText(person, "Conv-1", "20261203-040000-abcd", "webchat-uploads/x", { ...f, source: "agent" });
  assert.match(a, /\| Source \| \*\*sent by the agent\*\*, saved by Deepesh's web page \(over the Worker's agentFilesMaxMB\) \|/);
  assert.doesNotMatch(a, /Uploaded by/);
  const u = manifestText(person, "Conv-1", "20261203-040000-abcd", "webchat-uploads/x", f);
  assert.match(u, /\| Uploaded by \| Deepesh \|/);
});

// the app.js glue tests run with this file (CI list in worker.yml unchanged, runbook 10 §B.4)
import "./rescue87app.test.js";
