/**
 * Direct Line token broker + transcript logger + history API for a Copilot Studio agent.
 *
 * All endpoints except /health are POST, need an allowed Origin, a per-IP rate limit, and a
 * valid X-Access-Code header. Each access code maps to a person (name, admin flag).
 *
 *   /token       -> new conversation token                         {token, conversationId, userId, domain, name, admin}
 *   /resume      {conversationId} -> fresh token for an existing conversation (Direct Line reconnect)
 *   /log         {conversationId, userId?, since?} -> Worker reads the conversation from Direct Line and
 *                   CREATES files in a per-session folder (never updates or deletes anything):
 *                     logs/<N>/YYYY-MM-DD/HHMM-<person>--<conversation>/0000-session.md
 *                     logs/<N>/YYYY-MM-DD/HHMM-<person>--<conversation>/0001-HHMMSS-user.md, 0002-...-agent.md, ...
 *                   <N> = the agent's folder number (TODO #44, set by main.js as LOG_AGENT_NUM); logs/<N>/AGENT.md
 *                   names the agent (created once). Without a number (index.js used alone, and every log written
 *                   before 2026-11-27 17:00 IST) the folder is logs/YYYY-MM-DD/... as before.
 *                   Returns {total} = messages written so far; the client sends it back as `since`.
 *   /export      {conversationId} -> {markdown, filename, folder}  (no write; works without logging)
 *                   folder = this chat's session folder (where /log writes); 💾 Save (main.js /save, TODO #57) puts
 *                   <folder>/<filename> there and overwrites it on every later save.
 *   /history     -> {items:[{path,date,time,person,messages,agent?,repo?}]}  (admins see everyone, others only their own)
 *   /transcript  {path: session folder} -> {markdown}  (one GraphQL call reads every file in the folder)
 *                   TODO #3 part 3 (src/reasoning.js): the folder's thinking/ files are put in as 💭 blocks; /export does
 *                   the same when asked with {thinking: true} (⬇ Download, 💾 Save). Off: THINKING_IN_TRANSCRIPT = "off".
 *   TODO #52 part 2: /history, /transcript and the #49 owner check also read the older logs repos in
 *   LOG_REPOS_OLD (comma-separated; from the config repo "repos.oldLogs"); history items found only there get {repo}.
 *   /artifact    {op:"begin", conversationId, name, size} -> {uploadId, folder, partBytes, parts, names}
 *                {op:"manifest", conversationId, uploadId, name, size, type, sha256, parts:[{bytes,sha256,ok}]}
 *                   -> creates <folder>/MANIFEST.md in ARTIFACT_REPO
 *   /artifact/put?conversationId&uploadId&name&i&n  body {"message","content":<base64>} streamed to GitHub
 *                   -> creates <folder>/<name>[.partIIofNN]   (create-only, like the logs)
 *   GET /health  -> {ok, configured, logging, artifacts, people}; main.js adds {agents, config, errorLog, apps},
 *                   plus {quota} with ?quota=1 and {repos} with ?repos=1
 *
 * Secrets: DIRECTLINE_SECRET; ACCESS_CODE (owner, admin) and/or ACCESS_CODES (JSON:
 *   {"code": "Name"} or {"code": {"name": "Name", "admin": true}}); LOG_REPO_TOKEN (optional);
 *   ARTIFACT_REPO_TOKEN (optional, defaults to LOG_REPO_TOKEN). Vars: ARTIFACT_REPO, ARTIFACT_PART_BYTES,
 *   ARTIFACT_MAX_BYTES. OWNER_PEPPER (optional): turns on the conversation ownership check (TODO #49, owners.js):
 *   /token records owners/<conversation>.json, /resume /export /log answer 403 for another code's conversation.
 * Vars: ALLOWED_ORIGINS, DIRECTLINE_DOMAIN, RATE_LIMIT_PER_MIN (token/resume, 10),
 *   API_RATE_LIMIT_PER_MIN (log/export/history/transcript, 60), LOG_REPO, LOG_BRANCH (main),
 *   LOG_TZ_OFFSET_MIN (330 = IST), OWNER_NAME (name for ACCESS_CODE, default "Owner").
 */

import { cachedConfigData } from "./config.js"; // W6
import { handleArtifact, handleArtifactPut, artifactsEnabled } from "./artifacts.js";
import { ownershipOn, ownerId, recordOwner, checkOwner, oldLogRepos } from "./owners.js";
import { addThinking, thinkingFiles, thinkingInTranscript } from "./reasoning.js"; // TODO #3 part 3
import { historyPaged, pagedHistory } from "./historypage.js"; // TODO #29 (paged History)
import { saveAgentFiles, budgetNeed, agentFileMaxBytes, cleanLink } from "./received.js"; // TODO-6 #87
import { routeNotes, routeLine, unconfirmedTurns } from "./routecheck.js"; // TODO-6 #89 follow-up
export * from "./artifacts.js";
export { ownershipOn, ownerId, ownerPath, recordOwner, readOwner, checkOwner, _resetOwnerCache, oldLogRepos } from "./owners.js";

const buckets = new Map(); // best-effort, per-isolate rate limiter

export function rateLimited(key, limit, now = Date.now()) {
  const windowStart = now - 60000;
  const hits = (buckets.get(key) || []).filter((t) => t > windowStart);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return true;
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) buckets.clear();
  return false;
}

export function _resetRateLimiter() {
  buckets.clear();
}

