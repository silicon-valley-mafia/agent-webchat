/**
 * TODO-6 #148: the web chat's own GitHub Apps, so its writes don't use the owner's 5,000/h PAT.
 *
 * Two optional Apps, each with its own rate limit:
 *   - logs App  (LOGS_APP_ID + LOGS_APP_KEY): transcript logging -> replaces LOG_REPO_TOKEN
 *   - ops App   (OPS_APP_ID  + OPS_APP_KEY):  attachments / artifacts -> replaces ARTIFACT_REPO_TOKEN
 * The App must be installed on the account that owns the repo (LOG_REPO / ARTIFACT_REPO), on those repos only.
 * Installation tokens are cached per isolate until 5 minutes before they expire (GitHub gives 60 minutes).
 * Anything missing or failing keeps the existing PAT secrets exactly as before. APP_TOKENS=off turns it all off.
 * Secrets never leave this module except as the token the existing code already expects in env.
 */

const API = "https://api.github.com";
const UA = "agent-webchat-logger";
const REFRESH_MS = 5 * 60 * 1000;
const FAIL_BACKOFF_MS = 60 * 1000;

const cache = new Map(); // "<appId>|<owner>" -> { token, exp } or { failedUntil, error }
const state = { logs: null, ops: null }; // last result per role: { ok, at, error? }

export function _resetAppAuth() {
  cache.clear();
  state.logs = null;
  state.ops = null;
}

// ---- key handling -------------------------------------------------------------------------------------------------

function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function b64url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));

function derLen(n) {
  if (n < 128) return [n];
  const b = [];
  while (n > 0) { b.unshift(n & 255); n >>= 8; }
  return [0x80 | b.length, ...b];
}
function der(tag, bytes) {
  const len = derLen(bytes.length);
  const out = new Uint8Array(1 + len.length + bytes.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(bytes, 1 + len.length);
  return out;
}
// AlgorithmIdentifier for rsaEncryption (OID 1.2.840.113549.1.1.1, NULL params).
const RSA_ALG = Uint8Array.of(0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00);

/** GitHub's App keys are PKCS#1 ("BEGIN RSA PRIVATE KEY"); WebCrypto only imports PKCS#8. Wraps it; PKCS#8 passes. */
export function pemToPkcs8(pem) {
  const text = String(pem || "").replace(/\\n/g, "\n").trim(); // secrets pasted with escaped newlines
  const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!m) throw new Error("app key is not a PEM private key");
  const body = b64ToBytes(m[2].replace(/[^A-Za-z0-9+/=]/g, ""));
  if (m[1] === "PRIVATE KEY") return body;
  if (m[1] !== "RSA PRIVATE KEY") throw new Error(`unsupported key type: ${m[1]}`);
  const version = Uint8Array.of(0x02, 0x01, 0x00);
  const inner = new Uint8Array(version.length + RSA_ALG.length);
  inner.set(version, 0);
  inner.set(RSA_ALG, version.length);
  const oct = der(0x04, body);
  const all = new Uint8Array(inner.length + oct.length);
  all.set(inner, 0);
  all.set(oct, inner.length);
  return der(0x30, all);
}

