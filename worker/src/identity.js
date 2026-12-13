/**
 * TODO #62: identity header (owner decisions 2026-11-29 05:44-05:48 IST, agent-webchat-config docs/TODO-5.md).
 *
 * Switch: PER AGENT in the config repo, default off, live within ~60 s (no redeploy):
 *   "agents": {"fyp": {"identityHeader": true}}
 * When on, /token and /resume add header.first = the block below, and web/header.js puts it on top of the FIRST
 * message of the chat only (inside the usual [session header] ... [end of header] markers, above the person's own
 * #51 header text). The Worker writes it, not the page:
 *
 *   identity: written by the agent-webchat server; editing any line breaks the proof
 *   user: Abhinav (abhinav) · role: user
 *   agent: FYP (fyp, logs/4) · conversation: <conversationId>
 *   time: 2026-11-29 05:44:12 IST · via: new chat
 *   proof: aw1.2026-11-29T00:14:12Z.<22 characters>
 *
 * proof = HMAC-SHA-256 over every value shown (version|slug|name|role|agent id|agent name|num|conversation|UTC time|
 * via), first 16 bytes, base64url. The UTC time in the proof is the authoritative one; the "time:" line is only the
 * same moment in local time. Key: the IDENTITY_KEY secret if set, else derived from OWNER_PEPPER
 * (HMAC(OWNER_PEPPER, "agent-webchat identity header v1")), so no new secret is needed. No key = "proof: none".
 * POST /verify {text} (admin codes only) -> {valid, user, agent, conversationId, time, via} or {valid:false, error}.
 *
 * Limits: the browser inserts the text, so it can be REMOVED before sending (an edit is detectable, a removal isn't),
 * and the agent can't check the proof itself (it has no key). The same text lands in the logs repo and in the agent's
 * own transcripts. Names only: never the access code or its hash.
 */
import { identify, rateLimited, json, clientKey, badCode, guessBlocked, GUESS_BLOCKED } from "./index.js";

export const ID_VERSION = "aw1";
export const ID_MARK = "identity: written by the agent-webchat server; editing any line breaks the proof";
const VIA = ["new chat", "resume"];

/** Pure: a one-line value without markers (no line breaks, brackets, parentheses, "·" or "|"). */
export function idClean(v, n = 80) {
  return String(v == null ? "" : v).replace(/[\r\n\u2028\u2029\[\]()|·]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
}

const enc = (s) => new TextEncoder().encode(String(s));
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", typeof key === "string" ? enc(key) : key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc(msg)));
}
function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The signing key (bytes), or null when the Worker has neither IDENTITY_KEY nor OWNER_PEPPER. */
export async function identityKey(env) {
  if (env && env.IDENTITY_KEY) return enc(env.IDENTITY_KEY);
  if (env && env.OWNER_PEPPER) return hmac(env.OWNER_PEPPER, "agent-webchat identity header v1");
  return null;
}

/** Pure: the exact string that is signed. */
export function canonical(f) {
  return [ID_VERSION, f.slug, f.name, f.role, f.agentId, f.agentName, f.num, f.conversationId, f.iso, f.via]
    .map((x) => idClean(x, 200))
    .join("|");
}

async function proofOf(env, f) {
  const k = await identityKey(env);
  return k ? b64url((await hmac(k, canonical(f))).slice(0, 16)) : "";
}

/** Pure: "YYYY-MM-DD HH:MM:SS IST" for offset 330 (else "UTC" / "UTC+hh:mm"). */
export function localTime(iso, offMin) {
  const off = Number.isFinite(offMin) ? offMin : 330;
  const d = new Date(Date.parse(iso) + off * 60000);
  const p = (n) => String(n).padStart(2, "0");
  const a = Math.abs(off);
  const zone = off === 330 ? "IST" : off === 0 ? "UTC" : "UTC" + (off < 0 ? "-" : "+") + p(Math.floor(a / 60)) + ":" + p(a % 60);
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + " " +
    p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + " " + zone;
}

/**
 * The identity block for one chat. o = {person: {name, slug}, role, agent: {id, name, num}, conversationId,
 * via: "new chat" | "resume", now?: ms}.
 */