// Agent review W6 (owner yes 2026-12-14, numbers configurable): every wrong access code counts in a "bad:" bucket per
// client; once it holds wrongCodePerMin wrong codes in the last minute, EVERY code check from that client is refused
// (429, the code is not even looked at) - so wrong codes on the 60/min API routes no longer give 60 guesses a minute.
// Wrong codes still burn the 10/min token bucket too. IPv6 clients are grouped per prefix (default /64: one home or
// phone network gets one bucket, not 2^64). Settings: admin page (people.json wrongCodePerMin / ipv6Prefix) > Worker
// vars WRONG_CODE_PER_MIN / IPV6_PREFIX > 10 and 64. wrongCodePerMin 0 = guard off (emergency switch).
export const DEFAULT_WRONG_CODE_PER_MIN = 10;
export const DEFAULT_IPV6_PREFIX = 64;
export function envWrongCodePerMin(env) {
  const v = String((env && (env.WRONG_CODE_PER_MIN ?? env.RATE_LIMIT_PER_MIN)) ?? "").trim().toLowerCase();
  if (v === "off") return 0;
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n >= 0 && n <= 1000 ? n : DEFAULT_WRONG_CODE_PER_MIN;
}
export function envIpv6Prefix(env) {
  const n = parseInt(String((env && env.IPV6_PREFIX) ?? ""), 10);
  return Number.isInteger(n) && n >= 16 && n <= 128 ? n : DEFAULT_IPV6_PREFIX;
}
export function wrongCodePerMin(env, cfgData = cachedConfigData()) {
  return cfgData && Number.isInteger(cfgData.wrongCodePerMin) ? cfgData.wrongCodePerMin : envWrongCodePerMin(env);
}
export function ipv6Prefix(env, cfgData = cachedConfigData()) {
  return cfgData && Number.isInteger(cfgData.ipv6Prefix) ? cfgData.ipv6Prefix : envIpv6Prefix(env);
}
// "2001:db8:1:2:aaaa::1" -> "2001:db8:1:2::/64" style key (first `bits` bits, rest zero); null if not IPv6.
export function ipv6Group(ip, bits) {
  let s = String(ip || "").trim().toLowerCase();
  if (!s.includes(":") || !/^[0-9a-f:.]+$/.test(s)) return null;
  // an embedded IPv4 tail (::ffff:1.2.3.4) -> two hex groups
  const m4 = s.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m4) {
    const b = m4.slice(2, 6).map(Number);
    if (b.some((x) => x > 255)) return null;
    s = m4[1] + ((b[0] << 8) | b[1]).toString(16) + ":" + ((b[2] << 8) | b[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;
  const groups = head.concat(halves.length === 2 ? new Array(fill).fill("0") : [], tail).map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g))) return null;
  const n = Math.max(0, Math.min(128, bits | 0));
  const out = groups.map((g, i) => {
    const keep = Math.max(0, Math.min(16, n - i * 16));
    return keep === 0 ? 0 : g & (0xffff << (16 - keep)) & 0xffff;
  });
  return out.map((g) => g.toString(16)).join(":") + "/" + n;
}
// The rate-limit key of a request: the IPv4 address, or the IPv6 address cut to its prefix.
export function clientKey(request, env, cfgData) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return ipv6Group(ip, ipv6Prefix(env, cfgData)) || ip;
}
// true = this client already sent wrongCodePerMin wrong codes in the last minute (nothing is counted here).
export function guessBlocked(env, key, cfgData, now = Date.now()) {
  const lim = wrongCodePerMin(env, cfgData);
  if (!lim) return false;
  return (buckets.get("bad:" + key) || []).filter((t) => t > now - 60000).length >= lim;
}
// A wrong code: count it in the bad-code bucket and (unless already done by the route) in the token bucket.
export function badCode(env, key, tokCounted = false) {
  const lim = wrongCodePerMin(env);
  if (lim) rateLimited("bad:" + key, lim);
  if (!tokCounted) rateLimited("tok:" + key, parseInt(env.RATE_LIMIT_PER_MIN || "10", 10));
}
export const GUESS_BLOCKED = { error: "rate_limited", reason: "wrong_codes", message: "Too many wrong access codes from this network - wait a minute." };

async function digest(s) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))));
}

function sameBytes(x, y) {
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function slugify(name) {
  return (
    String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24)
      .replace(/-+$/g, "") || "user"
  );
}

/** All configured people, as [{code, name, slug, admin}]. */
export function people(env) {
  const out = [];
  if (env.ACCESS_CODE) out.push({ code: env.ACCESS_CODE, name: env.OWNER_NAME || "Owner", admin: true });
  if (env.ACCESS_CODES) {
    let parsed = {};
    try {
      parsed = JSON.parse(env.ACCESS_CODES);
    } catch (e) {
      parsed = {};
    }
    for (const [code, v] of Object.entries(parsed || {})) {
      if (!code) continue;
      if (typeof v === "string") out.push({ code, name: v, admin: false });
      else if (v && typeof v === "object") out.push({ code, name: v.name || "user", admin: !!v.admin, ...(typeof v.slug === "string" && /^[a-z0-9-]{1,24}$/.test(v.slug) ? { id: v.slug } : {}) });
    }
  }
  // agent review W8 (owner yes 2026-12-14): a person's identity (slug = log folder, history, prefs) is the people.json
  // key, which no longer changes on rename and is never reused after a removal; v.slug carries it here.
  return out.map(({ id, ...p }) => ({ ...p, slug: id || slugify(p.name) }));
}

/** Constant-time over every configured code (no early exit). */
export async function identify(env, code) {
  const given = await digest(code);
  let found = null;
  for (const p of people(env)) {
    const ok = sameBytes(given, await digest(p.code));
    if (ok && !found) found = p;
  }
  return found ? { name: found.name, slug: found.slug, admin: found.admin } : null;
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Access-Code",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(origin ? corsHeaders(origin) : {}) },
  });
}

