/**
 * TODO-6 #198: web chat admin page (owner 2026-12-12 23:26 / 23:32 IST; contents decided by the bridge 2026-12-13).
 * Lives in agent-webchat only (not github-mcp: separation rule).
 *
 * ON only while the deploy var ADMIN_UNTIL (epoch ms, or an ISO time) is in the future. Workflow .github/workflows/admin-page.yml
 * deploys the Worker with ADMIN_UNTIL = now + minutes (default 15) to turn it on, and without it to turn it off; a
 * scheduled run of the same workflow tidies up an expired one. Any normal Worker deploy also turns it off.
 * Login = the chat access code. Allowed: the owner code (ACCESS_CODE) always; when ADMIN_PAGE_WHO = "admins" also
 * people with "adminPage": true in config/people.json (a per-person admin flag for this page only - normal people's
 * codes are never admin codes). ADMIN_PAGE_WHO = "off" refuses everyone.
 *
 * POST /admin {op}:
 *   {op:"status"}                                        -> {until, who, you, canWrite}
 *   {op:"get"}                                           -> {idle:{global, envDefault, agents:[...], people:[...]}, admins:[...]}
 *   {op:"setIdle", scope:"global"|"agent"|"person", id?, hours: number|null}   null = remove (falls back)
 *   {op:"setAdminPage", slug, on: true|false}            (owner code only)
 *   {op:"setAgent", id, look:{name?, initials?, color?, description?}}   TODO-6 #200: how an agent looks (config
 *        agents.<id>); "" or null removes a key (falls back to the AGENTS secret / the id). Other keys are kept.
 *   TODO-6 #201 (owner 2026-12-13 06:26 IST: "files" etc. configurable from the admin page, people.json editable with a GUI),
 *   all owner code only (folders decide what the Worker's read token may serve):
 *   {op:"setFiles", slug, files: ["owner/repo/folder/", ...] | null}   📄 Insert-file folders; null = remove the key
 *        (falls back to OWNER_FILES / ACCESS_CODES). Works for secret people too (an entry with only this key).
 *   {op:"setHeader", scope:"global"|"person", id?, header: {text, every} | null | "default"}   session header;
 *        person: null = no header even if a default exists, "default" = remove the key; global: null/"default" = remove.
 *   {op:"setRepos", artifacts: ["owner/repo", ...], artifactsMaxMB?, artifactsWarnMB?}   upload pool (#70); other repos keys kept.
 *   {op:"getRaw"} -> {text, sha}   the whole file, every codeHash shown as "(hidden)";
 *   {op:"setRaw", text, sha}       save it back: refused when the file changed since getRaw (changed_reload), when it is
 *        not a JSON object, or when a "(hidden)" codeHash has no saved hash under the same person (can't move hashes).
 *   2026-12-13 (owner: individual agent colours; repos 1-3 clicks away; more admin features), owner code only except setAgent:
 *   setAgent look also takes userColor / bubbleColor / textColor (#rrggbb): your bubbles, the agent's bubbles, its text.
 *   {op:"repoChoices"} -> {repos:[{repo, private, logs, artifacts}]}   repos the Worker's tokens can write (5 min cache)
 *   {op:"switchLogs", repo}   new logs go there (checked writable first); the old one(s) move to oldLogs (still read)
 *   {op:"setOldLogs", oldLogs:[...]}   the read-only older logs repos (max 5)
 *   {op:"history"} -> {items:[{sha, at, message, by}]}   last 15 changes of people.json
 *   {op:"restore", sha}   write that version back as a new commit (undo; GitHub keeps every version)
 * Writes change config/people.json like the People page (src/peopleadmin.js: PEOPLE_WRITE_TOKEN, else the ops App,
 * else the config token), one commit each, re-applied on a parallel change.
 */
import { identify, rateLimited, json, people as secretPeople, clientKey, badCode, guessBlocked, GUESS_BLOCKED } from "./index.js";
import { configOn, normalizeConfig, _resetConfigCache, COLOR_RE, normHeader, REPO_RE, AGENT_COLOR_KEYS, envUploadDefaultMB, envAutoReconnect, reconnectDelays, cleanAddonCdns, envAddonCdns } from "./config.js";
import { normRoot } from "./repofile.js";
import { readPeopleFile, writePeopleFile, retryPause, peopleHistory } from "./peopleadmin.js";
import { ghHeaders, envWrongCodePerMin, envIpv6Prefix } from "./index.js";
import { normHours } from "./idle.js";

const SLUG_RE = /^[a-z0-9-]{1,24}$/;
const AGENT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
/** TODO-6 #200: the look keys the admin page may set on an agent, with their checks (same limits as agentRegistry). */
export const LOOK_KEYS = {
  name: (v) => (v.length <= 60 ? v : undefined),
  initials: (v) => (v.length <= 3 ? v : undefined),
  color: (v) => (COLOR_RE.test(v) ? v.toLowerCase() : undefined),
  description: (v) => (v.length <= 200 ? v : undefined),
  // 2026-12-13 (owner: "individual colours for agents"): your bubbles, the agent's bubbles, the agent's text
  userColor: (v) => (COLOR_RE.test(v) ? v.toLowerCase() : undefined),
  bubbleColor: (v) => (COLOR_RE.test(v) ? v.toLowerCase() : undefined),
  textColor: (v) => (COLOR_RE.test(v) ? v.toLowerCase() : undefined),
};

