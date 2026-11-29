// TODO #62: identity header - written and signed by the Worker, first message only (src/identity.js, web/header.js).
// Imported from config.test.js, so the CI test list in worker.yml stays unchanged. No top-level hooks here on
// purpose: hooks would also run around config.test.js's tests (same process).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache, normalizeConfig } from "../src/config.js";
import { identityFor, verifyIdentity, idClean, localTime, ID_MARK } from "../src/identity.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const CONFIG = {
  people: { ravi: { agents: ["*"], role: "user" } },
  agents: {
    fyp: { name: "FYP", num: 4, secretName: "DL_FYP", identityHeader: true },
    spark: { name: "SPARK", num: 2, secretName: "DL_SPARK", identityHeader: false },
  },
};
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  DEFAULT_AGENT_ID: "github",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }),
  AGENT_SECRETS: JSON.stringify({ DL_FYP: "s4", DL_SPARK: "s2" }),
  OWNER_PEPPER: "p".repeat(40),
  CONFIG_REPO: "o/cfg",
  CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "sys",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};

function setup() {
  _resetRateLimiter();
  _resetConfigCache();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/contents/config/people.json")) return new Response(JSON.stringify(CONFIG), { status: 200 });
    if (u.startsWith("https://api.github.com/")) return new Response(JSON.stringify({ content: {}, commit: { sha: "x" } }), { status: 201 });
    return Response.json({ token: "tok", expires_in: 3600, conversationId: "conv-1" });
  };
}
const req = (path, code, agent, body) => {
  const headers = { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "6.6.6.6", "Content-Type": "application/json" };
  if (agent) headers["X-Agent"] = agent;
  return new Request("https://w.example" + path, { method: "POST", headers, body: body ? JSON.stringify(body) : undefined });
};

const person = { name: "Abhinav", slug: "abhinav", admin: false };
const agent = { id: "fyp", name: "FYP", num: 4 };
const NOW = Date.UTC(2026, 10, 29, 0, 14, 12, 345);

test("#62 identityFor: the block, IST time, proof format", async () => {
  const t = await identityFor(env, { person, role: "user", agent, conversationId: "Conv-1-in", via: "new chat", now: NOW });
  const lines = t.split("\n");
  assert.equal(lines.length, 5);
  assert.equal(lines[0], ID_MARK);
  assert.equal(lines[1], "user: Abhinav (abhinav) · role: user");
  assert.equal(lines[2], "agent: FYP (fyp, logs/4) · conversation: Conv-1-in");
  assert.equal(lines[3], "time: 2026-11-29 05:44:12 IST · via: new chat");
  assert.match(lines[4], /^proof: aw1\.2026-11-29T00:14:12Z\.[A-Za-z0-9_-]{22}$/);
  assert.equal(localTime("2026-11-29T00:14:12Z", 0), "2026-11-29 00:14:12 UTC");
  assert.equal(idClean("Ab(hi)\n[nav] · x|y"), "Ab hi nav x y", "no markers can be smuggled in through a name");
});

test("#62 verifyIdentity: round trip inside a logged prompt; any edit, another key or no block fails", async () => {
  const t = await identityFor(env, { person, role: "user", agent, conversationId: "Conv-1-in", via: "resume", now: NOW });
  const logged = "### 🧑 Abhinav · 05:44:12\n\n[session header]\n" + t + "\n\nTeam rules\n[end of header]\n\nhello";
  const ok = await verifyIdentity(env, logged);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.user, { name: "Abhinav", slug: "abhinav", role: "user" });
  assert.deepEqual(ok.agent, { id: "fyp", name: "FYP", num: 4 });
  assert.equal(ok.conversationId, "Conv-1-in");
  assert.equal(ok.time, "2026-11-29T00:14:12Z");
  assert.equal(ok.via, "resume");
  assert.equal((await verifyIdentity(env, logged.replace(/\n/g, "\r\n"))).valid, true, "CRLF copies still verify");
  for (const [from, to] of [["(abhinav)", "(deepesh)"], ["role: user", "role: owner"], ["Conv-1-in", "Conv-2-in"], ["via: resume", "via: new chat"], ["logs/4", "logs/2"]]) {
    const bad = await verifyIdentity(env, logged.replace(from, to));
    assert.equal(bad.valid, false, from + " -> " + to);
    assert.equal(bad.error, "proof_mismatch");
  }
  assert.equal((await verifyIdentity({ ...env, OWNER_PEPPER: "q".repeat(40) }, logged)).valid, false, "other key");
  assert.equal((await verifyIdentity({ ...env, IDENTITY_KEY: "k".repeat(40) }, logged)).valid, false, "IDENTITY_KEY wins over the pepper");
  assert.equal((await verifyIdentity(env, "hello")).error, "no_identity_block");
  const none = await identityFor({}, { person, role: "user", agent, conversationId: "c", now: NOW });
  assert.match(none, /^proof: none/m, "no key on the Worker = no proof, said plainly");
  assert.equal((await verifyIdentity(env, none)).error, "malformed_or_unsigned");
});