function dlDomain(env) {
  return (env.DIRECTLINE_DOMAIN || "https://directline.botframework.com").replace(/\/$/, "");
}

export const CONV_RE = /^[A-Za-z0-9._|:-]{4,200}$/;
const USER_RE = /^dl_[A-Za-z0-9_-]{1,80}$/;
/** A session folder: logs/<day>/<HHMM>-<person>--<conversation> */
export const SESSION_RE = /^logs\/(\d{4}-\d{2}-\d{2})\/(\d{4})-([a-z0-9-]{1,24})--([A-Za-z0-9_-]{1,80})$/;
/** A per-agent session folder (TODO #44): logs/<agent number>/<day>/<HHMM>-<person>--<conversation> */
export const AGENT_SESSION_RE = /^logs\/(\d{1,3})\/(\d{4}-\d{2}-\d{2})\/(\d{4})-([a-z0-9-]{1,24})--([A-Za-z0-9_-]{1,80})$/;
/** Cloudflare Workers Free allows 50 subrequests per request; keep headroom for Direct Line reads. */
export const WRITE_BUDGET = 40;
/** Direct Line pages read per request (one subrequest each). Was 5; long conversations could stop being logged. */
export const DL_MAX_PAGES = 10;
/** agent review W23: first line of an /export (Download / Save) that hit DL_MAX_PAGES. */
export const PARTIAL_NOTE = "> ⚠ Incomplete: this conversation is longer than the Worker reads in one go (" + DL_MAX_PAGES + " Direct Line pages) - the newest messages may be missing.";
/** Subrequests one /log call may use in total (Direct Line reads + GitHub writes); 2 spare below the 50 limit. */
export const SUBREQUEST_BUDGET = 48;

/** {num (null = old flat layout), date, hm, person, conv} for either folder layout, or null. */
export function parseSession(folder) {
  let m = SESSION_RE.exec(folder);
  if (m) return { num: null, date: m[1], hm: m[2], person: m[3], conv: m[4] };
  m = AGENT_SESSION_RE.exec(folder);
  if (m) return { num: parseInt(m[1], 10), date: m[2], hm: m[3], person: m[4], conv: m[5] };
  return null;
}

/** Agent folder number for this request (main.js sets LOG_AGENT_NUM from the agent registry), or null. */
export function agentNum(env) {
  const n = Number(env.LOG_AGENT_NUM);
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
}

// ---------- transcript helpers ----------

export function b64utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function localParts(iso, offsetMin) {
  const t = Date.parse(iso);
  const s = new Date((Number.isFinite(t) ? t : Date.now()) + offsetMin * 60000).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 19), hm: s.slice(11, 16).replace(":", "") };
}

function tzLabel(offsetMin) {
  if (offsetMin === 330) return "IST";
  const a = Math.abs(offsetMin);
  return "UTC" + (offsetMin < 0 ? "-" : "+") + String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0");
}

function isUser(a) {
  const id = (a.from && a.from.id) || "";
  return (a.from && a.from.role === "user") || id.startsWith("dl_");
}

/**
 * One attachment line. TODO-6 #87: the Direct Line link is never written with its query ("?t=<token>"); for agent
 * files `info` says where the Worker saved the file ({saved}) or why it didn't ({notSaved}).
 */
export function describeAttachment(att, info) {
  const ct = att.contentType || "unknown";
  if (ct.startsWith("application/vnd.microsoft.card")) {
    let body = "";
    try {
      body = JSON.stringify(att.content);
    } catch (e) {}
    if (body.length > 3000) body = body.slice(0, 3000) + "...(truncated)";
    return "*(" + ct.replace("application/vnd.microsoft.card.", "") + " card)*\n\n<details><summary>card JSON</summary>\n\n```json\n" + body + "\n```\n</details>";
  }
  let line = "📎 **" + (att.name || "file") + "** (" + ct + ")";
  if (info && info.saved) {
    const s = info.saved;
    return line + " — saved to `" + s.repo + "` → `" + s.path + "` (" + s.bytes + " bytes, SHA-256 `" + s.sha256 + "`)";
  }
  if (info && info.notSaved) line += " — not saved: " + info.notSaved;
  const link = cleanLink(att.contentUrl);
  if (link) line += " · link (expires; access token removed): " + link;
  return line;
}

/**
 * A card button click (Adaptive Card Action.Submit) arrives as a user message with no text and a "value" object.
 * Copilot Studio's "Connection Required" card sends {decision: "retry" | "deny", ...}. Without this the transcript
 * showed an empty message. -> "(clicked: Retry)", "(card submitted: {...})" (max 500 chars) or "".
 */
export function clickLabel(a) {
  const v = a && a.value;
  if (!v || typeof v !== "object") return "";
  if (typeof v.decision === "string" && v.decision) return "(clicked: " + v.decision.charAt(0).toUpperCase() + v.decision.slice(1) + ")";
  let j = "";
  try {
    j = JSON.stringify(v);
  } catch (e) {
    j = "";
  }
  if (!j || j === "{}") return "(card submitted)";
  return "(card submitted: " + (j.length > 500 ? j.slice(0, 500) + "..." : j) + ")";
}

