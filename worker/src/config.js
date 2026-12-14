/**
 * TODO #51: per-person settings from a private config branch (owner decision 2026-11-27 23:50 IST, docs/CONFIG.md).
 *
 * Where: <CONFIG_REPO or LOG_REPO> at branch CONFIG_BRANCH (wrangler.toml: agent-webchat-config @ main), file
 * CONFIG_PATH (default config/people.json). Read with CONFIG_TOKEN, else AGENT_SYSTEM_PAT (the agent system's PAT,
 * owner decision 2026-11-28 00:12 IST), else LOG_REPO_TOKEN. This file only reads; the one writer is the admin People
 * page (src/peopleadmin.js, TODO-6 #191), which saves config/people.json with PEOPLE_WRITE_TOKEN, else the ops App,
 * else this config token.
 * Cached per isolate for CONFIG_TTL_SEC (default 60), so an edit takes effect within about a minute, no redeploy.
 *
 * {
 *   "header": { "text": "...", "every": 0 },          optional default session header for everyone
 *   "people": {
 *     "<person slug>": {                                slug = the person's logs folder name, e.g. "deepesh"
 *       "agents": ["spark", "conductor"] | ["*"],       agents this person may open (admin codes: always all)
 *       "defaultAgent": "spark",
 *       "role": "owner" | "admin" | "user" | "readOnly",   advisory (#7); owner/admin only count for admin codes
 *       "files": ["owner/repo/folder/"],                📄 Insert file folders (#37a); replaces OWNER_FILES / "files"
 *       "header": { "text": "...", "every": 10 },       session header (#51): first message, then every N (0 = first only);
 *                                                       null = no header for this person even if a default exists
 *       "codeHash": "<64 hex>", "name": "Ravi"          #53: access code as HMAC-SHA-256(OWNER_PEPPER, code); never admin
 *     }
 *   },
 *   "agents": {                                         #53: non-secret agent settings, merged over the AGENTS secret
 *     "spark": { "name": "SPARK", "initials": "SP", "num": 2, "routes": ["coach"], "secretName": "DL_SPARK" }
 *   },                                                  secretName = a Worker secret, or a key of the AGENT_SECRETS secret
 *   "idleExpireHours": 24,                              TODO-6 #195: end chats idle longer than this (0 = never); also
 *                                                       per agent (agents.<id>) and per person (people.<slug>), src/idle.js
 *   "repos": { "logs": "owner/repo", "artifacts": "owner/repo" }   #52: where NEW logs / uploads are written
 *            "artifacts": ["owner/a-1", "owner/a-2"], "artifactsMaxMB": 4500, "artifactsWarnMB": 4000   #70: a pool
 *            + "oldLogs": ["owner/old-logs"]                  #52 part 2: older logs repos, only read (History etc.)
 *            "logs": ["owner/logs", "owner/logs-2"]   TODO-6 #149 step 2: a POOL (2-5); new logs go to the first repo
 *                                                       under LOG_REPO_FULL_MB, the full ones are read like oldLogs
 * }
 * A key set here wins over the same key in ACCESS_CODES; a key left out falls back to ACCESS_CODES.
 * NOT here (they stay Worker secrets): plain access codes, the admin flag, Direct Line secrets, tokens, OWNER_PEPPER.
 * A "secret" key under "agents" is ignored on purpose.
 *
 * Off: CONFIG_BRANCH unset or "off" -> everything comes from the secrets, exactly as before.
 * Missing file or branch (404) = empty config (the secrets apply).
 * GitHub unreachable / bad JSON: the last good copy is used; with none, loadConfig() answers {error} and main.js
 * refuses non-admin codes (503 config_unavailable) instead of falling back to wider secret rules (fail closed).
 */

import { normHours } from "./idle.js";

export const HEADER_MAX = 4000;
const RETRY_MS = 15000;
const SLUG_RE = /^[a-z0-9-]{1,24}$/;

let cache = { key: "", at: 0, data: null, errAt: 0, err: "" };
export function _resetConfigCache() {
  cache = { key: "", at: 0, data: null, errAt: 0, err: "" };
}

export function configToken(env) {
  return env.CONFIG_TOKEN || env.AGENT_SYSTEM_PAT || env.LOG_REPO_TOKEN || "";
}

