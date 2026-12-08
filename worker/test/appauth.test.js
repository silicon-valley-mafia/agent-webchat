// TODO-6 #148: the web chat's own GitHub Apps (logs + ops) with PAT fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import { pemToPkcs8, appJwt, installationToken, withAppTokens, appStatus, _resetAppAuth, quotaReport, _resetQuota } from "../src/appauth.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PKCS1 = privateKey.export({ type: "pkcs1", format: "pem" });
const PKCS8 = privateKey.export({ type: "pkcs8", format: "pem" });
const PUB = createPublicKey(privateKey);

function fakeGitHub({ owner = "silicon-valley-mafia", fail = null } = {}) {
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization });
    if (fail) return new Response(JSON.stringify({ message: fail }), { status: 401 });
    if (url.includes("/app/installations?")) return Response.json([{ id: 7, account: { login: "someone-else" } }, { id: 42, account: { login: owner } }]);
    if (url.endsWith("/app/installations/42/access_tokens")) {
      n++;
      return Response.json({ token: "ghs_app" + n, expires_at: new Date(Date.parse("2026-12-08T13:00:00Z")).toISOString() });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetchImpl, calls };
}
const NOW = Date.parse("2026-12-08T12:00:00Z");

test("PKCS#1 keys (what GitHub hands out) are wrapped to PKCS#8; PKCS#8 passes through", () => {
  const a = pemToPkcs8(PKCS1);
  const b = pemToPkcs8(PKCS8);
  assert.deepEqual(Buffer.from(a), Buffer.from(b));
  assert.deepEqual(Buffer.from(pemToPkcs8(PKCS1.replace(/\n/g, "\\n"))), Buffer.from(b)); // escaped newlines
  assert.throws(() => pemToPkcs8("nope"), /not a PEM/);
});

