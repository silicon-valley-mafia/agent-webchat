// W5 follow-up (Deepesh 2026-12-14: "a cap that can be changed in settings" + swift control in an emergency):
// config/people.json uploadDefaultMB, set from the admin page Settings tab (owner only), wins over the Worker var.
// Imported from pin.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker, { uploadRules } from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache, normalizeConfig, uploadDefaultMB, envUploadDefaultMB } from "../src/config.js";
import { applyAdminChange, adminView } from "../src/adminpage.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const P = (slug, admin) => ({ slug, name: slug, admin: !!admin });

test("W5b config: uploadDefaultMB 0-100000 kept (0 = no cap), junk dropped", () => {
  assert.equal(normalizeConfig({ uploadDefaultMB: 250 }).uploadDefaultMB, 250);
  assert.equal(normalizeConfig({ uploadDefaultMB: 0 }).uploadDefaultMB, 0);
  for (const bad of [-1, 100001, 2.5, "50", null, true]) assert.equal("uploadDefaultMB" in normalizeConfig({ uploadDefaultMB: bad }), false, String(bad));
});

test("W5b precedence: person uploadMaxMB > people.json uploadDefaultMB > Worker var > 100; admins never capped", () => {
  assert.equal(uploadDefaultMB({}, undefined), 100);
  assert.equal(uploadDefaultMB({ PERSON_UPLOAD_DEFAULT_MB: "300" }, {}), 300);
  assert.equal(uploadDefaultMB({ PERSON_UPLOAD_DEFAULT_MB: "300" }, { uploadDefaultMB: 40 }), 40, "settings win over the Worker var");
  assert.equal(uploadDefaultMB({ PERSON_UPLOAD_DEFAULT_MB: "300" }, { uploadDefaultMB: 0 }), null, "0 = no cap");
  assert.equal(uploadDefaultMB({ PERSON_UPLOAD_DEFAULT_MB: "off" }, {}), null);
  assert.equal(envUploadDefaultMB({ PERSON_UPLOAD_DEFAULT_MB: "junk" }), 100);
  const env = { ACCESS_CODE: "o", DIRECTLINE_SECRET: "s" };
  const cfg = { data: normalizeConfig({ uploadDefaultMB: 40, people: { h: { uploadMaxMB: 20 } } }) };
  assert.equal(uploadRules(env, "x", P("nobody"), cfg).maxMB, 40);
  assert.equal(uploadRules(env, "x", P("h"), cfg).maxMB, 20);
  assert.equal(uploadRules(env, "x", P("boss", true), cfg).maxMB, null);
  assert.equal(uploadRules(env, "x", P("nobody"), { data: normalizeConfig({ uploadDefaultMB: 0 }) }).maxMB, null);
});

test("W5b pure: setUploadDefault sets / switches off / removes; bad values refused", () => {
  const raw = { people: { ravi: { name: "Ravi" } } };
  assert.equal(applyAdminChange(raw, { op: "setUploadDefault", mb: 150 }).raw.uploadDefaultMB, 150);
  assert.equal(applyAdminChange(raw, { op: "setUploadDefault", mb: "75" }).raw.uploadDefaultMB, 75);
  assert.equal(applyAdminChange(raw, { op: "setUploadDefault", mb: 0 }).raw.uploadDefaultMB, 0);
  const off = applyAdminChange({ uploadDefaultMB: 9, people: {} }, { op: "setUploadDefault", mb: null }).raw;
  assert.equal("uploadDefaultMB" in off, false);
  for (const bad of [-1, 100001, 2.5, "x", "1e3"]) assert.equal(applyAdminChange(raw, { op: "setUploadDefault", mb: bad }).error, "bad_mb", String(bad));
  assert.equal(raw.uploadDefaultMB, undefined, "input not modified");
  const v = adminView({ uploadDefaultMB: 0 }, { PERSON_UPLOAD_DEFAULT_MB: "100", ACCESS_CODE: "o" }, []);
  assert.deepEqual([v.shared.uploadDefaultMB, v.shared.envUploadDefaultMB], [0, 100]);
});