export function configOn(env) {
  const b = String(env.CONFIG_BRANCH || "").trim();
  return !!(b && b !== "off" && (env.CONFIG_REPO || env.LOG_REPO) && configToken(env));
}

/** Pure: {text, every} or null. A plain string counts as {text}. */
export function normHeader(h) {
  if (typeof h === "string") h = { text: h };
  if (!h || typeof h !== "object" || Array.isArray(h)) return null;
  const text = String(h.text || "").trim().slice(0, HEADER_MAX);
  if (!text) return null;
  const n = Number(h.every);
  return { text, every: Number.isInteger(n) && n > 0 ? Math.min(n, 1000) : 0 };
}

const AGENT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
/** TODO #56c: an agent's colour, #rrggbb only (it ends up in CSS). */
export const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
/** Name of a Worker secret (TODO #53): the config may NAME a secret, never contain one. */
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** owner/repo */
export const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * TODO #53: non-secret agent settings. {"spark": {"name","description","initials","num","routes","secretName","starters","plans"}}.
 * A "secret" key is ignored on purpose: Direct Line secrets stay Worker secrets; "secretName" says which one.
 */
/** Extra per-agent colours (admin page 🎨): userColor = your bubbles, bubbleColor = the agent's bubbles, textColor = its text. */
export const AGENT_COLOR_KEYS = ["userColor", "bubbleColor", "textColor"];
function normAgents(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!AGENT_RE.test(id) || !isObj(v)) continue;
    const a = {};
    for (const k of ["name", "description", "initials"]) if (typeof v[k] === "string") a[k] = v[k];
    if (v.num !== undefined) a.num = v.num;
    if (Array.isArray(v.routes)) a.routes = v.routes.map(String).slice(0, 5);
    // TODO #45 / #46: starter prompt chips on an empty chat (up to 6), plan board in this agent's chats
    if (Array.isArray(v.starters)) a.starters = v.starters.filter((x) => typeof x === "string" && x.trim() && x.length <= 300).map((x) => x.trim()).slice(0, 6);
    if (typeof v.plans === "boolean") a.plans = v.plans;
    if (typeof v.identityHeader === "boolean") a.identityHeader = v.identityHeader; // TODO #62 (per agent, default off)
    if (typeof v.color === "string" && COLOR_RE.test(v.color.trim())) a.color = v.color.trim().toLowerCase(); // TODO #56c
    // 2026-12-13 (owner: "individual colours for agents"): your bubble, the agent's bubble, the agent's text
    for (const k of AGENT_COLOR_KEYS) if (typeof v[k] === "string" && COLOR_RE.test(v[k].trim())) a[k] = v[k].trim().toLowerCase();
    if (typeof v.secretName === "string" && SECRET_NAME_RE.test(v.secretName)) a.secretName = v.secretName;
    const ih = normHours(v.idleExpireHours); // TODO-6 #195: idle limit for chats with this agent (hours, 0 = never)
    if (ih !== undefined) a.idleExpireHours = ih;
    out[id] = a;
  }
  return out;
}

