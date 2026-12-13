// Bug hunt 11 (2026-12-13): a tab waking from sleep must not end a chat before its connection caught up.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import "../../web/idle.js";

const I = globalThis.AgentIdle;
const M = 60000;

test("idle: a long gap between checks (slept) gives a grace period; normal ticks don't", () => {
  const t0 = 1e12;
  assert.equal(I.wakeGrace(t0, t0 + M, 0), 0, "one-minute tick: no grace");
  assert.equal(I.wakeGrace(t0, t0 + 2 * M, 0), 0, "a late tick (2 min) is still awake");
  const g = I.wakeGrace(t0, t0 + 25 * 60 * M, 0);
  assert.equal(g, t0 + 25 * 60 * M + 2 * M, "woke after 25 h: 2 min grace");
  assert.equal(I.wakeGrace(t0 + 25 * 60 * M, t0 + 25 * 60 * M + M, g), g, "the next tick keeps the grace");
  assert.equal(I.wakeGrace(0, t0, 0), 0, "first check: no gap known");
});

test("idle: check() skips ending while in the grace period (wired)", () => {
  const src = fs.readFileSync(new URL("../../web/idle.js", import.meta.url), "utf8");
  assert.match(src, /graceUntil = wakeGrace\(lastTick, now, graceUntil\);\n    lastTick = now;\n    if \(now < graceUntil\) return;/);
});