export function renderTranscript(conversationId, activities, offsetMin, person) {
  const msgs = activities.filter((a) => a.type === "message");
  const label = tzLabel(offsetMin);
  const now = new Date().toISOString();
  const first = localParts((activities[0] && activities[0].timestamp) || now, offsetMin);
  const last = localParts((activities[activities.length - 1] && activities[activities.length - 1].timestamp) || now, offsetMin);
  const firstUser = msgs.find(isUser);
  const userId = (firstUser && firstUser.from && firstUser.from.id) || "";
  const who = (person && person.name) || "You";
  const out = [
    "# Conversation " + first.date + " " + first.time + " " + label,
    "",
    "| | |",
    "|---|---|",
    "| Person | " + who + " |",
    "| Conversation ID | `" + conversationId + "` |",
    "| User ID | `" + userId + "` |",
    "| Started | " + first.date + " " + first.time + " " + label + " |",
    "| Last activity | " + last.date + " " + last.time + " " + label + " |",
    "| Messages | " + msgs.length + " (" + who + ": " + msgs.filter(isUser).length + ", agent: " + msgs.filter((m) => !isUser(m)).length + ") |",
    "",
    "---",
    "",
  ];
  for (const a of msgs) {
    const p = localParts(a.timestamp || a.localTimestamp, offsetMin);
    out.push("### " + (isUser(a) ? "🧑 " + who : "🤖 " + ((a.from && a.from.name) || "Agent")) + " · " + p.time, "");
    if (a.text) out.push(isUser(a) ? userText(a.text) : a.text, "");
    else if (clickLabel(a)) out.push(clickLabel(a), "");
    for (const att of a.attachments || []) out.push(describeAttachment(att), "");
    const sa = a.suggestedActions && a.suggestedActions.actions;
    if (sa && sa.length) out.push("> Suggested: " + sa.map((x) => x.title || x.value).join(" · "), "");
  }
  return out.join("\n");
}

/** Name used by /export downloads: one Markdown file for the whole conversation. */
export function logPath(conversationId, activities, offsetMin, slug, num) {
  return sessionFolder(conversationId, activities, offsetMin, slug, num) + ".md";
}

/** logs/[<agent number>/]<day>/<HHMM>-<person>--<conversation>, dated by the conversation's first activity. */
export function sessionFolder(conversationId, activities, offsetMin, slug, num) {
  const p = localParts((activities[0] && activities[0].timestamp) || new Date().toISOString(), offsetMin);
  const safe = conversationId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  return "logs/" + (num ? num + "/" : "") + p.date + "/" + p.hm + "-" + (slug || "user") + "--" + safe;
}

/** 0000-session.md: written once, never changed. `agent` ({num, id, name}) is optional. */
export function sessionHeader(conversationId, activities, offsetMin, person, userId, agent) {
  const label = tzLabel(offsetMin);
  const first = localParts((activities[0] && activities[0].timestamp) || new Date().toISOString(), offsetMin);
  const rows = [
    "# Conversation " + first.date + " " + first.time + " " + label,
    "",
    "| | |",
    "|---|---|",
    "| Person | " + ((person && person.name) || "You") + " |",
  ];
  if (agent && agent.num) rows.push("| Agent | " + (agent.name || agent.id || "Agent") + (agent.id ? " (`" + agent.id + "`)" : "") + " · folder `logs/" + agent.num + "/` |");
  rows.push(
    "| Conversation ID | `" + conversationId + "` |",
    "| User ID | `" + (userId || "") + "` |",
    "| Started | " + first.date + " " + first.time + " " + label + " |",
    ""
  );
  return rows.join("\n");
}

/** logs/<N>/AGENT.md: says which agent folder N belongs to. Created once (create-only), never updated. */
export function agentNote(agent, activities, offsetMin) {
  const first = localParts((activities && activities[0] && activities[0].timestamp) || new Date().toISOString(), offsetMin);
  return [
    "# logs/" + agent.num + "/ = " + (agent.name || agent.id || "Agent"),
    "",
    "| | |",
    "|---|---|",
    "| Folder number | " + agent.num + " |",
    "| Agent id | `" + (agent.id || "") + "` |",
    "| Agent name | " + (agent.name || "") + " |",
    "| First conversation logged | " + first.date + " " + first.time + " " + tzLabel(offsetMin) + " |",
    "",
    "Written once by the token Worker when this agent's first conversation was logged (create-only, never changed).",
    "Folder numbers come from the Worker's agent registry (agent-webchat `docs/AGENTS.md`): the default agent is `1`,",
    "agents in the `AGENTS` secret use their `\"num\"`. A number is never reused for a different agent.",
    "Full list: [`logs/AGENTS.md`](../AGENTS.md). Each session's `0000-session.md` also names its agent.",
    "",
  ].join("\n");
}

/**
 * Agent review low list (transcript spoofing): a person's message with a heading line ("### 🤖 Agent · 10:00") read as
 * an agent turn in the transcript. Headings in a person's text are escaped (shown as text, "\#"); code fences kept.
 */
export function userText(text) {
  let fence = null;
  return String(text).split("\n").map((line) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; return line; }
    if (fence) return line;
    return line.replace(/^(\s{0,3})(#{1,6})(?=\s|$)/, "$1\\$2");
  }).join("\n");
}

/** NNNN-HHMMSS-user|agent.md for the index-th message (1-based). */
export function messageFile(a, index, offsetMin, person, infos, routeNote) {
  const p = localParts(a.timestamp || a.localTimestamp, offsetMin);
  const user = isUser(a);
  const out = ["### " + (user ? "🧑 " + ((person && person.name) || "You") : "🤖 " + ((a.from && a.from.name) || "Agent")) + " · " + p.time, ""];
  if (a.text) out.push(user ? userText(a.text) : a.text, "");
  else if (clickLabel(a)) out.push(clickLabel(a), "");
  (a.attachments || []).forEach((att, k) => out.push(describeAttachment(att, infos && infos[k]), ""));
  const rl = user ? "" : routeLine(routeNote); // TODO-6 #89: relayed reply without "answered-by … | routed: yes"
  if (rl) out.push(rl, "");
  const sa = a.suggestedActions && a.suggestedActions.actions;
  if (sa && sa.length) out.push("> Suggested: " + sa.map((x) => x.title || x.value).join(" · "), "");
  return {
    name: String(index).padStart(4, "0") + "-" + p.time.replace(/:/g, "") + "-" + (user ? "user" : "agent") + ".md",
    content: out.join("\n"),
  };
}

