// TODO #3 part 3: 💭 reasoning files (thinking/) inside History View / Download (/transcript) and ⬇ Download / 💾 Save
// (/export {thinking: true}). Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { addThinking, thinkingFiles, thinkingBody } from "../src/reasoning.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const FOLDER = "logs/1/2026-11-29/1000-deepesh--Conv-1";
const THINK = "# 💭 Reasoning · FYP\n\n| | |\n|---|---|\n| Person | Deepesh |\n\nWritten by the web page.\n\n---\n\nI should greet.\nTwo lines.\n";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  LOG_REPO: "o/logs",
  LOG_REPO_TOKEN: "t",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
let graphql;
function mock() {
  _resetRateLimiter();
  graphql = 0;
  globalThis.fetch = async (url) => {
    url = String(url);
    if (url === "https://api.github.com/graphql") {
      graphql++;
      return Response.json({ data: { repository: { object: { entries: [
        { name: "0000-session.md", type: "blob", object: { text: "# Conversation\n\n| Conversation ID | `Conv-1` |\n" } },
        { name: "0001-100000-user.md", type: "blob", object: { text: "### 🧑 Deepesh · 10:00:00\n\nhi\n" } },
        { name: "0002-100020-agent.md", type: "blob", object: { text: "### 🤖 FYP · 10:00:20\n\nhello\n" } },
        { name: "thinking", type: "tree", object: { entries: [
          { name: "100015-ab12.md", type: "blob", object: { text: THINK } },
          { name: "notes.txt", type: "blob", object: { text: "ignored" } },
        ] } },
      ] } } } });
    }
    if (url.includes("/v3/directline/conversations/Conv-1/activities")) {
      return Response.json({ activities: [
        { id: "a1", type: "message", timestamp: "2026-11-29T04:30:00Z", from: { id: "dl_x", role: "user" }, text: "hi" },
        { id: "a2", type: "typing", timestamp: "2026-11-29T04:30:05Z", from: { id: "bot", name: "FYP" } },
        { id: "a3", type: "message", timestamp: "2026-11-29T04:30:20Z", from: { id: "bot", name: "FYP" }, text: "hello" },
      ] });
    }
    if (url.startsWith("https://api.github.com/")) return new Response("{}", { status: 404 });
    throw new Error("unexpected fetch " + url);
  };
}
const post = (path, body) =>
  worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": "owner-code", "CF-Connecting-IP": "6.6.6.6", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), env, {});

test("#3 part 3 pure: placed after the prompt it answered; header stripped; order kept", () => {
  const md = "# C\n\n---\n\n### 🧑 Deepesh · 10:00:00\n\nhi\n\n### 🤖 FYP · 10:00:20\n\nhello\n\n### 🧑 Deepesh · 10:05:00\n\nmore\n\n### 🤖 FYP · 10:05:30\n\nok\n";
  const out = addThinking(md, [
    { name: "100515-0002.md", text: "h\n---\nsecond" },
    { name: "100015-0001.md", text: THINK },
    { name: "095900-0000.md", text: "early" },
    { name: "bad.md", text: "x" },
  ]);
  const i = (s) => out.indexOf(s);
  assert.ok(i("> 💭 **Reasoning** · 09:59:00") < i("### 🧑 Deepesh · 10:00:00"), "before any prompt -> before the first message");
  assert.ok(i("### 🧑 Deepesh · 10:00:00") < i("> 💭 **Reasoning** · 10:00:15") && i("> 💭 **Reasoning** · 10:00:15") < i("### 🤖 FYP · 10:00:20"));
  assert.ok(i("### 🧑 Deepesh · 10:05:00") < i("> second") && i("> second") < i("### 🤖 FYP · 10:05:30"));
  assert.ok(out.includes("> I should greet.\n> Two lines.") && !out.includes("Written by the web page"), "only the text after ---");
  assert.ok(!out.includes("> x"), "bad names ignored");
  assert.equal(addThinking(md, []), md);
  assert.equal(thinkingBody("no header"), "no header");
  assert.deepEqual(thinkingFiles([{ name: "123456-abcd.md", type: "blob", object: { text: "t" } }, { name: "x.md", type: "blob" }, { name: "123456-abcd.md", type: "tree" }]), [{ name: "123456-abcd.md", text: "t" }]);
});

test("#3 part 3 /transcript (History View / Download) includes the reasoning, message count unchanged", async () => {
  mock();
  const r = await post("/transcript", { path: FOLDER });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.thinking, 1);
  assert.equal(j.files, 3, "thinking/ files are not message files");
  assert.ok(j.markdown.includes("| Messages | 2 |"));
  const m = j.markdown;
  assert.ok(m.indexOf("### 🧑 Deepesh · 10:00:00") < m.indexOf("> 💭 **Reasoning** · 10:00:15"));
  assert.ok(m.indexOf("> 💭 **Reasoning** · 10:00:15") < m.indexOf("### 🤖 FYP · 10:00:20"));
  assert.ok(!m.includes("ignored"));
  const off = await worker.fetch(new Request("https://w.example/transcript", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": "owner-code", "Content-Type": "application/json" },
    body: JSON.stringify({ path: FOLDER }),
  }), { ...env, THINKING_IN_TRANSCRIPT: "off" }, {});
  assert.ok(!(await off.json()).markdown.includes("💭"), "THINKING_IN_TRANSCRIPT = off");
});

test("#3 part 3 /export: only with {thinking: true} (⬇ Download, 💾 Save); /thinking's own folder lookup stays cheap", async () => {
  mock();
  const plain = await (await post("/export", { conversationId: "Conv-1" })).json();
  assert.equal(graphql, 0, "no extra read without thinking: true");
  assert.ok(!plain.markdown.includes("💭"));
  assert.equal(plain.folder, FOLDER);
  const withT = await (await post("/export", { conversationId: "Conv-1", thinking: true })).json();
  assert.equal(graphql, 1);
  assert.equal(withT.thinking, 1);
  const m = withT.markdown;
  assert.ok(m.indexOf("🧑 Deepesh · 10:00:00") < m.indexOf("> 💭 **Reasoning** · 10:00:15") && m.indexOf("> 💭 **Reasoning** · 10:00:15") < m.indexOf("🤖 FYP · 10:00:20"));
});

test("#3 part 3 page + Save ask for it", () => {
  const app = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  assert.ok(app.includes('api("/export", codeOf(current), { conversationId: current.conversationId, thinking: true })'));
  const main = fs.readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.ok(main.includes("JSON.stringify({ conversationId: id, thinking: true })"));
});