/** Pure: a list of owner/repo names, cleaned (trim, valid, no repeats, at most max). -> {list} | {error, key} */
export function repoList(v, max) {
  if (!Array.isArray(v)) return { error: "bad_repos" };
  const out = [];
  for (const x of v) {
    const t = typeof x === "string" ? x.trim() : "";
    if (!t) continue;
    if (!REPO_RE.test(t)) return { error: "bad_repo", key: t.slice(0, 120) };
    if (out.indexOf(t) < 0) out.push(t);
  }
  return out.length > max ? { error: "too_many_repos" } : { list: out };
}

/** Pure: {on, until} from ADMIN_UNTIL. */
export function adminWindow(env, now = Date.now()) {
  const raw = String((env && env.ADMIN_UNTIL) || "").trim();
  const t = /^\d{10,16}$/.test(raw) ? Number(raw) : Date.parse(raw); // epoch ms (admin-page.yml) or an ISO time
  return { on: Number.isFinite(t) && t > now, until: Number.isFinite(t) ? new Date(t).toISOString() : null };
}

export function adminWho(env) {
  const m = String((env && env.ADMIN_PAGE_WHO) || "owner").trim().toLowerCase();
  return m === "admins" || m === "off" ? m : "owner";
}

/** Pure: may this code use the page? -> "owner" | "admin" | "" */
export function adminRole(env, code, entry) {
  const who = adminWho(env);
  if (who === "off") return "";
  if (env.ACCESS_CODE && code === env.ACCESS_CODE) return "owner";
  if (who === "admins" && entry && entry.adminPage === true) return "admin";
  return "";
}


/** TODO-6 #201: the placeholder the raw editor shows instead of a codeHash. */
export const HIDDEN = "(hidden)";
export const FILES_MAX = 50;
/** Pure: a folder list from the page -> {files} | {error, key}. Same rule as repofile.js normRoot ("owner/repo/" or deeper). */
export function cleanFiles(list) {
  if (!Array.isArray(list)) return { error: "bad_files" };
  const out = [];
  for (const x of list) {
    const t = typeof x === "string" ? x.trim() : "";
    if (!t) continue;
    const r = normRoot(t);
    if (!r) return { error: "bad_folder", key: t.slice(0, 120) };
    if (out.indexOf(r) < 0) out.push(r);
  }
  if (out.length > FILES_MAX) return { error: "too_many_folders" };
  return { files: out };
}
/** Pure: raw people.json -> the same with every codeHash replaced by HIDDEN (for the raw editor). */
export function maskRaw(raw) {
  const r = JSON.parse(JSON.stringify(isObj(raw) ? raw : {}));
  if (isObj(r.people)) for (const e of Object.values(r.people)) if (isObj(e) && "codeHash" in e) e.codeHash = HIDDEN;
  return r;
}
/** Pure: the edited text + the current raw file -> {raw} | {error, key}. HIDDEN codeHashes get the saved hash back. */
export function unmaskRaw(text, cur) {
  let v;
  try { v = JSON.parse(String(text || "")); } catch (e) { return { error: "bad_json", key: String(e.message || "").slice(0, 120) }; }
  if (!isObj(v)) return { error: "bad_json", key: "the file must be one { ... } object" };
  if ("people" in v && !isObj(v.people)) return { error: "bad_json", key: "people must be an object" };
  if ("agents" in v && !isObj(v.agents)) return { error: "bad_json", key: "agents must be an object" };
  const old = isObj(cur) && isObj(cur.people) ? cur.people : {};
  if (isObj(v.people)) for (const [slug, e] of Object.entries(v.people)) {
    if (!isObj(e) || e.codeHash !== HIDDEN) continue;
    const was = isObj(old[slug]) ? old[slug].codeHash : undefined;
    if (typeof was !== "string" || !was) return { error: "hidden_hash_moved", key: slug };
    e.codeHash = was;
  }
  return { raw: v };
}