/** TODO #52: where new logs / uploads are written. {"logs": "owner/repo", "artifacts": "owner/repo"} */
function normRepos(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const k of ["logs", "artifacts"]) if (typeof raw[k] === "string" && REPO_RE.test(raw[k].trim())) out[k] = raw[k].trim();
  // TODO #70: "artifacts" as a list = a POOL (at most 5, in order); uploads go to the first repo with room
  if (Array.isArray(raw.artifacts)) {
    const pool = [];
    for (const r of raw.artifacts) {
      const t = typeof r === "string" ? r.trim() : "";
      if (t && REPO_RE.test(t) && pool.indexOf(t) < 0 && pool.length < 5) pool.push(t);
    }
    if (pool.length) {
      out.artifacts = pool[0];
      out.artifactsPool = pool;
    }
  }
  // TODO-6 #87: largest file an agent sends that the Worker saves (MB, 0 = off, at most 25)
  if (raw.agentFilesMaxMB !== undefined) {
    const n = Number(raw.agentFilesMaxMB);
    if (Number.isFinite(n) && n >= 0 && n <= 25) out.agentFilesMaxMB = n;
  }
  for (const k of ["artifactsMaxMB", "artifactsWarnMB"]) {
    const n = Number(raw[k]);
    if (Number.isInteger(n) && n >= 50 && n <= 100000) out[k] = n;
  }
  // TODO #52 part 2: older logs repos, only READ (History, transcripts, #49 owner records); at most 5
  if (Array.isArray(raw.oldLogs)) {
    const old = [];
    for (const r of raw.oldLogs) {
      const t = typeof r === "string" ? r.trim() : "";
      if (t && REPO_RE.test(t) && old.indexOf(t) < 0 && old.length < 5) old.push(t);
    }
    if (old.length) out.oldLogs = old;
  }
  // TODO-6 #149 step 2: "logs" as a list = a POOL (at most 5, in order). One entry = one repo (no size reads).
  if (Array.isArray(raw.logs)) {
    const pool = [];
    for (const r of raw.logs) {
      const t = typeof r === "string" ? r.trim() : "";
      if (t && REPO_RE.test(t) && pool.indexOf(t) < 0 && pool.length < 5) pool.push(t);
    }
    if (pool.length) out.logs = pool[0];
    if (pool.length > 1) out.logsPool = pool;
  }
  return out;
}

/** Pure: the validated config from parsed JSON. Unknown keys and bad entries are dropped. */
export function normalizeConfig(raw) {
  const out = { header: normHeader(raw && raw.header), people: {} };
  const ppl = raw && raw.people && typeof raw.people === "object" && !Array.isArray(raw.people) ? raw.people : {};
  for (const [k, v] of Object.entries(ppl)) {
    const slug = String(k).toLowerCase();
    if (!SLUG_RE.test(slug) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const e = {};
    if (Array.isArray(v.agents)) e.agents = v.agents.map(String).slice(0, 50);
    if (typeof v.defaultAgent === "string") e.defaultAgent = v.defaultAgent;
    if (typeof v.role === "string") e.role = v.role;
    if (Array.isArray(v.files)) e.files = v.files.map(String).slice(0, 50);
    if ("header" in v) e.header = normHeader(v.header);
    // TODO #53: the person's access code as HMAC-SHA-256(OWNER_PEPPER, code), lower-case hex - never the code itself
    if (typeof v.codeHash === "string" && HASH_RE.test(v.codeHash.trim().toLowerCase())) e.codeHash = v.codeHash.trim().toLowerCase();
    if (typeof v.name === "string" && v.name.trim()) e.name = v.name.trim().slice(0, 60);
    // TODO #7: per-person upload rules - "uploads": false = originals are never saved to GitHub for this person;
    // "uploadMaxMB": N = files over N MB are not saved (1-100000). Admin codes ignore both.
    if (typeof v.uploads === "boolean") e.uploads = v.uploads;
    if (Number.isInteger(v.uploadMaxMB) && v.uploadMaxMB >= 1 && v.uploadMaxMB <= 100000) e.uploadMaxMB = v.uploadMaxMB;
    // TODO #7: "expires": "YYYY-MM-DD" = the code stops working after that day (IST); "ratePerMin": N = this person's
    // own request limit per minute (1-1000), on top of the per-IP limits. Admin codes ignore both.
    if (typeof v.expires === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.expires.trim()) && Number.isFinite(Date.parse(v.expires.trim() + "T00:00:00Z"))) e.expires = v.expires.trim();
    if (Number.isInteger(v.ratePerMin) && v.ratePerMin >= 1 && v.ratePerMin <= 1000) e.ratePerMin = v.ratePerMin;
    const ih = normHours(v.idleExpireHours); // TODO-6 #195: this person's idle limit (hours, 0 = never) - wins over all
    if (ih !== undefined) e.idleExpireHours = ih;
    if (typeof v.autoReconnect === "boolean") e.autoReconnect = v.autoReconnect; // W15: this person's switch (wins)
    if (v.adminPage === true) e.adminPage = true; // TODO-6 #198: may open the admin page (only with ADMIN_PAGE_WHO = admins)
    out.people[slug] = e;
  }
  const agents = normAgents(raw && raw.agents);
  if (Object.keys(agents).length) out.agents = agents;
  const gh = normHours(raw && raw.idleExpireHours); // TODO-6 #195: global idle limit
  if (gh !== undefined) out.idleExpireHours = gh;
  const repos = normRepos(raw && raw.repos);
  if (Object.keys(repos).length) out.repos = repos;
  // W5 (owner 2026-12-14: "a cap that can be changed in settings"): upload cap in MB for people without their own
  // uploadMaxMB; 0 = no cap. Set on the admin page (Settings tab); absent = the Worker var PERSON_UPLOAD_DEFAULT_MB.
  const ud = raw && raw.uploadDefaultMB;
  if (Number.isInteger(ud) && ud >= 0 && ud <= 100000) out.uploadDefaultMB = ud;
  // W6 (owner 2026-12-14: "number to be configurable"): wrong-code guard per minute (0 = guard off) and the IPv6
  // grouping (prefix length; 128 = per address). Absent = Worker vars WRONG_CODE_PER_MIN / IPV6_PREFIX.
  const wc = raw && raw.wrongCodePerMin;
  if (Number.isInteger(wc) && wc >= 0 && wc <= 1000) out.wrongCodePerMin = wc;
  const v6 = raw && raw.ipv6Prefix;
  if (Number.isInteger(v6) && v6 >= 16 && v6 <= 128) out.ipv6Prefix = v6;
  // W15 (owner yes 2026-12-14): auto-reconnect of a dropped chat; global switch (admin page), per person above.
  if (raw && typeof raw.autoReconnect === "boolean") out.autoReconnect = raw.autoReconnect;
  // 2026-12-14: add-on download sites (Mermaid / KaTeX) in the order the admin page set; absent = Worker var ADDON_CDNS
  const ac = cleanAddonCdns(raw && raw.addonCdns);
  if (ac) out.addonCdns = ac;
  return out;
}