/**
 * Reads the conversation's activities page by page (watermark), at most DL_MAX_PAGES requests.
 * `meta` (optional) receives {pages, complete}: complete = false when the page limit was hit before the end.
 */
export async function fetchActivities(env, conversationId, meta) {
  const base = dlDomain(env) + "/v3/directline/conversations/" + encodeURIComponent(conversationId) + "/activities";
  const seen = new Set();
  const all = [];
  let wm = null;
  let pages = 0;
  let complete = false;
  for (let i = 0; i < DL_MAX_PAGES; i++) {
    const r = await fetch(base + (wm ? "?watermark=" + encodeURIComponent(wm) : ""), {
      headers: { Authorization: "Bearer " + env.DIRECTLINE_SECRET },
    });
    pages++;
    if (!r.ok) {
      const e = new Error("directline_error");
      e.status = r.status;
      throw e;
    }
    const j = await r.json();
    const acts = j.activities || [];
    for (const a of acts) {
      if (a.id && seen.has(a.id)) continue;
      if (a.id) seen.add(a.id);
      all.push(a);
    }
    if (!j.watermark || j.watermark === wm || acts.length === 0) {
      complete = true;
      break;
    }
    wm = j.watermark;
  }
  if (meta) {
    meta.pages = pages;
    meta.complete = complete;
  }
  return all;
}

export function ghHeaders(env, accept, token) {
  return {
    Authorization: "Bearer " + (token || env.LOG_REPO_TOKEN),
    Accept: accept || "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "agent-webchat-logger",
    "Content-Type": "application/json",
  };
}

export function contentsUrl(env, path, repo) {
  return "https://api.github.com/repos/" + (repo || env.LOG_REPO) + "/contents/" + path.split("/").map(encodeURIComponent).join("/");
}

/**
 * Create-only write. No read, no sha, so it can never overwrite an existing file:
 * GitHub answers 422 when the path already exists, which counts as "already written".
 * 409 (branch moved under us by a parallel write) is retried.
 */
export async function createOnly(env, path, content, message, budget, target) {
  const url = contentsUrl(env, path, target && target.repo);
  const req = { message, content: b64utf8(content) };
  if (!target) req.branch = env.LOG_BRANCH || "main"; // artifact repo: default branch
  const body = JSON.stringify(req);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (budget.left <= 0) return { error: "budget" };
    budget.left--;
    const p = await fetch(url, { method: "PUT", headers: ghHeaders(env, null, target && target.token), body });
    if (p.ok) return { created: true };
    if (p.status === 422) return (await exists422(p)) ? { exists: true } : { error: "github_write_422" };
    if (p.status !== 409) return { error: "github_write_" + p.status };
  }
  return { error: "github_conflict" };
}

/**
 * Agent review 2026-12-13 (data loss): a 422 on a create-only PUT means "already there" only when GitHub says so
 * ('"sha" wasn't supplied' / "already exists"). Any other 422 (bad content, bad branch, ...) wrote nothing and is
 * a failure - counting it as written moved the log cursor on and lost the message.
 */
export async function exists422(res) {
  const text = await res.text().catch(() => "");
  return /\bsha\b.{0,3} wasn.t supplied|already exists/i.test(text);
}

/** Read every file of one session folder with a single GraphQL request. */
async function readSessionFolder(env, folder, repo) {
  const [owner, name] = String(repo || env.LOG_REPO).split("/");
  const query =
    "query($o:String!,$n:String!,$e:String!){repository(owner:$o,name:$n){object(expression:$e){" +
    "... on Tree{entries{name type object{... on Blob{text} ... on Tree{entries{name type object{... on Blob{text}}}}}}}}}}"; // + thinking/ (TODO #3)
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: ghHeaders(env),
    body: JSON.stringify({ query, variables: { o: owner, n: name, e: (env.LOG_BRANCH || "main") + ":" + folder } }),
  });
  if (!r.ok) return { error: "github_read_" + r.status };
  const j = await r.json();
  if (j.errors && !j.data) return { error: "github_read_graphql" };
  const obj = j.data && j.data.repository && j.data.repository.object;
  if (!obj || !obj.entries) return { error: "not_found" };
  // Only 0000-session.md and the NNNN-...md message files (same rule as /history): the 💾 Save file that sits in the
  // same folder (TODO #57) is the whole conversation again and must not be joined in twice.
  const files = obj.entries
    .filter((e) => e.type === "blob" && /^\d{4}-.*\.md$/.test(e.name))
    .map((e) => ({ name: e.name, text: (e.object && e.object.text) || "" }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const th = obj.entries.find((e) => e.type === "tree" && e.name === "thinking"); // TODO #3 part 3
  return { files, thinking: thinkingFiles(th && th.object && th.object.entries) };
}

/** Join a session folder's files into one transcript (header, rule, messages in order). */
export function joinSession(files) {
  const head = files.find((f) => f.name === "0000-session.md");
  const msgs = files
    .filter((f) => f.name !== "0000-session.md")
    .slice()
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return ((head ? head.text.replace(/\s+$/, "") + "\n" : "") + "| Messages | " + msgs.length + " |\n\n---\n\n" +
    msgs.map((f) => f.text.replace(/\s+$/, "")).join("\n\n") + "\n");
}

// ---------- handlers ----------

async function readJson(request) {
  try {
    return (await request.json()) || {};
  } catch (e) {
    return {};
  }
}

async function handleToken(env, origin, person) {
  const domain = dlDomain(env);
  const userId = "dl_" + crypto.randomUUID();
  let dl;
  try {
    dl = await fetch(domain + "/v3/directline/tokens/generate", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.DIRECTLINE_SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({ user: { id: userId, name: person.name } }),
    });
  } catch (e) {
    return json({ error: "directline_unreachable" }, 502, origin);
  }
  if (!dl.ok) return json({ error: "directline_error", status: dl.status }, 502, origin);
  const data = await dl.json();
  const out = {
    token: data.token,
    expires_in: data.expires_in,
    conversationId: data.conversationId,
    userId,
    domain: domain + "/v3/directline",
    name: person.name,
    admin: person.admin,
    serverNow: Date.now(), // W16: the page compares Direct Line timestamps on this clock
  };
  // TODO #49: remember who started it. A failed write doesn't block the chat (only later /resume by a non-admin).
  if (ownershipOn(env) && person.owner) {
    const rec = await recordOwner(env, data.conversationId, person.owner, env.LOG_AGENT_ID || "");
    out.ownerRecorded = !!rec.recorded;
  }
  return json(out, 200, origin);
}

