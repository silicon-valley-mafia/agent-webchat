// TODO #7: per-person upload rules ("uploads": false, "uploadMaxMB", readOnly) for the GitHub copy of attachments.
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { uploadRules, uploadCheck } from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { normalizeConfig } from "../src/config.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ro-code": { name: "Ravi", role: "readOnly" }, "user-code": { name: "Abhinav" } }),
  ARTIFACT_REPO: "o/art",
  LOG_REPO_TOKEN: "t",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
const cfgOf = (people) => ({ data: normalizeConfig({ people }) });
const P = (slug, admin) => ({ slug, name: slug, admin: !!admin });

test("#7 config: uploads (boolean) and uploadMaxMB (1-100000 integer) kept, junk dropped", () => {
  const c = normalizeConfig({ people: { a: { uploads: false, uploadMaxMB: 50 }, b: { uploads: "no", uploadMaxMB: 0 }, c: { uploadMaxMB: 2.5 } } });
  assert.equal(c.people.a.uploads, false);
  assert.equal(c.people.a.uploadMaxMB, 50);
  assert.equal("uploads" in c.people.b, false);
  assert.equal("uploadMaxMB" in c.people.b, false);
  assert.equal("uploadMaxMB" in c.people.c, false);
});

test("#7 uploadRules: admin always on; readOnly and uploads:false off; maxMB passed through", () => {
  const cfg = cfgOf({ abhinav: { uploads: false }, harshay: { uploadMaxMB: 20 }, deepesh: { uploads: false } });
  assert.deepEqual(uploadRules(env, "owner-code", P("deepesh", true), cfg), { on: true, maxMB: null });
  assert.equal(uploadRules(env, "ro-code", P("ravi"), cfg).why, "read_only");
  assert.equal(uploadRules(env, "user-code", P("abhinav"), cfg).why, "uploads_off");
  assert.deepEqual(uploadRules(env, "x", P("harshay"), cfg), { on: true, maxMB: 20 });
  assert.deepEqual(uploadRules(env, "x", P("nobody"), cfg), { on: true, maxMB: 100 }); // W5: PERSON_UPLOAD_DEFAULT_MB (default 100)
  assert.deepEqual(uploadRules({ ...env, PERSON_UPLOAD_DEFAULT_MB: "off" }, "x", P("nobody"), cfg), { on: true, maxMB: null });
});

test("#7 uploadCheck: off -> 403; begin over the limit -> 413; put part beyond the limit -> 413; else null", () => {
  const MB = 1048576, pb = 70 * MB;
  assert.equal(uploadCheck({ on: false, why: "uploads_off" }, "/artifact", { op: "begin", size: 1 }, pb).status, 403);
  assert.equal(uploadCheck({ on: false, why: "read_only" }, "/artifact/put", { n: 1 }, pb).body.error, "read_only");
  assert.equal(uploadCheck({ on: true, maxMB: null }, "/artifact", { op: "begin", size: 9e12 }, pb), null);
  const r = { on: true, maxMB: 100 };
  assert.equal(uploadCheck(r, "/artifact", { op: "begin", size: 100 * MB }, pb), null);
  const big = uploadCheck(r, "/artifact", { op: "begin", size: 100 * MB + 1 }, pb);
  assert.equal(big.status, 413);
  assert.equal(big.body.error, "too_large_for_person");
  assert.equal(big.body.maxMB, 100);
  assert.equal(uploadCheck(r, "/artifact", { op: "manifest", size: 999 * MB }, pb), null);
  assert.equal(uploadCheck(r, "/artifact/put", { n: 2 }, pb), null); // 2 parts: could be <= 100 MB
  assert.equal(uploadCheck(r, "/artifact/put", { n: 3 }, pb).status, 413); // >= 140 MB + 1 byte
});

test("#7 routes: readOnly code is refused on /artifact and /artifact/put; others pass the rule check", async () => {
  _resetRateLimiter();
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  const post = (path, code, body) =>
    worker.fetch(new Request("https://w.example" + path, {
      method: "POST",
      headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "9.9.9.9", "Content-Type": "application/json" },
      body,
    }), env, {});
  const b = JSON.stringify({ op: "begin", conversationId: "C1abc", name: "a.txt", size: 10 });
  const r1 = await post("/artifact", "ro-code", b);
  assert.equal(r1.status, 403);
  assert.equal((await r1.json()).error, "read_only");
  const r2 = await post("/artifact/put?conversationId=C1abc&uploadId=x&name=a&i=1&n=1", "ro-code", "{}");
  assert.equal(r2.status, 403);
  const r3 = await post("/artifact", "user-code", b);
  assert.notEqual((await r3.json()).error, "read_only");
  const r4 = await post("/artifact", "owner-code", b);
  assert.notEqual(r4.status, 403);
});