/** 2026-12-14: the download sites web/gfm.js may use for Mermaid / KaTeX (same files, same SRI hash on both). */
export const ADDON_CDN_KEYS = ["jsdelivr", "unpkg"];
export function cleanAddonCdns(v) {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : null;
  if (!list) return null;
  const out = [];
  for (const x of list) {
    const k = String(x || "").trim().toLowerCase();
    if (ADDON_CDN_KEYS.includes(k) && !out.includes(k)) out.push(k);
  }
  return out.length ? out : null;
}
export function envAddonCdns(env) {
  return cleanAddonCdns(env && env.ADDON_CDNS) || ADDON_CDN_KEYS.slice();
}
/** people.json addonCdns (admin page) > Worker var ADDON_CDNS > jsDelivr then unpkg. Never empty. */
export function addonCdnsFor(env, cfgData) {
  return cleanAddonCdns(cfgData && cfgData.addonCdns) || envAddonCdns(env);
}

/**
 * W15: may the page reconnect a dropped chat on its own (through /resume, which re-checks code, end date, idle limit
 * and ownership every time)? people.json autoReconnect:false = OFF for everyone (kill switch, wins over all); else person
 * autoReconnect > people.json autoReconnect > Worker var AUTO_RECONNECT ("off") > on.
 * Delays (seconds between tries) from RECONNECT_DELAYS_SEC, default "2,5,15" (1-6 tries, 1-300 s each).
 */
export const DEFAULT_RECONNECT_DELAYS = [2, 5, 15];
export function reconnectDelays(env) {
  const v = String((env && env.RECONNECT_DELAYS_SEC) ?? "").trim();
  if (!v) return DEFAULT_RECONNECT_DELAYS.slice();
  const d = v.split(",").map((x) => Number(x.trim()));
  return d.length >= 1 && d.length <= 6 && d.every((n) => Number.isInteger(n) && n >= 1 && n <= 300) ? d : DEFAULT_RECONNECT_DELAYS.slice();
}
export function envAutoReconnect(env) {
  return !/^(off|0|false|no)$/i.test(String((env && env.AUTO_RECONNECT) ?? "").trim());
}
export function reconnectFor(env, cfgData, slug) {
  const pe = cfgData && cfgData.people && slug ? cfgData.people[String(slug).toLowerCase()] : null;
  let on = envAutoReconnect(env);
  if (cfgData && typeof cfgData.autoReconnect === "boolean") on = cfgData.autoReconnect;
  if (pe && typeof pe.autoReconnect === "boolean") on = pe.autoReconnect;
  if (cfgData && cfgData.autoReconnect === false) on = false; // review: "Off for everyone" must not be overridable
  return { on, delays: reconnectDelays(env) };
}

