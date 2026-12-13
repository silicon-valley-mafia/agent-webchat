// W5 (Deepesh 2026-12-14: approved, configurable, never Git LFS over 100 MB): /artifact begin signs a ticket; every
// /artifact/put and the manifest must carry it and stay inside it; people without their own uploadMaxMB get
// PERSON_UPLOAD_DEFAULT_MB (default 100, "off" = none); admins stay uncapped. Imported from pin.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker, { uploadRules, defaultUploadMB } from "../src/main.js";
import { _resetRateLimiter, signTicket, readTicket, partLimit, MAX_PART, MAX_BODY } from "../src/index.js";
import { normalizeConfig } from "../src/config.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "user-code": { name: "Abhinav" }, "ravi-code": { name: "Ravi" } }),
  ARTIFACT_REPO: "o/art",
  LOG_REPO_TOKEN: "t",
  RATE_LIMIT_PER_MIN: "1000",
  API_RATE_LIMIT_PER_MIN: "1000",
};
const MB = 1048576;
let puts;
function mock() {
  puts = [];
  globalThis.fetch = async (url, init = {}) => {
    if (url === "https://api.github.com/repos/o/art") return Response.json({ size: 1, default_branch: "main" });
    if (init.method === "PUT") {
      let body = init.body;
      if (body && typeof body.getReader === "function") body = await new Response(body).text();
      puts.push({ url: String(url), body });
      return new Response("{}", { status: 201 });
    }
    return new Response("{}", { status: 404 });
  };
}
const H = (code, ct = "application/json") => ({ Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "9.9.9.9", "Content-Type": ct });
async function begin(code, size, name = "f.bin") {
  _resetRateLimiter();
  mock();
  const r = await worker.fetch(new Request("https://w.example/artifact", { method: "POST", headers: H(code), body: JSON.stringify({ op: "begin", conversationId: "Conv-1", name, size }) }), env, {});
  return { status: r.status, j: await r.json() };
}
function put(code, j, q, body) {
  const qs = new URLSearchParams({ conversationId: "Conv-1", uploadId: j.uploadId, name: "f.bin", i: 1, n: j.parts, ...q });
  if (qs.get("ticket") === "") qs.delete("ticket");
  return worker.fetch(new Request("https://w.example/artifact/put?" + qs, { method: "POST", headers: { ...H(code, "text/plain"), "Content-Length": String(body.length) }, body }), env, {});
}
const manifest = (code, j, extra = {}) => worker.fetch(new Request("https://w.example/artifact", { method: "POST", headers: H(code), body: JSON.stringify({ op: "manifest", conversationId: "Conv-1", uploadId: j.uploadId, name: "f.bin", size: 3, parts: [{ bytes: 3, ok: true }], ticket: j.ticket, ...extra }) }), env, {});

test("W5: begin returns a signed ticket naming the upload; a forged or expired ticket is rejected", async () => {
  const { status, j } = await begin("user-code", 3);
  assert.equal(status, 200);
  assert.equal(typeof j.ticket, "string");
  const t = await readTicket(env, j.ticket);
  assert.deepEqual({ u: t.u, c: t.c, s: t.s, r: t.r, f: t.f, z: t.z, n: t.n }, { u: j.uploadId, c: "Conv-1", s: "abhinav", r: "o/art", f: "f.bin", z: 3, n: 1 });
  const [body, mac] = j.ticket.split(".");
  const forged = Buffer.from(JSON.stringify({ ...t, z: 10 * 1024 * MB })).toString("base64url") + "." + mac;
  assert.equal(await readTicket(env, forged), null, "changed body, same mac");
  assert.equal(await readTicket({ ...env, DIRECTLINE_SECRET: "other" }, j.ticket), null, "other key");
  assert.equal(await readTicket(env, j.ticket, Date.now() + 3 * 86400000), null, "expired after 2 days");
  assert.equal(await readTicket(env, body), null, "no mac");
});

test("W5: put without a ticket -> 400 ticket_required; nothing written", async () => {
  const { j } = await begin("user-code", 3);
  const r = await put("user-code", j, { ticket: "" }, "YWJj");
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, "ticket_required");
  assert.equal(puts.length, 0);
});