async function handleResume(env, origin, person, body) {
  const id = body.conversationId;
  if (typeof id !== "string" || !CONV_RE.test(id)) return json({ error: "bad_conversation_id" }, 400, origin);
  const deny = await checkOwner(env, id, person);
  if (deny) return json({ error: deny.error }, deny.status, origin);
  const domain = dlDomain(env);
  let r;
  try {
    r = await fetch(domain + "/v3/directline/conversations/" + encodeURIComponent(id), {
      headers: { Authorization: "Bearer " + env.DIRECTLINE_SECRET },
    });
  } catch (e) {
    return json({ error: "directline_unreachable" }, 502, origin);
  }
  if (r.status === 403 || r.status === 404) return json({ error: "conversation_expired", status: r.status }, 410, origin);
  if (!r.ok) return json({ error: "directline_error", status: r.status }, 502, origin);
  const data = await r.json();
  if (!data.token) return json({ error: "directline_error", status: 0 }, 502, origin);
  return json(
    {
      token: data.token,
      expires_in: data.expires_in,
      conversationId: data.conversationId || id,
      domain: domain + "/v3/directline",
      name: person.name,
      admin: person.admin,
      serverNow: Date.now(), // W16
    },
    200,
    origin
  );
}

async function loadConversation(env, origin, body, person) {
  const id = body.conversationId;
  if (typeof id !== "string" || !CONV_RE.test(id)) return { res: json({ error: "bad_conversation_id" }, 400, origin) };
  const deny = await checkOwner(env, id, person);
  if (deny) return { res: json({ error: deny.error }, deny.status, origin) };
  try {
    const meta = {};
    const acts = await fetchActivities(env, id, meta);
    return { id, acts, meta };
  } catch (e) {
    return { res: json({ error: "directline_error", status: e.status || 0 }, 502, origin) };
  }
}

async function handleLog(env, origin, person, body) {
  if (!env.LOG_REPO || !env.LOG_REPO_TOKEN) return json({ logged: false, reason: "logging_disabled" }, 200, origin);
  const c = await loadConversation(env, origin, body, person);
  if (c.res) return c.res;
  const msgs = c.acts.filter((a) => a.type === "message");
  if (!msgs.length) return json({ logged: false, reason: "empty" }, 200, origin);
  const offset = parseInt(env.LOG_TZ_OFFSET_MIN || "330", 10);
  const num = agentNum(env);
  const agent = num ? { num, id: env.LOG_AGENT_ID || "", name: env.LOG_AGENT_NAME || "" } : null;
  const folder = sessionFolder(c.id, c.acts, offset, person.slug, num);
  const since = Number.isInteger(body.since) && body.since > 0 ? Math.min(body.since, msgs.length) : 0;
  const firstUser = msgs.find(isUser);
  const userId = typeof body.userId === "string" && USER_RE.test(body.userId)
    ? body.userId
    : (firstUser && firstUser.from && firstUser.from.id) || "";
  // Direct Line reads already used part of the 50-subrequest allowance: writes get what is left.
  const budget = { left: Math.max(1, Math.min(WRITE_BUDGET, SUBREQUEST_BUDGET - ((c.meta && c.meta.pages) || 0))) };
  const label = "log(" + person.slug + "): " + folder.slice(5);
  let written = 0;
  let done = since;

  if (since === 0) {
    const h = await createOnly(env, folder + "/0000-session.md", sessionHeader(c.id, c.acts, offset, person, userId, agent), label + " start", budget);
    if (h.error) return json({ logged: false, error: h.error, folder, total: 0 }, 502, origin);
    if (h.created) written++;
    // Name the agent folder once (422 = already there). Best effort: a failure here never blocks the transcript.
    if (agent) await createOnly(env, "logs/" + num + "/AGENT.md", agentNote(agent, c.acts, offset), "log: logs/" + num + "/ = " + (agent.id || "agent"), budget);
  }
  // TODO-6 #87: an agent's files are saved to the artifacts pool first, so the message file can name them.
  const files = { encodedLeft: agentFileMaxBytes(env), picked: false, saved: 0, savedFiles: [], notSaved: [] };
  const route = routeNotes(msgs, isUser, env.LOG_AGENT_ID); // TODO-6 #89 follow-up (read-only; own-id routes skipped)
  for (let i = since; i < msgs.length; i++) {
    let infos;
    if (!isUser(msgs[i])) {
      files.probe = i === since; // agent review (c): the message an earlier call may have deferred half-way
      const need = budgetNeed(env, msgs[i], files);
      if (need && budget.left < need + 1) break; // + the message file itself; next /log call continues here
      if (need) {
        const s = await saveAgentFiles(env, msgs[i], i + 1, folder, label, budget, files);
        if (s.defer) break;
        if (s.error) return json({ logged: false, error: s.error, folder, total: done }, 502, origin);
        infos = s.infos;
      }
    }
    const f = messageFile(msgs[i], i + 1, offset, person, infos, route.notes[i]);
    const r = await createOnly(env, folder + "/" + f.name, f.content, label + " #" + (i + 1), budget);
    if (r.error === "budget") break;
    if (r.error) return json({ logged: false, error: r.error, folder, total: done }, 502, origin);
    if (r.created) written++;
    done = i + 1;
    (infos || []).forEach((x, k) => {
      const name = String((msgs[i].attachments[k] || {}).name || "file").slice(0, 120);
      if (x && x.saved) {
        files.saved++;
        // #87 part 2: the page links to the copies (capped so the reply stays small)
        if (files.savedFiles.length < 20) files.savedFiles.push({ message: i + 1, name, repo: x.saved.repo, path: x.saved.path, bytes: x.saved.bytes });
      } else if (x && x.notSaved && files.notSaved.length < 20) {
        const ns = { message: i + 1, name, reason: x.notSaved };
        // #87 part 3: over the cap → the page may save it through /artifact (it finds the file by activity id + index)
        if (x.tooBig) Object.assign(ns, { tooBig: true, id: String(msgs[i].id || "").slice(0, 200), k });
        files.notSaved.push(ns);
      }
    });
  }
  const out = { logged: true, folder, written, total: done, more: done < msgs.length };
  if (files.saved || files.notSaved.length) out.agentFiles = { saved: files.saved, savedFiles: files.savedFiles, notSaved: files.notSaved };
  const unconfirmed = unconfirmedTurns(route.turns, since, done);
  if (unconfirmed.length) out.routeCheck = { unconfirmed: unconfirmed.slice(0, 10) };
  if (c.meta && c.meta.complete === false) out.partial = true; // hit DL_MAX_PAGES: newest messages may be missing
  return json(out, 200, origin);
}