/** RS256 App JWT: iat 60 s in the past (clock drift), 9 minutes valid. */
export async function appJwt(appId, pem, nowSec = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const head = enc({ alg: "RS256", typ: "JWT" });
  const body = enc({ iat: nowSec - 60, exp: nowSec + 540, iss: String(appId) });
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

// ---- installation tokens --------------------------------------------------------------------------------------------

function ownerOf(repo) {
  const m = /^([A-Za-z0-9-]{1,39})\/[A-Za-z0-9._-]{1,100}$/.exec(String(repo || "").trim());
  return m ? m[1] : null;
}

async function gh(fetchImpl, method, path, bearer) {
  const r = await fetchImpl(API + path, {
    method,
    headers: { Authorization: "Bearer " + bearer, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": UA },
  });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  if (!r.ok) throw new Error(`GitHub ${r.status} on ${path.split("?")[0]}${j && j.message ? ": " + String(j.message).slice(0, 120) : ""}`);
  return j;
}

/** Installation token for the App on `owner`, cached. Returns null (and remembers why) when it can't get one. */
export async function installationToken(role, appId, pem, owner, { fetchImpl = fetch, now = Date.now() } = {}) {
  const k = `${appId}|${String(owner).toLowerCase()}`;
  const c = cache.get(k);
  if (c && c.token && c.exp - now > REFRESH_MS) { state[role] = { ok: true, at: now }; return c.token; }
  if (c && c.failedUntil && c.failedUntil > now) { state[role] = { ok: false, at: now, error: c.error }; return null; }
  try {
    const jwt = await appJwt(appId, pem, Math.floor(now / 1000));
    const list = await gh(fetchImpl, "GET", "/app/installations?per_page=100", jwt);
    const inst = (Array.isArray(list) ? list : []).find((i) => i && i.account && String(i.account.login).toLowerCase() === String(owner).toLowerCase());
    if (!inst) throw new Error(`the App is not installed on ${owner}`);
    const t = await gh(fetchImpl, "POST", `/app/installations/${inst.id}/access_tokens`, jwt);
    if (!t || !t.token) throw new Error("no token in GitHub's answer");
    const exp = Date.parse(t.expires_at);
    cache.set(k, { token: t.token, exp: Number.isFinite(exp) ? exp : now + 55 * 60 * 1000 });
    state[role] = { ok: true, at: now };
    return t.token;
  } catch (e) {
    const error = String((e && e.message) || e).slice(0, 200);
    cache.set(k, { failedUntil: now + FAIL_BACKOFF_MS, error });
    state[role] = { ok: false, at: now, error };
    return null;
  }
}

/**
 * The env the rest of the Worker uses, with App tokens in place of the PAT secrets where an App is configured and
 * working. Never throws; returns the same env object when nothing changes.
 */
export async function withAppTokens(env, opts = {}) {
  if (!env || String(env.APP_TOKENS || "").toLowerCase() === "off") return env;
  const out = {};
  const logsOwner = ownerOf(env.LOG_REPO);
  if (env.LOGS_APP_ID && env.LOGS_APP_KEY && logsOwner) {
    const t = await installationToken("logs", env.LOGS_APP_ID, env.LOGS_APP_KEY, logsOwner, opts);
    if (t) {
      out.LOG_REPO_TOKEN = t;
      // Artifacts fell back to LOG_REPO_TOKEN; without an ops App they keep the PAT (the logs App is not installed there).
      if (!env.ARTIFACT_REPO_TOKEN && env.LOG_REPO_TOKEN) out.ARTIFACT_REPO_TOKEN = env.LOG_REPO_TOKEN;
    }
  }
  const opsOwner = ownerOf(env.ARTIFACT_REPO || env.LOG_REPO);
  if (env.OPS_APP_ID && env.OPS_APP_KEY && opsOwner) {
    const t = await installationToken("ops", env.OPS_APP_ID, env.OPS_APP_KEY, opsOwner, opts);
    if (t) out.ARTIFACT_REPO_TOKEN = t;
  }
  return Object.keys(out).length ? { ...env, ...out } : env;
}

// ---- #148 part 2: quota display ------------------------------------------------------------------------------------
// GET /rate_limit does not count against the limit. One look per token, cached 60 s per isolate (so /health?quota=1
// can't be used to make many GitHub calls). Reports kind (app = installation token "ghs_", pat = anything else),
// remaining / limit / used and the reset time - never the token.
const QUOTA_TTL_MS = 60 * 1000;
const quotaCache = new Map(); // token -> { at, v }
export function _resetQuota() { quotaCache.clear(); }

async function quotaOf(token, fetchImpl, now) {
  const c = quotaCache.get(token);
  if (c && now - c.at < QUOTA_TTL_MS) return c.v;
  let v;
  try {
    const r = await fetchImpl(API + "/rate_limit", { headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": UA } });
    const j = await r.json().catch(() => null);
    const core = j && j.resources && j.resources.core;
    v = r.ok && core
      ? { remaining: core.remaining, limit: core.limit, used: core.used, reset: new Date(core.reset * 1000).toISOString() }
      : { error: "GitHub " + r.status };
  } catch (e) {
    v = { error: "unreachable" };
  }
  quotaCache.set(token, { at: now, v });
  return v;
}

/** {logs, artifacts}: per token in use after withAppTokens; the same token is looked up once. */
export async function quotaReport(env, { fetchImpl = fetch, now = Date.now() } = {}) {
  const kind = (t) => (String(t).startsWith("ghs_") ? "app" : "pat");
  const out = {};
  const roles = { logs: env && env.LOG_REPO_TOKEN, artifacts: env && (env.ARTIFACT_REPO_TOKEN || env.LOG_REPO_TOKEN) };
  for (const [role, token] of Object.entries(roles)) {
    out[role] = token ? { kind: kind(token), ...(await quotaOf(token, fetchImpl, now)) } : { kind: "none" };
  }
  return out;
}

/** For GET /health: "off" (not configured), "on" (last attempt worked) or "error" (falling back to the PAT). */
export function appStatus(env) {
  const one = (role, id, key) => {
    if (!env || String(env.APP_TOKENS || "").toLowerCase() === "off" || !id || !key) return "off";
    const s = state[role];
    return !s ? "on" : s.ok ? "on" : "error";
  };
  return { logs: one("logs", env && env.LOGS_APP_ID, env && env.LOGS_APP_KEY), ops: one("ops", env && env.OPS_APP_ID, env && env.OPS_APP_KEY) };
}