export async function identityFor(env, o) {
  const p = (o && o.person) || {};
  const a = (o && o.agent) || {};
  const f = {
    slug: idClean(p.slug, 24),
    name: idClean(p.name || p.slug, 60),
    role: idClean((o && o.role) || "user", 20),
    agentId: idClean(a.id, 32),
    agentName: idClean(a.name || a.id, 60),
    num: idClean(a.num, 3),
    conversationId: idClean(o && o.conversationId, 200),
    iso: new Date((o && o.now) || Date.now()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    via: VIA.indexOf(o && o.via) >= 0 ? o.via : "new chat",
  };
  const s = await proofOf(env, f);
  const off = parseInt((env && env.LOG_TZ_OFFSET_MIN) || "330", 10);
  return [
    ID_MARK,
    "user: " + f.name + " (" + f.slug + ") · role: " + f.role,
    "agent: " + f.agentName + " (" + f.agentId + ", logs/" + f.num + ") · conversation: " + f.conversationId,
    "time: " + localTime(f.iso, off) + " · via: " + f.via,
    "proof: " + (s ? ID_VERSION + "." + f.iso + "." + s : "none (no OWNER_PEPPER or IDENTITY_KEY on the Worker)"),
  ].join("\n");
}

const RE = {
  user: /^user: (.*) \(([a-z0-9-]{1,24})\) · role: (\S{1,20})$/m,
  agent: /^agent: (.*) \(([a-z0-9][a-z0-9_-]{0,31}), logs\/(\d{1,3})\) · conversation: (\S{1,200})$/m,
  time: /^time: .* · via: (new chat|resume)$/m,
  proof: /^proof: aw1\.(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\.([A-Za-z0-9_-]{22})$/m,
};

/** Check an identity block found anywhere in text (a log file, a copied prompt, ...). */
export async function verifyIdentity(env, text) {
  const t = String(text || "").replace(/\r\n/g, "\n");
  const i = t.indexOf(ID_MARK);
  if (i < 0) return { valid: false, error: "no_identity_block" };
  const block = t.slice(i, i + 2000).split("\n").slice(0, 5).join("\n");
  const u = RE.user.exec(block);
  const a = RE.agent.exec(block);
  const tm = RE.time.exec(block);
  const pr = RE.proof.exec(block);
  if (!u || !a || !tm || !pr) return { valid: false, error: "malformed_or_unsigned" };
  const f = { slug: u[2], name: u[1], role: u[3], agentId: a[2], agentName: a[1], num: a[3], conversationId: a[4], iso: pr[1], via: tm[1] };
  const k = await identityKey(env);
  if (!k) return { valid: false, error: "no_key" };
  const want = b64url((await hmac(k, canonical(f))).slice(0, 16));
  let d = want.length ^ pr[2].length;
  for (let j = 0; j < want.length; j++) d |= want.charCodeAt(j) ^ (pr[2].charCodeAt(j) || 0);
  const out = {
    valid: d === 0,
    user: { name: f.name, slug: f.slug, role: f.role },
    agent: { id: f.agentId, name: f.agentName, num: Number(f.num) },
    conversationId: f.conversationId,
    time: f.iso,
    via: f.via,
  };
  if (d !== 0) out.error = "proof_mismatch";
  return out;
}

/** POST /verify {text} - admin codes only (main.js routes it, with the request's allowed origin or ""). */
export async function handleVerify(request, env, origin) {
  if (!origin) return json({ error: "origin_not_allowed" }, 403, null);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  const ip = clientKey(request, env);
  if (rateLimited("api:" + ip, parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10))) return json({ error: "rate_limited" }, 429, origin);
  if (guessBlocked(env, ip)) return json(GUESS_BLOCKED, 429, origin); // W6
  const person = await identify(env, request.headers.get("X-Access-Code") || "");
  if (!person) {
    badCode(env, ip); // W6
    return json({ error: "bad_access_code" }, 401, origin);
  }
  if (!person.admin) return json({ error: "admin_only" }, 403, origin);
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch (e) {
    body = {};
  }
  const text = typeof body.text === "string" ? body.text.slice(0, 20000) : "";
  return json(await verifyIdentity(env, text), 200, origin);
}
