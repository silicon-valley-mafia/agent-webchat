/**
 * TODO-6 #194 (owner 2026-12-12 22:54 IST): settings follow the ACCESS CODE to every device (kept by the Worker,
 * not per browser). #196 (23:02 IST): chat names given with ✎ Rename follow the code too.
 *
 * POST /prefs {op:"get"}                       -> {prefs:{otherDevices?, titles}, updatedAt}
 * POST /prefs {op:"set", patch:{otherDevices?: true|false, titles?: {<conversationId>: "name" | "" | null},
 *                              groups?: {<conversationId>: "group" | "" | null}, collapsed?: ["group", ...]}}
 *                                              -> the merged {prefs, updatedAt}   ("" / null removes a name / group)
 * #197 (decided by the bridge 2026-12-13): chat groups = folders the person makes (📁 in the Chats list); collapsed =
 * the groups shown closed (the list is replaced as a whole). Max PREFS_GROUPS_MAX different groups.
 * Any valid access code (readOnly included: these are only the person's own page settings).
 * Stored as ONE small JSON file per person in the logs repo: prefs/<person slug>.json (never the code itself).
 * Writes read the file first and send its sha; a parallel write from another device (409/422) is re-read and
 * merged again (max 3 tries), so two devices never overwrite each other's change.
 * "Other devices" stays OFF unless the person ticked it (owner decision #194 b): a missing value = off.
 * Off: PREFS = "off" in wrangler.toml (also off without LOG_REPO / LOG_REPO_TOKEN) -> {off:true}; the page then
 * keeps everything per browser as before.
 */
import { identify, rateLimited, json, ghHeaders, contentsUrl, b64utf8, CONV_RE, clientKey, badCode, guessBlocked, GUESS_BLOCKED } from "./index.js";
import { retryPause } from "./peopleadmin.js";
import { oldLogRepos } from "./owners.js";

export const PREFS_TITLE_MAX = 80; // characters per chat name
export const PREFS_TITLES_MAX = 300; // names kept per person (oldest dropped first)
export const PREFS_GROUP_MAX = 40; // characters per group name (#197)
export const PREFS_GROUPS_MAX = 50; // different groups per person (#197)
const TRIES = 3;

export function prefsOn(env) {
  return String((env && env.PREFS) || "").toLowerCase() !== "off" && Boolean(env && env.LOG_REPO && env.LOG_REPO_TOKEN);
}

export function prefsPath(slug) {
  return "prefs/" + slug + ".json";
}

/** Pure: first n UTF-16 units without cutting an emoji in half (bug hunt 14, 2026-12-13: a name ending in an emoji
 *  at the limit kept half of it, saved as "\ufffd"). Same rule as web/prefs.js so both sides agree on a name. */
export function cutText(s, n) {
  let out = String(s).slice(0, n);
  if (/[\ud800-\udbff]$/.test(out)) out = out.slice(0, -1);
  return out;
}

/** Pure: one chat name, cleaned (one line, trimmed, max PREFS_TITLE_MAX). "" = no name. */
export function cleanTitle(v) {
  if (typeof v !== "string") return "";
  return cutText(v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim(), PREFS_TITLE_MAX).trim();
}

/** Pure: one group name (#197), cleaned like a chat name but max PREFS_GROUP_MAX. */
export function cleanGroup(v) {
  return cutText(cleanTitle(v), PREFS_GROUP_MAX).trim();
}

/** Pure: a stored/sent prefs object -> only the known keys with valid values. */
export function cleanPrefs(p) {
  const src = p && typeof p === "object" ? p : {};
  const out = { titles: {} };
  if (typeof src.otherDevices === "boolean") out.otherDevices = src.otherDevices;
  const t = src.titles && typeof src.titles === "object" && !Array.isArray(src.titles) ? src.titles : {};
  for (const k of Object.keys(t)) {
    const v = cleanTitle(t[k]);
    if (v && CONV_RE.test(k)) out.titles[k] = v;
  }
  const keys = Object.keys(out.titles);
  if (keys.length > PREFS_TITLES_MAX) for (const k of keys.slice(0, keys.length - PREFS_TITLES_MAX)) delete out.titles[k];
  // #197: groups {conv: name}; newest entries kept; at most PREFS_GROUPS_MAX different names
  const g = src.groups && typeof src.groups === "object" && !Array.isArray(src.groups) ? src.groups : {};
  const gk = Object.keys(g).filter((k) => CONV_RE.test(k) && cleanGroup(g[k])).slice(-PREFS_TITLES_MAX);
  const names = new Set();
  out.groups = {};
  for (const k of gk) {
    const v = cleanGroup(g[k]);
    if (!names.has(v) && names.size >= PREFS_GROUPS_MAX) continue;
    names.add(v);
    out.groups[k] = v;
  }
  const c = Array.isArray(src.collapsed) ? src.collapsed : [];
  out.collapsed = [...new Set(c.map(cleanGroup).filter(Boolean))].slice(0, PREFS_GROUPS_MAX);
  return out;
}