/** Pure: apply one change to the raw people.json object (a copy is returned). -> {raw} | {error} */
export function applyAdminChange(raw0, ch) {
  const raw = JSON.parse(JSON.stringify(isObj(raw0) ? raw0 : {}));
  if (ch.op === "setIdle") {
    let h = null;
    if (ch.hours !== null && ch.hours !== undefined && ch.hours !== "") {
      h = normHours(ch.hours);
      if (h === undefined) return { error: "bad_hours" };
    }
    let target;
    if (ch.scope === "global") target = raw;
    else if (ch.scope === "agent") {
      if (!AGENT_RE.test(String(ch.id || ""))) return { error: "bad_id" };
      if (!isObj(raw.agents)) raw.agents = {};
      if (!isObj(raw.agents[ch.id])) {
        if (h === null) return { raw };
        raw.agents[ch.id] = {};
      }
      target = raw.agents[ch.id];
    } else if (ch.scope === "person") {
      const slug = String(ch.id || "").toLowerCase();
      if (!SLUG_RE.test(slug)) return { error: "bad_id" };
      if (!isObj(raw.people)) raw.people = {};
      if (!isObj(raw.people[slug])) {
        if (h === null) return { raw };
        raw.people[slug] = {}; // e.g. the owner (a secret person): an entry with only this setting
      }
      target = raw.people[slug];
    } else return { error: "bad_scope" };
    if (h === null) delete target.idleExpireHours;
    else target.idleExpireHours = h;
    return { raw };
  }
  if (ch.op === "setAgent") {
    if (!AGENT_RE.test(String(ch.id || ""))) return { error: "bad_id" };
    const look = isObj(ch.look) ? ch.look : null;
    if (!look) return { error: "bad_look" };
    const set = {}, drop = [];
    for (const [k, v] of Object.entries(look)) {
      if (!LOOK_KEYS[k]) return { error: "bad_look", key: k };
      const t = v === null || v === undefined ? "" : typeof v === "string" ? v.trim() : null;
      if (t === null) return { error: "bad_look", key: k };
      if (!t) { drop.push(k); continue; }
      const ok = LOOK_KEYS[k](t);
      if (ok === undefined) return { error: "bad_look", key: k };
      set[k] = ok;
    }
    if (!isObj(raw.agents)) raw.agents = {};
    if (!isObj(raw.agents[ch.id])) raw.agents[ch.id] = {}; // left empty below = removed again
    const a = raw.agents[ch.id];
    for (const k of drop) delete a[k];
    Object.assign(a, set);
    if (!Object.keys(a).length) delete raw.agents[ch.id];
    return { raw };
  }
  if (ch.op === "setUploadDefault") { // W5: upload cap for people without their own (null = back to the Worker default)
    if (ch.mb === null || ch.mb === undefined || ch.mb === "") { delete raw.uploadDefaultMB; return { raw }; }
    const n = typeof ch.mb === "number" ? ch.mb : /^\s*\d+\s*$/.test(String(ch.mb)) ? parseInt(ch.mb, 10) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 100000) return { error: "bad_mb" };
    raw.uploadDefaultMB = n;
    return { raw };
  }
  if (ch.op === "setAddonCdns") { // 2026-12-14: Mermaid / KaTeX download-site order; null = Worker default
    if (ch.order === null || ch.order === undefined || ch.order === "") { delete raw.addonCdns; return { raw }; }
    const order = cleanAddonCdns(ch.order);
    if (!order || !Array.isArray(ch.order) || order.length !== ch.order.length) return { error: "bad_order" };
    raw.addonCdns = order;
    return { raw };
  }
  if (ch.op === "setCodeGuard") { // W6: wrong-code guard (per minute, 0 = off) and IPv6 grouping; null = Worker default
    for (const [k, lo, hi] of [["wrongCodePerMin", 0, 1000], ["ipv6Prefix", 16, 128]]) {
      if (!(k in ch)) continue;
      const v = ch[k];
      if (v === null || v === "") { delete raw[k]; continue; }
      const n = typeof v === "number" ? v : /^\s*\d+\s*$/.test(String(v)) ? parseInt(v, 10) : NaN;
      if (!Number.isInteger(n) || n < lo || n > hi) return { error: "bad_" + k };
      raw[k] = n;
    }
    return { raw };
  }
  if (ch.op === "setReconnect") { // W15: auto-reconnect switch; scope global | person; on true | false | null (= default)
    const on = ch.on === null || ch.on === undefined || ch.on === "" ? null : ch.on;
    if (on !== null && typeof on !== "boolean") return { error: "bad_on" };
    if (ch.scope === "global") {
      if (on === null) delete raw.autoReconnect; else raw.autoReconnect = on;
      return { raw };
    }
    if (ch.scope !== "person") return { error: "bad_scope" };
    const slug = String(ch.id || "").toLowerCase();
    if (!SLUG_RE.test(slug)) return { error: "bad_id" };
    if (on === null) {
      if (isObj(raw.people) && isObj(raw.people[slug])) delete raw.people[slug].autoReconnect;
      return { raw };
    }
    if (!isObj(raw.people)) raw.people = {};
    if (!isObj(raw.people[slug])) raw.people[slug] = {};
    raw.people[slug].autoReconnect = on;
    return { raw };
  }
  if (ch.op === "setAdminPage") {
    const slug = String(ch.slug || "").toLowerCase();
    if (!SLUG_RE.test(slug) || !isObj(raw.people) || !isObj(raw.people[slug])) return { error: "not_found" };
    if (ch.on === true) raw.people[slug].adminPage = true;
    else delete raw.people[slug].adminPage;
    return { raw };
  }
  if (ch.op === "setFiles") {
    const slug = String(ch.slug || "").toLowerCase();
    if (!SLUG_RE.test(slug)) return { error: "bad_id" };
    if (!isObj(raw.people)) raw.people = {};
    if (ch.files === null) {
      if (isObj(raw.people[slug])) {
        delete raw.people[slug].files;
        if (!Object.keys(raw.people[slug]).length) delete raw.people[slug];
      }
      return { raw };
    }
    const c = cleanFiles(ch.files);
    if (c.error) return c;
    if (!isObj(raw.people[slug])) raw.people[slug] = {}; // e.g. the owner (a secret person): an entry with only this key
    raw.people[slug].files = c.files;
    return { raw };
  }
  if (ch.op === "setHeader") {
    const h = ch.header;
    let val; // undefined = remove the key
    if (h === "default" || h === undefined) val = undefined;
    else if (h === null) val = ch.scope === "person" ? null : undefined;
    else {
      if (!isObj(h)) return { error: "bad_header" };
      const n = Number(h.every === "" || h.every === undefined || h.every === null ? 0 : h.every);
      if (!Number.isInteger(n) || n < 0 || n > 1000) return { error: "bad_header", key: "every" };
      val = normHeader({ text: h.text, every: n });
      if (!val) return { error: "bad_header", key: "text" };
    }
    let target;
    if (ch.scope === "global") target = raw;
    else if (ch.scope === "person") {
      const slug = String(ch.id || "").toLowerCase();
      if (!SLUG_RE.test(slug)) return { error: "bad_id" };
      if (!isObj(raw.people)) raw.people = {};
      if (!isObj(raw.people[slug])) {
        if (val === undefined) return { raw };
        raw.people[slug] = {};
      }
      target = raw.people[slug];
    } else return { error: "bad_scope" };
    if (val === undefined) delete target.header;
    else target.header = val;
    if (ch.scope === "global" && val === undefined) raw.header = null; // keep the key visible in the file, null = none
    return { raw };
  }
  if (ch.op === "setRepos") {
    if (!Array.isArray(ch.artifacts)) return { error: "bad_repos" };
    const pool = [];
    for (const x of ch.artifacts) {
      const t = typeof x === "string" ? x.trim() : "";
      if (!t) continue;
      if (!REPO_RE.test(t)) return { error: "bad_repo", key: t.slice(0, 120) };
      if (pool.indexOf(t) < 0) pool.push(t);
    }
    if (pool.length > 5) return { error: "too_many_repos" };
    if (!isObj(raw.repos)) raw.repos = {};
    if (pool.length) raw.repos.artifacts = pool;
    else delete raw.repos.artifacts;
    for (const k of ["artifactsMaxMB", "artifactsWarnMB"]) {
      const v = ch[k];
      if (v === undefined) continue;
      if (v === null || v === "") { delete raw.repos[k]; continue; }
      const n = Number(v);
      if (!Number.isInteger(n) || n < 50 || n > 100000) return { error: "bad_mb", key: k };
      raw.repos[k] = n;
    }
    const mx = raw.repos.artifactsMaxMB, wn = raw.repos.artifactsWarnMB;
    if (Number.isInteger(mx) && Number.isInteger(wn) && wn > mx) return { error: "warn_over_max" };
    if (!Object.keys(raw.repos).length) delete raw.repos;
    return { raw };
  }
  // 2026-12-13 (owner: "changing of repos 1-3 clicks away"): new logs go to `repo`; the one(s) used until now are read
  // from then on (oldLogs, newest first, max 5), so History keeps every chat. A logs POOL keeps its other repos.
  // ch.envLogs = the Worker's LOG_REPO, used when the file names no logs repo yet.
  if (ch.op === "switchLogs") {
    const to = typeof ch.repo === "string" ? ch.repo.trim() : "";
    if (!REPO_RE.test(to)) return { error: "bad_repo", key: to.slice(0, 120) };
    if (!isObj(raw.repos)) raw.repos = {};
    const rr = raw.repos;
    const cur = Array.isArray(rr.logs) ? rr.logs.filter((x) => typeof x === "string" && REPO_RE.test(x.trim())).map((x) => x.trim())
      : typeof rr.logs === "string" && REPO_RE.test(rr.logs.trim()) ? [rr.logs.trim()]
      : typeof ch.envLogs === "string" && REPO_RE.test(ch.envLogs.trim()) ? [ch.envLogs.trim()] : [];
    if (cur[0] === to) return { error: "already_used" };
    if (Array.isArray(rr.logs) && cur.length > 1) {
      rr.logs = [to].concat(cur.filter((x) => x !== to)).slice(0, 5); // pool: new one first, the rest stay in the pool
    } else {
      rr.logs = to;
      const old = Array.isArray(rr.oldLogs) ? rr.oldLogs.filter((x) => typeof x === "string").map((x) => x.trim()) : [];
      const next = cur.concat(old).filter((x, i, a) => x && x !== to && a.indexOf(x) === i);
      if (next.length > 5) return { error: "too_many_old", key: next.slice(5).join(", ") };
      if (next.length) rr.oldLogs = next;
      else delete rr.oldLogs;
    }
    return { raw };
  }
  if (ch.op === "setOldLogs") {
    const l = repoList(ch.oldLogs, 5);
    if (l.error) return l;
    if (!isObj(raw.repos)) raw.repos = {};
    if (l.list.length) raw.repos.oldLogs = l.list;
    else delete raw.repos.oldLogs;
    if (!Object.keys(raw.repos).length) delete raw.repos;
    return { raw };
  }
  return { error: "bad_op" };
}

