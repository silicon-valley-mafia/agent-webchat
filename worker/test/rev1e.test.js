// W25 (owner yes 2026-12-14): worker.yml removes Worker secrets of a managed list whose GitHub secret is gone.
// Runs the step's real shell script with a fake `npx wrangler` on PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const wf = fs.readFileSync(new URL("../../.github/workflows/worker.yml", import.meta.url), "utf8");
function stepScript() {
  const i = wf.indexOf("- name: Remove Worker secrets whose GitHub secret is gone (W25)");
  assert.ok(i > 0, "W25 step exists");
  const lines = wf.slice(wf.indexOf("run: |", i)).split("\n").slice(1);
  const out = [];
  for (const l of lines) { if (l.trim() && !l.startsWith("          ")) break; out.push(l.slice(10)); }
  return out.join("\n");
}
function run(onWorker, flags, prune) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w25-"));
  const log = path.join(dir, "deleted.txt");
  fs.writeFileSync(path.join(dir, "npx"), `#!/bin/bash
if [ "$3" = "secret" ] && [ "$4" = "list" ]; then echo '${JSON.stringify(onWorker.map((name) => ({ name, type: "secret_text" })))}'; exit 0; fi
if [ "$3" = "secret" ] && [ "$4" = "delete" ]; then echo "$5" >> "${log}"; exit 0; fi
exit 1
`, { mode: 0o755 });
  const env = { PATH: dir + ":" + process.env.PATH, GITHUB_STEP_SUMMARY: path.join(dir, "sum.md"), PRUNE: prune };
  for (const f of ["HAS_ACCESS_CODES", "HAS_AGENTS", "HAS_AGENT_SECRETS", "HAS_ARTIFACT_TOKEN", "HAS_FILE_TOKEN", "HAS_SYSTEM_PAT", "HAS_PEOPLE_TOKEN", "HAS_OWNER_FILES", "HAS_LOG_TOKEN", "HAS_LOGS_APP", "HAS_OPS_APP"]) env[f] = flags[f] || "true";
  const out = execFileSync("bash", ["-c", stepScript()], { env, encoding: "utf8" });
  const deleted = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
  return { out, deleted, summary: fs.existsSync(env.GITHUB_STEP_SUMMARY) ? fs.readFileSync(env.GITHUB_STEP_SUMMARY, "utf8") : "" };
}

test("W25: only managed secrets whose GitHub secret is gone are removed; pepper / DL_* / always-set never", () => {
  const onWorker = ["ACCESS_CODES", "AGENTS", "OWNER_PEPPER", "IDENTITY_KEY", "DL_SPARK", "DIRECTLINE_SECRET", "ACCESS_CODE", "LOG_REPO_TOKEN"];
  const r = run(onWorker, { HAS_ACCESS_CODES: "false", HAS_AGENTS: "false", HAS_OWNER_FILES: "false" }, "on");
  assert.deepEqual(r.deleted, ["ACCESS_CODES", "AGENTS"], "OWNER_FILES is not on the Worker; nothing else is managed");
  assert.match(r.summary, /removed ACCESS_CODES AGENTS/);
});

test("W25: report mode (the default) deletes nothing and lists what would go; nothing stale = quiet", () => {
  let r = run(["ACCESS_CODES"], { HAS_ACCESS_CODES: "false" }, "report");
  assert.deepEqual(r.deleted, []);
  assert.match(r.out + r.summary, /would remove: ACCESS_CODES/);
  r = run(["ACCESS_CODES", "LOG_REPO_TOKEN"], {}, "on");
  assert.deepEqual(r.deleted, []);
  assert.match(r.out, /no stale Worker secrets/);
  assert.match(wf, /PRUNE: \$\{\{ vars\.W25_PRUNE \|\| 'report' \}\}/);
});