test("the App JWT is RS256, signed by the key, iss = App id, 60 s back-dated, under 10 minutes", async () => {
  const jwt = await appJwt(123456, PKCS1, 1000000);
  const [h, b, s] = jwt.split(".");
  const dec = (x) => JSON.parse(Buffer.from(x, "base64url").toString());
  assert.deepEqual(dec(h), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(dec(b), { iat: 999940, exp: 1000540, iss: "123456" });
  assert.ok(verify("sha256", Buffer.from(h + "." + b), PUB, Buffer.from(s, "base64url")));
});

test("installation token: finds the owner's installation, then caches until 5 min before expiry", async () => {
  _resetAppAuth();
  const gh = fakeGitHub();
  const t1 = await installationToken("logs", "1", PKCS1, "Silicon-Valley-Mafia", { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(t1, "ghs_app1");
  assert.equal(gh.calls.length, 2);
  assert.match(gh.calls[0].auth, /^Bearer ey/); // the JWT, not a PAT
  const t2 = await installationToken("logs", "1", PKCS1, "silicon-valley-mafia", { fetchImpl: gh.fetchImpl, now: NOW + 50 * 60000 });
  assert.equal(t2, "ghs_app1");
  assert.equal(gh.calls.length, 2, "cached");
  const t3 = await installationToken("logs", "1", PKCS1, "silicon-valley-mafia", { fetchImpl: gh.fetchImpl, now: NOW + 56 * 60000 });
  assert.equal(t3, "ghs_app2", "refreshed inside the last 5 minutes");
});

test("failure answers null, remembers why, and backs off for a minute", async () => {
  _resetAppAuth();
  const gh = fakeGitHub({ fail: "A JSON web token could not be decoded" });
  assert.equal(await installationToken("ops", "1", PKCS1, "x", { fetchImpl: gh.fetchImpl, now: NOW }), null);
  assert.equal(await installationToken("ops", "1", PKCS1, "x", { fetchImpl: gh.fetchImpl, now: NOW + 30000 }), null);
  assert.equal(gh.calls.length, 1, "no retry inside the back-off");
  assert.equal(appStatus({ OPS_APP_ID: "1", OPS_APP_KEY: "k" }).ops, "error");
  _resetAppAuth();
  const gh2 = fakeGitHub({ owner: "other" });
  assert.equal(await installationToken("logs", "1", PKCS1, "silicon-valley-mafia", { fetchImpl: gh2.fetchImpl, now: NOW }), null);
});

test("withAppTokens: nothing configured -> the very same env (PAT untouched)", async () => {
  _resetAppAuth();
  const env = { LOG_REPO: "silicon-valley-mafia/agent-webchat-logs", LOG_REPO_TOKEN: "pat" };
  assert.equal(await withAppTokens(env), env);
  assert.deepEqual(appStatus(env), { logs: "off", ops: "off" });
});

test("withAppTokens: logs App replaces LOG_REPO_TOKEN only; artifacts keep the PAT they used before", async () => {
  _resetAppAuth();
  const gh = fakeGitHub();
  const env = { LOG_REPO: "silicon-valley-mafia/agent-webchat-logs", LOG_REPO_TOKEN: "pat", LOGS_APP_ID: "1", LOGS_APP_KEY: PKCS1 };
  const out = await withAppTokens(env, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(out.LOG_REPO_TOKEN, "ghs_app1");
  assert.equal(out.ARTIFACT_REPO_TOKEN, "pat");
  assert.equal(env.LOG_REPO_TOKEN, "pat", "the original env is not modified");
  assert.deepEqual(appStatus(env), { logs: "on", ops: "off" });
});

test("withAppTokens: ops App replaces ARTIFACT_REPO_TOKEN; owner taken from ARTIFACT_REPO", async () => {
  _resetAppAuth();
  const gh = fakeGitHub({ owner: "art-owner" });
  const env = { LOG_REPO: "silicon-valley-mafia/l", LOG_REPO_TOKEN: "pat", ARTIFACT_REPO: "art-owner/artifacts-1", OPS_APP_ID: "2", OPS_APP_KEY: PKCS1 };
  const out = await withAppTokens(env, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(out.ARTIFACT_REPO_TOKEN, "ghs_app1");
  assert.equal(out.LOG_REPO_TOKEN, "pat");
});

test("withAppTokens: App failing -> PAT kept; APP_TOKENS=off -> no GitHub call at all", async () => {
  _resetAppAuth();
  const gh = fakeGitHub({ fail: "Bad credentials" });
  const env = { LOG_REPO: "a/b", LOG_REPO_TOKEN: "pat", LOGS_APP_ID: "1", LOGS_APP_KEY: PKCS1 };
  assert.equal(await withAppTokens(env, { fetchImpl: gh.fetchImpl, now: NOW }), env);
  const gh2 = fakeGitHub();
  const off = { ...env, APP_TOKENS: "off" };
  assert.equal(await withAppTokens(off, { fetchImpl: gh2.fetchImpl, now: NOW }), off);
  assert.equal(gh2.calls.length, 0);
  assert.deepEqual(appStatus(off), { logs: "off", ops: "off" });
});

test("the Worker entry wires it in (after configEnv, skipped for OPTIONS) and /health reports it", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(src, /import \{ withAppTokens, appStatus, quotaReport \} from "\.\/appauth\.js";/);
  assert.match(src, /searchParams\.get\("quota"\) === "1"\) j\.quota = await quotaReport\(env\)/);
  assert.match(src, /request\.method === "OPTIONS" \? envC : await withAppTokens\(envC\)/);
  assert.match(src, /j\.apps = appStatus\(env\);/);
});

// #148 part 2: quota display
function fakeRateLimit(byToken) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const tok = init.headers.Authorization.slice(7);
    calls.push({ url, tok });
    const v = byToken[tok];
    if (!v) return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    return Response.json({ resources: { core: { limit: v[0], remaining: v[1], used: v[0] - v[1], reset: 1796740000 } } });
  };
  return { fetchImpl, calls };
}

test("quotaReport: app vs pat per role, one look per distinct token, no token in the reply", async () => {
  _resetQuota();
  const gh = fakeRateLimit({ ghs_logsapp: [7550, 7000], ghp_owner: [5000, 2384] });
  const q = await quotaReport({ LOG_REPO_TOKEN: "ghs_logsapp", ARTIFACT_REPO_TOKEN: "ghp_owner" }, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.deepEqual(q.logs, { kind: "app", remaining: 7000, limit: 7550, used: 550, reset: new Date(1796740000 * 1000).toISOString() });
  assert.equal(q.artifacts.kind, "pat");
  assert.equal(q.artifacts.remaining, 2384);
  assert.ok(gh.calls.every((c) => c.url === "https://api.github.com/rate_limit"));
  assert.ok(!JSON.stringify(q).includes("ghs_logsapp") && !JSON.stringify(q).includes("ghp_owner"));
  // artifacts fall back to the logs token: looked up once, cached 60 s
  _resetQuota();
  const gh2 = fakeRateLimit({ ghp_owner: [5000, 4000] });
  const env = { LOG_REPO_TOKEN: "ghp_owner" };
  const a = await quotaReport(env, { fetchImpl: gh2.fetchImpl, now: NOW });
  await quotaReport(env, { fetchImpl: gh2.fetchImpl, now: NOW + 59000 });
  assert.equal(a.artifacts.remaining, 4000);
  assert.equal(gh2.calls.length, 1, "same token, inside 60 s: one GitHub call");
  await quotaReport(env, { fetchImpl: gh2.fetchImpl, now: NOW + 61000 });
  assert.equal(gh2.calls.length, 2);
});

test("quotaReport: bad token -> error status, no token -> kind none, network failure -> unreachable", async () => {
  _resetQuota();
  const gh = fakeRateLimit({});
  const q = await quotaReport({ LOG_REPO_TOKEN: "ghp_bad" }, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.deepEqual(q.logs, { kind: "pat", error: "GitHub 401" });
  assert.deepEqual(await quotaReport({}, { fetchImpl: gh.fetchImpl, now: NOW }), { logs: { kind: "none" }, artifacts: { kind: "none" } });
  _resetQuota();
  const q2 = await quotaReport({ LOG_REPO_TOKEN: "ghp_x" }, { fetchImpl: async () => { throw new Error("dns"); }, now: NOW });
  assert.deepEqual(q2.logs, { kind: "pat", error: "unreachable" });
});

// TODO-6 #185: GitHub App installation tokens are now stateless, ghs_<APPID>_<JWT> (~520 characters, varies; two dots;
// rollout complete 2026-10-02). The Worker must treat them as opaque: no truncation, no length/charset check,
// and never echo them in /health?quota=1.
const seg185 = (n) => Buffer.from("x".repeat(n)).toString("base64url");
const STATELESS = `ghs_2631649_${seg185(30)}.${seg185(300)}.${seg185(80)}`; // fake, shaped like GitHub's description
const NOW185 = Date.parse("2026-12-09T00:00:00Z");

function fakeStatelessGitHub() {
  const auths = [];
  const fetchImpl = async (url, init) => {
    auths.push(init.headers.Authorization);
    if (url.includes("/app/installations?")) return Response.json([{ id: 42, account: { login: "silicon-valley-mafia" } }]);
    if (url.endsWith("/app/installations/42/access_tokens")) return Response.json({ token: STATELESS, expires_at: new Date(NOW185 + 3600000).toISOString() });
    if (url.endsWith("/rate_limit")) return Response.json({ resources: { core: { limit: 7600, remaining: 7500, used: 100, reset: 1796740000 } } });
    return new Response("{}", { status: 404 });
  };
  return { fetchImpl, auths };
}

test("#185: fake stateless token has GitHub's shape: ghs_ prefix, two dots, longer than 400 characters", () => {
  assert.ok(STATELESS.startsWith("ghs_") && STATELESS.split(".").length === 3 && STATELESS.length > 400);
});

test("#185: a stateless installation token passes through installationToken and withAppTokens byte for byte", async () => {
  _resetAppAuth();
  const gh = fakeStatelessGitHub();
  assert.equal(await installationToken("logs", "1", PKCS1, "silicon-valley-mafia", { fetchImpl: gh.fetchImpl, now: NOW185 }), STATELESS);
  _resetAppAuth();
  const env = { LOG_REPO: "silicon-valley-mafia/agent-webchat-logs", LOG_REPO_TOKEN: "pat", LOGS_APP_ID: "1", LOGS_APP_KEY: PKCS1 };
  const out = await withAppTokens(env, { fetchImpl: gh.fetchImpl, now: NOW185 });
  assert.equal(out.LOG_REPO_TOKEN, STATELESS);
  assert.equal(out.LOG_REPO_TOKEN.length, STATELESS.length, "never truncated");
});

test("#185: quotaReport counts a stateless token as an App token and never echoes it", async () => {
  _resetQuota();
  const gh = fakeStatelessGitHub();
  const q = await quotaReport({ LOG_REPO_TOKEN: STATELESS }, { fetchImpl: gh.fetchImpl, now: NOW185 });
  assert.equal(q.logs.kind, "app");
  assert.equal(q.logs.remaining, 7500);
  assert.equal(gh.auths.at(-1), "Bearer " + STATELESS, "sent whole in the Authorization header");
  const s = JSON.stringify(q);
  assert.ok(!s.includes(STATELESS) && !s.includes(STATELESS.slice(0, 40)) && !s.includes(seg185(300).slice(0, 40)));
});