// ---------- 2026-12-13: repo choices for the 🗂️ Repos card ----------
const CHOICE_TTL_MS = 5 * 60 * 1000;
let choiceCache = null; // {at, key, v}
export function _resetRepoChoices() { choiceCache = null; }
async function reposOf(token, fetchImpl) {
  const app = String(token).indexOf("ghs_") === 0;
  const out = [];
  for (let page = 1; page <= 2; page++) {
    const url = app ? "https://api.github.com/installation/repositories?per_page=100&page=" + page
      : "https://api.github.com/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member&page=" + page;
    let r;
    try { r = await fetchImpl(url, { headers: ghHeaders({}, null, token) }); } catch (e) { return { error: "github_unreachable", list: out }; }
    if (!r.ok) return { error: "github_" + r.status, list: out };
    const j = await r.json().catch(() => null);
    const items = app ? (j && j.repositories) || [] : Array.isArray(j) ? j : [];
    for (const x of items) if (x && typeof x.full_name === "string") out.push({ repo: x.full_name, private: !!x.private, push: !x.permissions || x.permissions.push !== false });
    if (items.length < 100) break;
  }
  return { list: out };
}
/** -> {repos: [{repo, private, logs: bool, artifacts: bool}], error?}. Tokens never leave the Worker. */
export async function repoChoices(env, fetchImpl = fetch, now = Date.now()) {
  const lt = env.LOG_REPO_TOKEN || "", at = env.ARTIFACT_REPO_TOKEN || lt;
  const key = lt.slice(-6) + "|" + at.slice(-6);
  if (choiceCache && choiceCache.key === key && now - choiceCache.at < CHOICE_TTL_MS) return choiceCache.v;
  const by = new Map(), errs = [];
  const add = async (tok, role) => {
    if (!tok) return;
    const r = await reposOf(tok, fetchImpl);
    if (r.error) errs.push(role + ": " + r.error);
    for (const x of r.list) {
      const e = by.get(x.repo) || { repo: x.repo, private: x.private, logs: false, artifacts: false };
      if (x.push) e[role] = true;
      by.set(x.repo, e);
    }
  };
  await add(lt, "logs");
  if (at === lt) for (const e of by.values()) e.artifacts = e.logs;
  else await add(at, "artifacts");
  const v = { repos: [...by.values()].sort((a, b) => a.repo.localeCompare(b.repo)), ...(errs.length ? { error: errs.join("; ") } : {}) };
  choiceCache = { at: now, key, v };
  return v;
}
/** Can the logs token write `repo`? -> "" (yes) | an error code. */
export async function logsWritable(env, repo, fetchImpl = fetch) {
  let r;
  try { r = await fetchImpl("https://api.github.com/repos/" + repo, { headers: ghHeaders(env) }); } catch (e) { return "github_unreachable"; }
  if (r.status === 404 || r.status === 403) return "repo_not_reachable";
  if (!r.ok) return "github_" + r.status;
  const j = await r.json().catch(() => ({}));
  if (j && j.permissions && j.permissions.push === false) return "repo_not_writable";
  if (j && j.archived) return "repo_archived";
  return "";
}