async function handleExport(env, origin, person, body) {
  const c = await loadConversation(env, origin, body, person);
  if (c.res) return c.res;
  const offset = parseInt(env.LOG_TZ_OFFSET_MIN || "330", 10);
  const md = renderTranscript(c.id, c.acts, offset, person);
  const filename = logPath(c.id, c.acts, offset, person.slug, agentNum(env)).split("/").slice(1).join("_");
  const folder = sessionFolder(c.id, c.acts, offset, person.slug, agentNum(env));
  // TODO #3 part 3: ⬇ Download / 💾 Save ask for this chat's 💭 reasoning files (its log folder's thinking/) as well;
  // /thinking's own folder lookup doesn't (no extra read).
  let out = md;
  let thinking = 0;
  if (body.thinking === true && thinkingInTranscript(env) && env.LOG_REPO && env.LOG_REPO_TOKEN) {
    const res = await readSessionFolder(env, folder).catch(() => ({ error: "unreachable" }));
    if (!res.error && res.thinking && res.thinking.length) {
      out = addThinking(md, res.thinking);
      thinking = res.thinking.length;
    }
  }
  const res = { markdown: out, filename, folder, thinking };
  // agent review W23 (2026-12-13): more than DL_MAX_PAGES Direct Line pages -> say so in the file and the answer
  if (c.meta && c.meta.complete === false) {
    res.partial = true;
    res.markdown = PARTIAL_NOTE + "\n\n" + out;
  }
  return json(res, 200, origin);
}

async function handleHistory(env, origin, person, body) {
  if (!env.LOG_REPO || !env.LOG_REPO_TOKEN) return json({ items: [], reason: "logging_disabled" }, 200, origin);
  // TODO #29: a few days per page (src/historypage.js) instead of the recursive tree below, which GitHub truncates
  // as the logs grow. HISTORY_PAGED = "on" in wrangler.toml; unset / "off" = this old read, unchanged.
  if (historyPaged(env)) {
    const r = await pagedHistory(env, person, body || {});
    return r.error ? json({ error: r.error }, 502, origin) : json(r, 200, origin);
  }
  // TODO #52 part 2: the current logs repo first, then each older one (LOG_REPOS_OLD, read only). A session folder
  // found in both (a chat continued after a switch) is listed once and each message file is counted once.
  const repos = [env.LOG_REPO].concat(oldLogRepos(env));
  const sessions = new Map();
  const sortKey = new Map();
  const seen = new Set();
  let read = false;
  let truncated = false;
  for (let ri = 0; ri < repos.length; ri++) {
    const url =
      "https://api.github.com/repos/" + repos[ri] + "/git/trees/" + encodeURIComponent(env.LOG_BRANCH || "main") + "?recursive=1";
    let r;
    try {
      r = await fetch(url, { headers: ghHeaders(env) });
    } catch (e) {
      if (ri === 0) throw e;
      continue;
    }
    if (r.status === 404 || r.status === 409) continue; // empty repo
    if (!r.ok) {
      if (ri === 0) return json({ error: "github_read_" + r.status }, 502, origin);
      continue; // an older repo the token can't read is skipped; the current one still lists
    }
    const tree = await r.json();
    read = true;
    if (tree.truncated) truncated = true;
    for (const t of tree.tree || []) {
      if (t.type !== "blob") continue;
      const slash = t.path.lastIndexOf("/");
      const folder = t.path.slice(0, slash);
      const m = parseSession(folder);
      if (!m || !/^\d{4}-.*\.md$/.test(t.path.slice(slash + 1))) continue;
      if (!person.admin && m.person !== person.slug) continue;
      let s = sessions.get(folder);
      if (!s) {
        s = { path: folder, date: m.date, time: m.hm.slice(0, 2) + ":" + m.hm.slice(2), person: m.person, messages: 0 };
        if (m.num) s.agent = m.num;
        if (ri > 0) s.repo = repos[ri]; // only in an older logs repo
        sessions.set(folder, s);
        sortKey.set(folder, m.date + m.hm + "-" + m.person + "--" + m.conv);
      }
      if (seen.has(t.path)) continue;
      seen.add(t.path);
      if (!t.path.endsWith("/0000-session.md")) s.messages++;
    }
  }
  if (!read) return json({ items: [] }, 200, origin);
  // Newest first by date/time, across the old flat folders and the per-agent ones.
  const items = [...sessions.values()].sort((a, b) => {
    const x = sortKey.get(a.path), y = sortKey.get(b.path);
    return x < y ? 1 : x > y ? -1 : a.path < b.path ? 1 : a.path > b.path ? -1 : 0;
  });
  return json({ items: items.slice(0, 300), truncated: truncated || items.length > 300 }, 200, origin);
}