/** Pure: the request's patch, or {error}. Only otherDevices (boolean) and titles ({conv: string|null}) are allowed. */
export function patchInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const p = b.patch && typeof b.patch === "object" && !Array.isArray(b.patch) ? b.patch : null;
  if (!p) return { error: "no_patch" };
  const out = {};
  for (const k of Object.keys(p)) if (["otherDevices", "titles", "groups", "collapsed"].indexOf(k) < 0) return { error: "unknown_setting", setting: k.slice(0, 40) };
  if ("otherDevices" in p) {
    if (typeof p.otherDevices !== "boolean") return { error: "bad_value", setting: "otherDevices" };
    out.otherDevices = p.otherDevices;
  }
  if ("titles" in p) {
    const t = p.titles;
    if (!t || typeof t !== "object" || Array.isArray(t)) return { error: "bad_value", setting: "titles" };
    const keys = Object.keys(t);
    if (keys.length > 50) return { error: "too_many", max: 50 };
    out.titles = {};
    for (const k of keys) {
      if (!CONV_RE.test(k)) return { error: "bad_value", setting: "titles" };
      if (t[k] !== null && typeof t[k] !== "string") return { error: "bad_value", setting: "titles" };
      out.titles[k] = t[k] === null ? "" : cleanTitle(t[k]);
    }
  }
  if ("groups" in p) {
    const t = p.groups;
    if (!t || typeof t !== "object" || Array.isArray(t)) return { error: "bad_value", setting: "groups" };
    const keys = Object.keys(t);
    if (keys.length > 50) return { error: "too_many", max: 50 };
    out.groups = {};
    for (const k of keys) {
      if (!CONV_RE.test(k) || (t[k] !== null && typeof t[k] !== "string")) return { error: "bad_value", setting: "groups" };
      out.groups[k] = t[k] === null ? "" : cleanGroup(t[k]);
    }
  }
  if ("collapsed" in p) {
    if (!Array.isArray(p.collapsed) || p.collapsed.length > PREFS_GROUPS_MAX || p.collapsed.some((x) => typeof x !== "string")) return { error: "bad_value", setting: "collapsed" };
    out.collapsed = p.collapsed.map(cleanGroup).filter(Boolean);
  }
  if (!Object.keys(out).length) return { error: "no_patch" };
  return { patch: out };
}

/** Pure: apply a clean patch to clean prefs. A renamed chat moves to the end (newest kept when trimming). */
export function mergePrefs(prefs, patch) {
  const out = cleanPrefs(prefs);
  if ("otherDevices" in patch) out.otherDevices = patch.otherDevices;
  for (const k of Object.keys(patch.titles || {})) {
    delete out.titles[k];
    if (patch.titles[k]) out.titles[k] = patch.titles[k];
  }
  for (const k of Object.keys(patch.groups || {})) {
    delete out.groups[k];
    if (patch.groups[k]) out.groups[k] = patch.groups[k];
  }
  if (Array.isArray(patch.collapsed)) out.collapsed = patch.collapsed.slice();
  return cleanPrefs(out);
}

/** Pure: did merging lose a group the patch asked for (the PREFS_GROUPS_MAX limit)? */
export function droppedGroup(merged, patch) {
  const g = (patch && patch.groups) || {};
  return Object.keys(g).some((k) => g[k] && merged.groups[k] !== g[k]);
}