/** The owner's slug (the secret person whose code is ACCESS_CODE), "" if none. */
export function ownerSlugOf(env) {
  return ((secretPeople(env).find((p) => p.code === env.ACCESS_CODE) || {}).slug || "").toLowerCase();
}

/** Pure: what the page shows. */
export function adminView(raw, env, registry) {
  const cfg = normalizeConfig(isObj(raw) ? raw : {});
  const r = isObj(raw) ? raw : {};
  const ownerSlug = (secretPeople(env).find((p) => p.code === env.ACCESS_CODE) || {}).slug || "";
  const agents = (registry || []).map((a) => {
    const own = isObj(r.agents) && isObj(r.agents[a.id]) ? r.agents[a.id] : {};
    const look = {}; // TODO-6 #200: what the config file itself sets (the rest comes from the AGENTS secret or the id)
    for (const k of Object.keys(LOOK_KEYS)) if (typeof own[k] === "string" && own[k]) look[k] = own[k];
    const extra = {};
    for (const k of AGENT_COLOR_KEYS) if (a[k]) extra[k] = a[k];
    return { id: a.id, name: a.name, initials: a.initials || "", color: a.color || "", description: a.description || "", ...extra, look,
      hours: cfg.agents && cfg.agents[a.id] ? cfg.agents[a.id].idleExpireHours : undefined };
  });
  const seen = new Set();
  const people = [];
  for (const [slug, e] of Object.entries(cfg.people)) {
    seen.add(slug);
    const rawE = isObj(r.people) && isObj(r.people[slug]) ? r.people[slug] : {};
    people.push({ slug, name: e.name || slug, hours: e.idleExpireHours, adminPage: rawE.adminPage === true, inFile: !!e.codeHash, owner: slug === ownerSlug,
      files: Array.isArray(e.files) ? e.files : null, header: "header" in e ? e.header : "default",
      // TODO-6 #202: for the Status tab's "Needs attention" card (code end day; null agents = not limited in the file)
      expires: e.expires || null, agents: Array.isArray(e.agents) ? e.agents.length : null,
      ...(typeof e.autoReconnect === "boolean" ? { reconnect: e.autoReconnect } : {}) }); // W15
  }
  for (const p of secretPeople(env)) {
    if (seen.has(p.slug)) continue;
    seen.add(p.slug);
    people.push({ slug: p.slug, name: p.name, hours: undefined, adminPage: false, inFile: false, owner: p.code === env.ACCESS_CODE, secret: true,
      files: null, header: "default" });
  }
  for (const p of people) if (p.owner) p.secret = true;
  const envDefault = normHours(env.IDLE_EXPIRE_HOURS);
  const rr = isObj(r.repos) ? r.repos : {};
  const shared = { header: cfg.header, artifacts: Array.isArray(rr.artifacts) ? rr.artifacts.filter((x) => typeof x === "string") : typeof rr.artifacts === "string" ? [rr.artifacts] : [],
    artifactsMaxMB: rr.artifactsMaxMB ?? null, artifactsWarnMB: rr.artifactsWarnMB ?? null,
    logs: Array.isArray(rr.logs) ? rr.logs : typeof rr.logs === "string" ? [rr.logs] : [], // TODO-6 #201
    oldLogs: Array.isArray(rr.oldLogs) ? rr.oldLogs.filter((x) => typeof x === "string") : [],
    envLogs: typeof env.LOG_REPO === "string" ? env.LOG_REPO : "", envArtifacts: typeof env.ARTIFACT_REPO === "string" ? env.ARTIFACT_REPO : "",
    uploadDefaultMB: Number.isInteger(r.uploadDefaultMB) ? r.uploadDefaultMB : null, envUploadDefaultMB: envUploadDefaultMB(env), // W5
    wrongCodePerMin: Number.isInteger(r.wrongCodePerMin) ? r.wrongCodePerMin : null, envWrongCodePerMin: envWrongCodePerMin(env), // W6
    ipv6Prefix: Number.isInteger(r.ipv6Prefix) ? r.ipv6Prefix : null, envIpv6Prefix: envIpv6Prefix(env),
    autoReconnect: typeof r.autoReconnect === "boolean" ? r.autoReconnect : null, envAutoReconnect: envAutoReconnect(env), reconnectDelays: reconnectDelays(env), // W15
    addonCdns: Array.isArray(r.addonCdns) ? r.addonCdns : null, envAddonCdns: envAddonCdns(env) }; // 2026-12-14
  return { idle: { global: cfg.idleExpireHours, envDefault: envDefault === undefined ? 24 : envDefault, agents, people }, who: adminWho(env), shared };
}