// ---------- through main.js: owner one click -> the next begin uses it ----------
let file, puts;
function setup(raw) {
  _resetRateLimiter();
  _resetConfigCache();
  puts = [];
  file = { text: JSON.stringify(raw || {}), sha: "s1" };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/contents/config/people.json")) {
      if (init && init.method === "PUT") {
        const b = JSON.parse(init.body);
        puts.push(b);
        if (b.sha !== file.sha) return new Response("{}", { status: 409 });
        file = { text: Buffer.from(b.content, "base64").toString("utf8"), sha: "s" + (puts.length + 1) };
        return new Response(JSON.stringify({ commit: { sha: "c" + puts.length } }), { status: 200 });
      }
      const accept = (init && init.headers && (init.headers.Accept || init.headers.accept)) || "";
      if (/raw/.test(accept)) return new Response(file.text, { status: 200 });
      return new Response(JSON.stringify({ sha: file.sha, content: Buffer.from(file.text).toString("base64") }), { status: 200 });
    }
    if (u === "https://api.github.com/repos/o/art") return Response.json({ size: 1, default_branch: "main" });
    return new Response("{}", { status: 404 });
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }), ADMIN_PAGE_WHO: "admins",
  RATE_LIMIT_PER_MIN: "1000", API_RATE_LIMIT_PER_MIN: "1000", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "t", PEOPLE_WRITE_TOKEN: "w", FILE_READ_TOKEN: "r", ADMIN_UNTIL: String(Date.now() + 15 * 60000),
  ARTIFACT_REPO: "o/art", LOG_REPO_TOKEN: "t",
};
const post = async (path, code, body) => {
  const r = await worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "6.6.6.8", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};
const begin = (code, mb) => post("/artifact", code, { op: "begin", conversationId: "Conv-1", name: "f.bin", size: mb * 1048576 });

test("W5b POST /admin setUploadDefault: owner only; takes effect for the next upload; one click = no cap", async () => {
  setup({ people: { ravi: { adminPage: true } } });
  assert.equal((await begin("ravi-code", 101)).status, 413, "Worker default 100 MB");
  let r = await post("/admin", "ravi-code", { op: "setUploadDefault", mb: 0 });
  assert.deepEqual([r.status, r.j.error], [403, "owner_only"], "a delegated admin can't lift the cap");
  r = await post("/admin", "owner-code", { op: "setUploadDefault", mb: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.match(puts.at(-1).message, /^admin: upload cap off \(admin page, by deepesh\)$/);
  _resetConfigCache();
  assert.equal((await begin("ravi-code", 101)).status, 200, "no cap now");
  r = await post("/admin", "owner-code", { op: "setUploadDefault", mb: 10 });
  assert.match(puts.at(-1).message, /= 10 MB/);
  _resetConfigCache();
  assert.equal((await begin("ravi-code", 11)).status, 413);
  r = await post("/admin", "owner-code", { op: "setUploadDefault", mb: null });
  assert.equal("uploadDefaultMB" in JSON.parse(file.text), false, "back to the Worker default");
  assert.equal((await post("/admin", "owner-code", { op: "setUploadDefault", mb: -5 })).j.error, "bad_mb");
});

test("W5b page: Settings tab has the cap card with one-click No cap / Worker default", () => {
  const js = fs.readFileSync(new URL("../../web/admin.js", import.meta.url), "utf8");
  assert.ok(js.includes("function uploadCapCard(") && js.includes("sh.appendChild(uploadCapCard(s, isOwnerCode))"));
  assert.ok(js.includes('op: "setUploadDefault"') && js.includes('btn("\\u26d4 No cap", 0') && js.includes('btn("\\u21a9 Worker default", null'));
});