function fromB64(s) {
  const bin = atob(String(s || "").replace(/\s+/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Read prefs/<slug>.json -> {prefs, updatedAt, sha} ({sha:null} when there is none yet) or {error}. */
export async function readPrefs(env, slug) {
  const r = await fetch(contentsUrl(env, prefsPath(slug)) + "?ref=" + encodeURIComponent(env.LOG_BRANCH || "main"), { headers: ghHeaders(env) });
  if (r.status === 404) return readOldPrefs(env, slug);
  if (!r.ok) return { error: "github_read_" + r.status };
  const j = await r.json().catch(() => null);
  if (!j || !j.sha) return { error: "github_read_bad" };
  let data = {};
  try {
    data = JSON.parse(fromB64(j.content)) || {};
  } catch (e) {
    data = {}; // a broken file is replaced on the next save
  }
  return { prefs: cleanPrefs(data), updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null, sha: j.sha };
}

/**
 * Agent review, 2026-12-14: after a logs-repo switch (LOG_REPOS_OLD) the new repo has no prefs file yet and every
 * chat name / group / tick-box looked reset. Read the newest copy from the older repos instead (read-only, like
 * History); the next save writes it into the current repo (sha null = create). An older repo that can't be read
 * counts as "no file there" (same rule as owner records).
 */
async function readOldPrefs(env, slug) {
  let best = null;
  for (const repo of oldLogRepos(env)) {
    let r;
    try {
      r = await fetch(contentsUrl(env, prefsPath(slug), repo) + "?ref=" + encodeURIComponent(env.LOG_BRANCH || "main"), { headers: ghHeaders(env) });
    } catch (e) {
      continue;
    }
    if (!r.ok) continue;
    const j = await r.json().catch(() => null);
    let data = null;
    try {
      data = j && j.content ? JSON.parse(fromB64(j.content)) : null;
    } catch (e) {
      data = null;
    }
    if (!data || typeof data !== "object") continue;
    const at = typeof data.updatedAt === "string" ? data.updatedAt : "";
    if (!best || at > best.at) best = { data, at };
  }
  if (!best) return { prefs: cleanPrefs({}), updatedAt: null, sha: null };
  return { prefs: cleanPrefs(best.data), updatedAt: best.at || null, sha: null, from: "old" };
}

/** Read, merge, write with the sha; retried on a parallel change. -> {prefs, updatedAt} or {error}. */
export async function savePrefs(env, slug, patch, now = Date.now()) {
  for (let i = 0; i < TRIES; i++) {
    await retryPause(i, env);
    const cur = await readPrefs(env, slug);
    if (cur.error) return cur;
    const prefs = mergePrefs(cur.prefs, patch);
    // Bug hunt 2026-12-13: a 51st group was dropped by cleanPrefs and the answer still said saved: true (the chat
    // jumped back out of its new group with no word why). Refuse instead; nothing is written.
    if (droppedGroup(prefs, patch)) return { error: "too_many_groups", max: PREFS_GROUPS_MAX };
    const updatedAt = new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
    const file = JSON.stringify({ version: 1, person: slug, updatedAt, ...prefs }, null, 2) + "\n";
    const req = { message: "prefs(" + slug + ")", content: b64utf8(file), branch: env.LOG_BRANCH || "main" };
    if (cur.sha) req.sha = cur.sha;
    const p = await fetch(contentsUrl(env, prefsPath(slug)), { method: "PUT", headers: ghHeaders(env), body: JSON.stringify(req) });
    if (p.ok) return { prefs, updatedAt };
    if (p.status !== 409 && p.status !== 422) return { error: "github_write_" + p.status };
  }
  return { error: "github_conflict" };
}

/** POST /prefs (main.js routes it with the request's allowed origin or ""). */
export async function handlePrefs(request, env, origin, now = Date.now()) {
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
  if (!prefsOn(env)) return json({ off: true }, 200, origin);
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch (e) {
    body = {};
  }
  if (body.op === "get" || body.op === undefined) {
    const r = await readPrefs(env, person.slug);
    if (r.error) return json({ error: r.error }, 502, origin);
    return json({ prefs: r.prefs, updatedAt: r.updatedAt }, 200, origin);
  }
  if (body.op !== "set") return json({ error: "bad_op" }, 400, origin);
  const pi = patchInput(body);
  if (pi.error) return json(pi, 400, origin);
  const r = await savePrefs(env, person.slug, pi.patch, now);
  if (r.error === "too_many_groups") return json({ error: r.error, max: r.max }, 400, origin);
  if (r.error) return json({ error: r.error }, r.error === "github_conflict" ? 409 : 502, origin);
  return json({ saved: true, prefs: r.prefs, updatedAt: r.updatedAt }, 200, origin);
}