/** Read, apply, write (3 tries on a parallel change). */
async function changeConfig(env, ch, message) {
  for (let i = 0; i < 3; i++) {
    await retryPause(i, env);
    const cur = await readPeopleFile(env);
    if (cur.error) return cur;
    const a = applyAdminChange(cur.raw, ch);
    if (a.error) return { error: a.error, ...(a.key ? { key: a.key } : {}), status: a.error === "not_found" ? 404 : 400 };
    const w = await writePeopleFile(env, a.raw, cur.sha, message);
    if (w.conflict) continue;
    if (w.error) return w;
    _resetConfigCache();
    return { ok: true, commit: w.commit, via: w.via };
  }
  return { error: "busy_try_again", status: 409 };
}

/** POST /admin (main.js routes it with the allowed origin or ""). cfgEntry(person) -> the person's people.json entry. */
export async function handleAdmin(request, env, origin, registry, cfgEntryOf, now = Date.now()) {
  if (!origin) return json({ error: "origin_not_allowed" }, 403, null);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  const ip = clientKey(request, env);
  if (rateLimited("api:" + ip, parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10))) return json({ error: "rate_limited" }, 429, origin);
  const win = adminWindow(env, now);
  if (!win.on) return json({ error: "admin_page_off", until: win.until }, 403, origin);
  const code = request.headers.get("X-Access-Code") || "";
  if (guessBlocked(env, ip)) return json(GUESS_BLOCKED, 429, origin); // W6
  const person = await identify(env, code);
  if (!person) {
    badCode(env, ip); // W6
    return json({ error: "bad_access_code" }, 401, origin);
  }
  const entry = cfgEntryOf ? await cfgEntryOf(person) : null;
  const role = adminRole(env, code, entry);
  if (!role) return json({ error: adminWho(env) === "off" ? "admin_page_off" : "not_admin" }, 403, origin);
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch (e) {
    body = {};
  }
  const by = person.slug;
  if (body.op === "status") return json({ until: win.until, who: adminWho(env), you: { name: person.name, role }, canWrite: configOn(env) }, 200, origin);
  if (!configOn(env)) return json({ error: "config_off" }, 409, origin);
  if (body.op === "get") {
    const cur = await readPeopleFile(env);
    if (cur.error) return json({ error: cur.error }, cur.status, origin);
    return json({ ...adminView(cur.raw, env, registry), until: win.until, you: { name: person.name, role } }, 200, origin);
  }
  if (body.op === "setIdle") {
    // a delegated admin (adminPage: true) must not change the owner's own entry (e.g. make the owner's chats expire)
    if (role !== "owner" && body.scope === "person" && String(body.id || "").toLowerCase() === ownerSlugOf(env))
      return json({ error: "owner_only" }, 403, origin);
    const label = body.scope === "global" ? "global" : body.scope + " " + String(body.id || "");
    const r = await changeConfig(env, { op: "setIdle", scope: body.scope, id: body.id, hours: body.hours },
      "admin: idle expiry " + label + " = " + (body.hours === null || body.hours === undefined || body.hours === "" ? "default" : body.hours + " h") + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setAgent") {
    if (!(registry || []).some((a) => a.id === body.id)) return json({ error: "unknown_agent", agent: String(body.id || "").slice(0, 40) }, 400, origin);
    const keys = isObj(body.look) ? Object.keys(body.look).join(", ") : "";
    const r = await changeConfig(env, { op: "setAgent", id: body.id, look: body.look },
      "admin: agent " + body.id + " look (" + keys + ") (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setAdminPage") {
    if (role !== "owner") return json({ error: "owner_only" }, 403, origin);
    const r = await changeConfig(env, { op: "setAdminPage", slug: body.slug, on: body.on === true },
      "admin: admin page " + (body.on === true ? "allowed for " : "removed from ") + String(body.slug || "") + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (["repoChoices", "switchLogs", "setOldLogs", "history", "restore"].indexOf(body.op) >= 0) {
    if (role !== "owner") return json({ error: "owner_only" }, 403, origin); // 2026-12-13: repos + history, owner only
    if (body.op === "repoChoices") return json(await repoChoices(env), 200, origin);
    if (body.op === "history") {
      const h = await peopleHistory(env);
      return json(h, h.error ? h.status || 502 : 200, origin);
    }
    if (body.op === "restore") {
      const sha = String(body.sha || "");
      if (!/^[0-9a-f]{40}$/.test(sha)) return json({ error: "bad_sha" }, 400, origin);
      const old = await readPeopleFile(env, sha);
      if (old.error) return json({ error: old.error }, old.status || 502, origin);
      if (!old.sha) return json({ error: "not_found" }, 404, origin);
      const cur = await readPeopleFile(env);
      if (cur.error) return json({ error: cur.error }, cur.status, origin);
      // Agent review low list: restoring an old people.json silently brought back codes that were removed or changed
      // since (= revoked). Now the page has to confirm with revive: true after seeing whose codes come back.
      const back = revivedCodes(old.raw, cur.raw);
      if (back.length && body.revive !== true) return json({ error: "would_revive_codes", people: back }, 409, origin);
      const w = await writePeopleFile(env, old.raw, cur.sha, "admin: people.json restored to " + sha.slice(0, 8) + " (admin page, by " + by + ")");
      if (w.conflict) return json({ error: "busy_try_again" }, 409, origin);
      if (w.error) return json(w, w.status || 400, origin);
      _resetConfigCache();
      return json({ ok: true, commit: w.commit, via: w.via }, 200, origin);
    }
    if (body.op === "switchLogs") {
      const to = typeof body.repo === "string" ? body.repo.trim() : "";
      if (!REPO_RE.test(to)) return json({ error: "bad_repo", key: to.slice(0, 120) }, 400, origin);
      const why = await logsWritable(env, to);
      if (why) return json({ error: why, key: to }, 400, origin);
      const r = await changeConfig(env, { op: "switchLogs", repo: to, envLogs: env.LOG_REPO }, "admin: new logs go to " + to + " (admin page, by " + by + ")");
      return json(r, r.error ? r.status || 400 : 200, origin);
    }
    const r = await changeConfig(env, { op: "setOldLogs", oldLogs: body.oldLogs }, "admin: old logs repos (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setReconnect") { // W15: global = owner only; a delegated admin may switch other people, not the owner
    if (body.scope === "global" && role !== "owner") return json({ error: "owner_only" }, 403, origin);
    if (role !== "owner" && body.scope === "person" && String(body.id || "").toLowerCase() === ownerSlugOf(env))
      return json({ error: "owner_only" }, 403, origin);
    const on = body.on === undefined ? null : body.on;
    const r = await changeConfig(env, { op: "setReconnect", scope: body.scope, id: body.id, on },
      "admin: auto-reconnect " + (body.scope === "global" ? "global" : "person " + String(body.id || "").slice(0, 30)) + " = " + (on === null ? "default" : on ? "on" : "off") + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setAddonCdns") { // 2026-12-14: owner only; applies to chats started after about a minute
    if (role !== "owner") return json({ error: "owner_only" }, 403, origin);
    const order = body.order === undefined ? null : body.order;
    const r = await changeConfig(env, { op: "setAddonCdns", order }, "admin: add-on download sites = " + (order === null ? "default" : JSON.stringify(order).slice(0, 40)) + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setCodeGuard") { // W6: owner only; applies within the config cache time (about a minute)
    if (role !== "owner") return json({ error: "owner_only" }, 403, origin);
    const ch = { op: "setCodeGuard" };
    for (const k of ["wrongCodePerMin", "ipv6Prefix"]) if (k in body) ch[k] = body[k] === undefined ? null : body[k];
    const r = await changeConfig(env, ch, "admin: wrong-code guard " + JSON.stringify({ perMin: ch.wrongCodePerMin, ipv6: ch.ipv6Prefix }).slice(0, 60) + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setUploadDefault") { // W5: owner only; applies within the config cache time (about a minute)
    if (role !== "owner") return json({ error: "owner_only" }, 403, origin);
    const mb = body.mb === null || body.mb === undefined || body.mb === "" ? null : body.mb;
    const r = await changeConfig(env, { op: "setUploadDefault", mb },
      "admin: upload cap " + (mb === null ? "= Worker default" : String(mb) === "0" ? "off" : "= " + String(mb).slice(0, 8) + " MB") + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  if (body.op === "setFiles" || body.op === "setHeader" || body.op === "setRepos" || body.op === "getRaw" || body.op === "setRaw") {
    if (role !== "owner") return json({ error: "owner_only" }, 403, origin); // TODO-6 #201: owner only
    if (body.op === "getRaw") {
      const cur = await readPeopleFile(env);
      if (cur.error) return json({ error: cur.error }, cur.status, origin);
      return json({ text: JSON.stringify(maskRaw(cur.raw), null, 2) + "\n", sha: cur.sha || "" }, 200, origin);
    }
    if (body.op === "setRaw") {
      const cur = await readPeopleFile(env);
      if (cur.error) return json({ error: cur.error }, cur.status, origin);
      if (String(body.sha || "") !== String(cur.sha || "")) return json({ error: "changed_reload" }, 409, origin);
      const u = unmaskRaw(body.text, cur.raw);
      if (u.error) return json(u, 400, origin);
      const w = await writePeopleFile(env, u.raw, cur.sha, "admin: people.json edited as text (admin page, by " + by + ")");
      if (w.conflict) return json({ error: "changed_reload" }, 409, origin);
      if (w.error) return json(w, w.status || 400, origin);
      _resetConfigCache();
      return json({ ok: true, commit: w.commit, via: w.via }, 200, origin);
    }
    const ch = body.op === "setFiles" ? { op: "setFiles", slug: body.slug, files: body.files }
      : body.op === "setHeader" ? { op: "setHeader", scope: body.scope, id: body.id, header: body.header }
      : { op: "setRepos", artifacts: body.artifacts, artifactsMaxMB: body.artifactsMaxMB, artifactsWarnMB: body.artifactsWarnMB };
    const what = body.op === "setFiles" ? "file folders for " + String(body.slug || "")
      : body.op === "setHeader" ? "session header " + (body.scope === "person" ? String(body.id || "") : "global")
      : "artifacts repos";
    const r = await changeConfig(env, ch, "admin: " + what + " (admin page, by " + by + ")");
    return json(r, r.error ? r.status || 400 : 200, origin);
  }
  return json({ error: "bad_op" }, 400, origin);
}

/** Agent review low list: people whose access code (codeHash) is in the old people.json but not in the current one. */
export function revivedCodes(oldRaw, curRaw) {
  const parse = (t) => { try { const j = typeof t === "string" ? JSON.parse(t) : t; return j && typeof j.people === "object" && j.people && !Array.isArray(j.people) ? j.people : {}; } catch (e) { return {}; } };
  const hashOf = (v) => (v && typeof v.codeHash === "string" ? v.codeHash.trim().toLowerCase() : "");
  const now = new Set(Object.values(parse(curRaw)).map(hashOf).filter(Boolean));
  return Object.entries(parse(oldRaw)).filter(([, v]) => hashOf(v) && !now.has(hashOf(v))).map(([k, v]) => (v && v.name) || k).slice(0, 50);
}
