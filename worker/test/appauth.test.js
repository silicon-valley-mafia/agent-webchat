// TODO-6 #148: the web chat's own GitHub Apps (logs + ops) with PAT fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import { pemToPkcs8, appJwt, installationToken, withAppTokens, appStatus, _resetAppAuth } from "../src/appauth.js";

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
  assert.match(src, /import \{ withAppTokens, appStatus \} from "\.\/appauth\.js";/);
  assert.match(src, /request\.method === "OPTIONS" \? envC : await withAppTokens\(envC\)/);
  assert.match(src, /j\.apps = appStatus\(env\);/);
});