async function handleTranscript(env, origin, person, body) {
  if (!env.LOG_REPO || !env.LOG_REPO_TOKEN) return json({ error: "logging_disabled" }, 400, origin);
  const m = typeof body.path === "string" ? parseSession(body.path) : null;
  if (!m) return json({ error: "bad_path" }, 400, origin);
  if (!person.admin && m.person !== person.slug) return json({ error: "forbidden" }, 403, origin);
  // TODO #52 part 2: the folder may be in the current logs repo, an older one, or both (a chat continued after a
  // switch). Files are joined by name; the current repo wins for a name found twice. An older repo that can't be
  // read is skipped; the current one must answer (as before).
  const byName = new Map();
  const thinkByName = new Map(); // TODO #3 part 3
  const repos = [env.LOG_REPO].concat(oldLogRepos(env));
  for (let ri = 0; ri < repos.length; ri++) {
    const res = await readSessionFolder(env, body.path, repos[ri]);
    if (res.error && res.error !== "not_found" && ri === 0) return json({ error: res.error }, 502, origin);
    if (res.error) continue;
    for (const f of res.files) if (!byName.has(f.name)) byName.set(f.name, f);
    for (const f of res.thinking || []) if (!thinkByName.has(f.name)) thinkByName.set(f.name, f);
  }
  if (!byName.size) return json({ error: "not_found" }, 404, origin);
  const files = [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const think = thinkingInTranscript(env) ? [...thinkByName.values()] : [];
  return json({ markdown: addThinking(joinSession(files), think), path: body.path, files: files.length, thinking: think.length }, 200, origin);
}

const ROUTES = {
  "/token": { bucket: "tok" },
  "/resume": { bucket: "tok" },
  "/log": { bucket: "api" },
  "/export": { bucket: "api" },
  "/history": { bucket: "api" },
  "/transcript": { bucket: "api" },
  "/artifact": { bucket: "api" },
  "/artifact/put": { bucket: "api" },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
    const originOk = allowed.includes(origin);

    if (url.pathname === "/health") {
      return json(
        {
          ok: true,
          configured: Boolean(env.DIRECTLINE_SECRET && people(env).length),
          logging: Boolean(env.LOG_REPO && env.LOG_REPO_TOKEN),
          artifacts: artifactsEnabled(env),
          people: people(env).length,
          // agent review W9 (owner yes 2026-12-14): is the chat-ownership check (#49) really on? Only on/off - never
          // which secret is missing (the admin page explains that).
          ownerCheck: ownershipOn(env) ? "on" : "off",
        },
        200,
        originOk ? origin : null
      );
    }
    const route = ROUTES[url.pathname];
    if (!route) return json({ error: "unknown_route" }, 404, null); // agent review W21: errorlog skips this word
    if (!originOk) return json({ error: "origin_not_allowed" }, 403, null);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
    if (!env.DIRECTLINE_SECRET || !people(env).length) return json({ error: "server_not_configured" }, 500, origin);

    const ip = clientKey(request, env);
    const tokLimit = parseInt(env.RATE_LIMIT_PER_MIN || "10", 10);
    const limit = route.bucket === "tok" ? tokLimit : parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10);
    if (rateLimited(route.bucket + ":" + ip, limit)) return json({ error: "rate_limited" }, 429, origin);

    if (guessBlocked(env, ip)) return json(GUESS_BLOCKED, 429, origin); // W6
    const code = request.headers.get("X-Access-Code") || "";
    let person = await identify(env, code);
    if (person && ownershipOn(env)) person = { ...person, owner: await ownerId(env, code) };
    if (!person) {
      // wrong guesses on any endpoint also burn the token bucket (brute-force guard)
      badCode(env, ip, route.bucket === "tok"); // W6: + the bad-code bucket that blocks further guesses
      return json({ error: "bad_access_code" }, 401, origin);
    }

    if (url.pathname === "/artifact/put") return handleArtifactPut(request, env, origin, person, url);
    const body = url.pathname === "/token" ? {} : await readJson(request); // /history: {before} (TODO #29)
    switch (url.pathname) {
      case "/artifact":
        return handleArtifact(env, origin, person, body);
      case "/token":
        return handleToken(env, origin, person);
      case "/resume":
        return handleResume(env, origin, person, body);
      case "/log":
        return handleLog(env, origin, person, body);
      case "/export":
        return handleExport(env, origin, person, body);
      case "/history":
        return handleHistory(env, origin, person, body);
      default:
        return handleTranscript(env, origin, person, body);
    }
  },
};
