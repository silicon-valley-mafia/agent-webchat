// TODO-6 #185: GitHub App installation tokens are now stateless, ghs_<APPID>_<JWT> (~520 characters, two dots;
// rollout complete 2026-10-02). The Worker must treat them as opaque: no truncation, no length/charset check,
// and never echo them in /health?quota=1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { installationToken, withAppTokens, _resetAppAuth, quotaReport, _resetQuota } from "../src/appauth.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PKCS1 = privateKey.export({ type: "pkcs1", format: "pem" });
const seg = (n) => Buffer.from("x".repeat(n)).toString("base64url");
const STATELESS = `ghs_2631649_${seg(30)}.${seg(300)}.${seg(80)}`; // fake, shaped like GitHub's description
const NOW = Date.parse("2026-12-09T00:00:00Z");

function fakeGitHub() {
  const auths = [];
  const fetchImpl = async (url, init) => {
    auths.push(init.headers.Authorization);
    if (url.includes("/app/installations?")) return Response.json([{ id: 42, account: { login: "silicon-valley-mafia" } }]);
    if (url.endsWith("/app/installations/42/access_tokens")) return Response.json({ token: STATELESS, expires_at: new Date(NOW + 3600000).toISOString() });
    if (url.endsWith("/rate_limit")) return Response.json({ resources: { core: { limit: 7600, remaining: 7500, used: 100, reset: 1796740000 } } });
    return new Response("{}", { status: 404 });
  };
  return { fetchImpl, auths };
}

test("fake stateless token has GitHub's shape: ghs_ prefix, two dots, longer than 400 characters", () => {
  assert.ok(STATELESS.startsWith("ghs_") && STATELESS.split(".").length === 3 && STATELESS.length > 400);
});

test("a stateless installation token passes through installationToken and withAppTokens byte for byte", async () => {
  _resetAppAuth();
  const gh = fakeGitHub();
  assert.equal(await installationToken("logs", "1", PKCS1, "silicon-valley-mafia", { fetchImpl: gh.fetchImpl, now: NOW }), STATELESS);
  _resetAppAuth();
  const env = { LOG_REPO: "silicon-valley-mafia/agent-webchat-logs", LOG_REPO_TOKEN: "pat", LOGS_APP_ID: "1", LOGS_APP_KEY: PKCS1 };
  const out = await withAppTokens(env, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(out.LOG_REPO_TOKEN, STATELESS);
  assert.equal(out.LOG_REPO_TOKEN.length, STATELESS.length, "never truncated");
});

test("quotaReport: a stateless token counts as an App token and is never echoed", async () => {
  _resetQuota();
  const gh = fakeGitHub();
  const q = await quotaReport({ LOG_REPO_TOKEN: STATELESS }, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(q.logs.kind, "app");
  assert.equal(q.logs.remaining, 7500);
  assert.equal(gh.auths.at(-1), "Bearer " + STATELESS, "sent whole in the Authorization header");
  const s = JSON.stringify(q);
  assert.ok(!s.includes(STATELESS) && !s.includes(STATELESS.slice(0, 40)) && !s.includes(seg(300).slice(0, 40)));
});
