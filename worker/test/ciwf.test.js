// TODO #24 queue item 2 (2026-12-04): CI guards for .github/workflows/worker.yml.
// (a) pull requests that touch any web/ file run the tests (the old fixed list of web/*.js files missed new ones);
// (b) every worker/test/*.test.js file actually runs: named in the workflow's node --test line, or imported
//     (directly or through other test files) by one that is.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const wf = fs.readFileSync(new URL("../../.github/workflows/worker.yml", import.meta.url), "utf8");
const dir = new URL("./", import.meta.url);

test("pull_request paths cover worker/**, web/** and the workflow itself", () => {
  const m = /\n  pull_request:\n(?:\s*#.*\n)*    paths: \[([^\]]*)\]/.exec(wf);
  assert.ok(m, "pull_request.paths found");
  const paths = m[1].split(",").map((x) => x.trim().replace(/^"|"$/g, ""));
  for (const p of ["worker/**", "web/**", ".github/workflows/worker.yml"]) assert.ok(paths.includes(p), p);
});

test("push to main still deploys only on worker changes", () => {
  const m = /\n  push:\n    branches: \[main\]\n    paths: \[([^\]]*)\]/.exec(wf);
  assert.ok(m);
  assert.ok(!m[1].includes("web/"), "web/ changes go out through Pages, not a Worker deploy");
});

test("every worker/test/*.test.js runs in CI (named in worker.yml or imported by one that is)", () => {
  const run = /node --test ((?:test\/[\w.-]+\.test\.js ?)+)/.exec(wf);
  assert.ok(run, "node --test line found");
  const seen = new Set(), todo = run[1].trim().split(/\s+/).map((f) => f.replace(/^test\//, ""));
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    assert.ok(fs.existsSync(new URL(f, dir)), "listed test file exists: " + f);
    seen.add(f);
    const src = fs.readFileSync(new URL(f, dir), "utf8");
    for (const m of src.matchAll(/^import\s+(?:[^"';]*?\s+from\s+)?["']\.\/([\w.-]+\.test\.js)["']/gm)) todo.push(m[1]);
  }
  const all = fs.readdirSync(dir).filter((f) => f.endsWith(".test.js"));
  const missing = all.filter((f) => !seen.has(f));
  assert.deepEqual(missing, [], "test files CI never runs");
});