test("W5: put outside the ticket (n, name, upload id, person, repo) -> 403; nothing written", async () => {
  const { j } = await begin("user-code", 3);
  const { j: other } = await begin("user-code", 3);
  mock();
  for (const [q, code] of [
    [{ ticket: j.ticket, n: 2, i: 2 }, "user-code"],
    [{ ticket: j.ticket, name: "g.bin" }, "user-code"],
    [{ ticket: j.ticket, uploadId: other.uploadId }, "user-code"],
    [{ ticket: j.ticket }, "ravi-code"],
    [{ ticket: j.ticket, repo: "o/elsewhere" }, "user-code"],
  ]) {
    const r = await put(code, j, q, "YWJj");
    assert.equal(r.status, 403, JSON.stringify(q) + " " + code);
    assert.equal((await r.json()).error, "ticket_mismatch");
  }
  assert.equal(puts.length, 0);
});

test("W5: a body bigger than the ticket allows for that part -> 413; the right size passes", async () => {
  const { j } = await begin("user-code", 3);
  const big = await put("user-code", j, { ticket: j.ticket }, "YWJjZA==");
  assert.equal(big.status, 413);
  assert.equal((await big.json()).error, "too_large_for_ticket");
  assert.equal(puts.length, 0);
  const ok = await put("user-code", j, { ticket: j.ticket }, "YWJj");
  assert.equal(ok.status, 200);
  assert.equal(puts.length, 1);
  assert.ok(puts[0].url.includes("/repos/o/art/contents/"));
});

test("W5: partLimit = base64 of a full part, and of what is left for the last part", () => {
  const t = { n: 3, pb: 70 * MB, z: 150 * MB };
  assert.equal(partLimit(t, 1), 4 * Math.ceil(70 * MB / 3));
  assert.equal(partLimit(t, 2), 4 * Math.ceil(70 * MB / 3));
  assert.equal(partLimit(t, 3), 4 * Math.ceil(10 * MB / 3));
});

test("W5: the manifest needs the matching ticket", async () => {
  const { j } = await begin("user-code", 3);
  assert.equal((await manifest("user-code", j, { ticket: "" })).status, 400);
  assert.equal((await manifest("user-code", j, { size: 4 })).status, 403, "size differs from begin");
  assert.equal((await manifest("ravi-code", j)).status, 403, "other person");
  assert.equal(puts.length, 0);
  const ok = await manifest("user-code", j);
  assert.equal(ok.status, 200);
  assert.ok((await ok.json()).path.endsWith("/MANIFEST.md"));
});

test("W5: per-person default cap (100 MB, configurable, 'off' = none); admins uncapped; begin over it -> 413", async () => {
  const cfg = { data: normalizeConfig({ people: { h: { uploadMaxMB: 20 } } }) };
  const P = (slug, admin) => ({ slug, name: slug, admin: !!admin });
  assert.equal(defaultUploadMB({}), 100);
  assert.equal(defaultUploadMB({ PERSON_UPLOAD_DEFAULT_MB: "250" }), 250);
  for (const v of ["off", "0", "none", "OFF"]) assert.equal(defaultUploadMB({ PERSON_UPLOAD_DEFAULT_MB: v }), null, v);
  assert.equal(uploadRules(env, "x", P("nobody"), cfg).maxMB, 100);
  assert.equal(uploadRules(env, "x", P("h"), cfg).maxMB, 20, "own setting wins");
  assert.equal(uploadRules(env, "x", P("boss", true), cfg).maxMB, null, "admin never capped");
  assert.equal((await begin("user-code", 101 * MB)).status, 413);
  assert.equal((await begin("user-code", 100 * MB)).status, 200);
  assert.equal((await begin("owner-code", 101 * MB)).status, 200, "admin");
  const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, /^PERSON_UPLOAD_DEFAULT_MB = "100"/m);
  assert.match(toml, /^ARTIFACT_MAX_BYTES = "0"/m, "global cap stays off (TODO #5)");
});

test("W5: every part stays under 100 MB and goes through the contents API (never Git LFS)", async () => {
  assert.ok(MAX_PART < 100 * 1000 * 1000 && MAX_BODY <= 100 * 1000 * 1000);
  const { j } = await begin("owner-code", 250 * MB);
  assert.ok(j.parts >= 4 && j.partBytes <= MAX_PART);
  const src = fs.readFileSync(new URL("../src/artifacts.js", import.meta.url), "utf8");
  assert.equal(/git-lfs|\blfs\b/i.test(src.replace(/Git LFS is never used/g, "")), false);
  const files = fs.readFileSync(new URL("../../web/files.js", import.meta.url), "utf8");
  assert.ok(files.includes('"&ticket=" + encodeURIComponent(art.ticket)') && files.includes('ticket: art.ticket || ""'));
});