test("#62 config: identityHeader is kept per agent (booleans only)", () => {
  const c = normalizeConfig({ agents: { fyp: { identityHeader: true }, spark: { identityHeader: "yes" }, x: { name: "X" } } });
  assert.equal(c.agents.fyp.identityHeader, true);
  assert.equal("identityHeader" in c.agents.spark, false);
  assert.equal("identityHeader" in c.agents.x, false);
});

test("#62 Worker: /token adds header.first only for agents switched on; it verifies", async () => {
  setup();
  const f = await (await worker.fetch(req("/token", "ravi-code", "fyp"), env)).json();
  assert.equal(f.agent.id, "fyp");
  assert.ok(f.header && typeof f.header.first === "string", "identity block for FYP");
  assert.equal(f.header.text, "", "no person header configured");
  assert.match(f.header.first, /^user: Ravi \(ravi\) · role: user$/m);
  assert.match(f.header.first, /^agent: FYP \(fyp, logs\/4\) · conversation: conv-1$/m);
  assert.match(f.header.first, /· via: new chat$/m);
  assert.equal((await verifyIdentity(env, f.header.first)).valid, true);
  const s = await (await worker.fetch(req("/token", "ravi-code", "spark"), env)).json();
  assert.equal(s.agent.id, "spark");
  assert.equal(s.header, undefined, "switched off (false) = nothing added");
  const g = await (await worker.fetch(req("/token", "ravi-code", "github"), env)).json();
  assert.equal(g.header, undefined, "not in the config = off");
});

test("#62 Worker: POST /verify is for admin codes only", async () => {
  setup();
  const t = await identityFor(env, { person, role: "user", agent, conversationId: "Conv-1-in", now: NOW });
  const ok = await worker.fetch(req("/verify", "owner-code", null, { text: t }), env);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).valid, true);
  const no = await worker.fetch(req("/verify", "ravi-code", null, { text: t }), env);
  assert.equal(no.status, 403);
  assert.equal((await no.json()).error, "admin_only");
  const pre = await worker.fetch(new Request("https://w.example/verify", { method: "OPTIONS", headers: { Origin: ORIGIN } }), env);
  assert.equal(pre.status, 204, "CORS preflight answered");
});

function loadPage(header) {
  const posted = [];
  const store = new Map();
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    fetch: async () => ({ ok: true, clone() { return { json: async () => ({ token: "T1", conversationId: "C1", header }) }; } }),
    WebChat: { createDirectLine: (opts) => ({ token: opts.token, postActivity(a) { posted.push(a); return { subscribe() {} }; } }) },
  };
  const ctx = vm.createContext({ window, Object, JSON, Promise, Number, Math });
  vm.runInContext(fs.readFileSync(new URL("../../web/header.js", import.meta.url), "utf8"), ctx, { filename: "header.js" });
  return { window, posted };
}

test("#62 web/header.js: identity on the first message only, above the person's header", async () => {
  const { window, posted } = loadPage({ text: "Rules", every: 2, first: "ID" });
  await window.fetch("https://w.example/token", {});
  const dl = window.WebChat.createDirectLine({ token: "T1" });
  for (let i = 1; i <= 3; i++) dl.postActivity({ type: "message", text: "m" + i });
  assert.equal(posted[0].text, "[session header]\nID\n\nRules\n[end of header]\n\nm1");
  assert.equal(posted[1].text, "m2");
  assert.equal(posted[2].text, "[session header]\nRules\n[end of header]\n\nm3", "no identity again");
  const only = loadPage({ text: "", every: 0, first: "ID" });
  await only.window.fetch("https://w.example/token", {});
  const dl2 = only.window.WebChat.createDirectLine({ token: "T1" });
  dl2.postActivity({ type: "message", text: "a" });
  dl2.postActivity({ type: "message", text: "b" });
  assert.equal(only.posted[0].text, "[session header]\nID\n[end of header]\n\na");
  assert.equal(only.posted[1].text, "b");
});