/** W6: the people.json data last loaded (or null) - read without a GitHub call (rate-limit paths must stay cheap). */
export function cachedConfigData() {
  return cache.data || null;
}

/**
 * W5: the upload cap (MB) for people without their own uploadMaxMB, or null = no cap.
 *   1. config/people.json uploadDefaultMB (admin page; 0 = no cap)  2. Worker var PERSON_UPLOAD_DEFAULT_MB ("off" = none)
 *   3. 100. Admin codes are never capped (see uploadRules); parts stay under 100 MB, never Git LFS.
 */
export const DEFAULT_PERSON_UPLOAD_MB = 100;
export function envUploadDefaultMB(env) {
  const v = String((env && env.PERSON_UPLOAD_DEFAULT_MB) ?? "").trim().toLowerCase();
  if (v === "off" || v === "0" || v === "none") return null;
  const n = parseInt(v, 10);
  return n >= 1 && n <= 100000 ? n : DEFAULT_PERSON_UPLOAD_MB;
}
export function uploadDefaultMB(env, cfgData) {
  const g = cfgData ? cfgData.uploadDefaultMB : undefined;
  if (Number.isInteger(g)) return g === 0 ? null : g;
  return envUploadDefaultMB(env);
}

/** -> {off:true} | {data} | {data, stale:true} | {error}. */
export async function loadConfig(env, now = Date.now()) {
  if (!configOn(env)) return { off: true };
  const repo = env.CONFIG_REPO || env.LOG_REPO;
  const branch = String(env.CONFIG_BRANCH).trim();
  const path = env.CONFIG_PATH || "config/people.json";
  const key = repo + "@" + branch + ":" + path;
  if (cache.key !== key) {
    _resetConfigCache();
    cache.key = key;
  }
  const ttl = Math.max(5, parseInt(env.CONFIG_TTL_SEC || "60", 10) || 60) * 1000;
  if (cache.data && now - cache.at < ttl) return { data: cache.data };
  const fail = (err) => {
    cache.errAt = now;
    cache.err = err;
    return cache.data ? { data: cache.data, stale: true } : { error: err };
  };
  if (cache.errAt && now - cache.errAt < RETRY_MS) return cache.data ? { data: cache.data, stale: true } : { error: cache.err };
  const url = "https://api.github.com/repos/" + repo + "/contents/" + path.split("/").map(encodeURIComponent).join("/") +
    "?ref=" + encodeURIComponent(branch);
  let r;
  try {
    r = await fetch(url, {
      headers: {
        Authorization: "Bearer " + configToken(env),
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "agent-webchat-config",
      },
    });
  } catch (e) {
    return fail("config_unreachable");
  }
  let data;
  // agent review W7 (2026-12-13): a 404 AFTER a good read is a failure (keep the last good config, stale), not
  // "no rules" - else a moved/deleted file or a wrong branch silently drops every per-person restriction.
  if (r.status === 404 && cache.data) return fail("config_missing");
  if (r.status === 404) data = normalizeConfig({});
  else if (!r.ok) return fail("config_read_" + r.status);
  else {
    try {
      data = normalizeConfig(JSON.parse(await r.text()));
    } catch (e) {
      return fail("config_bad_json");
    }
  }
  cache.data = data;
  cache.at = now;
  cache.errAt = 0;
  cache.err = "";
  return { data };
}

/** The person's entry ({agents?, defaultAgent?, role?, files?, header?}) or null. */
export function configEntry(cfg, person) {
  if (!cfg || !cfg.data || !person) return null;
  return cfg.data.people[String(person.slug || "").toLowerCase()] || null;
}

/** Session header for this person: their own (null = none), else the default, else null. */
export function personHeader(cfg, person) {
  const e = configEntry(cfg, person);
  if (e && "header" in e) return e.header;
  return (cfg && cfg.data && cfg.data.header) || null;
}
