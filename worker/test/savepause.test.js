// Bug hunt 9 (2026-12-13): /save retried a lost race instantly; GitHub can answer the re-read right after a
// conflicting write with the OLD sha, so every retry conflicted again and the save failed (github_conflict).
import { test } from "node:test";
import assert from "node:assert/strict";
import { overwriteFile } from "../src/save.js";

test("save: a conflict is retried after a pause, so a stale re-read doesn't fail the save", async () => {
  // GitHub model: file at sha "new" (someone else just wrote it); reads within 120 ms of our failed write still say "old".
  let lastConflict = 0, puts = 0;
  globalThis.fetch = async (url, init = {}) => {
    if (!init.method || init.method === "GET") {
      const stale = Date.now() - lastConflict < 120;
      return Response.json({ sha: stale || puts === 0 ? "old" : "new", content: "" });
    }
    puts++;
    const b = JSON.parse(init.body);
    if (b.sha !== "new") { lastConflict = Date.now(); return new Response("{}", { status: 409 }); }
    return Response.json({ content: { sha: "s2" }, commit: { sha: "c2" } });
  };
  const env = { LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t", RETRY_WAIT_MS: "200" };
  const r = await overwriteFile(env, "logs/x/f.md", "hello", "msg");
  assert.equal(r.error, undefined, JSON.stringify(r));
  assert.equal(r.status, "updated");
  assert.equal(puts, 2, "one lost race, then a write with the fresh sha");
});
