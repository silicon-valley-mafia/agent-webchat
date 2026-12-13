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
 * Writes change config/people.json like the People page (src/peopleadmin.js: PEOPLE_WRITE_TOKEN, else the ops App,
 * else the config token), one commit each, re-applied on a parallel change.
 */
import { identify, rateLimited, json, people as secretPeople } from "./index.js";
import { configOn, normalizeConfig, _resetConfigCache, COLOR_RE, normHeader, REPO_RE } from "./config.js";
import { normRoot } from "./repofile.js";
import { readPeopleFile, writePeopleFile, retryPause } from "./peopleadmin.js";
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
};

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
  return { error: "bad_op" };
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
    return { id: a.id, name: a.name, initials: a.initials || "", color: a.color || "", description: a.description || "", look,
      hours: cfg.agents && cfg.agents[a.id] ? cfg.agents[a.id].idleExpireHours : undefined };
  });
  const seen = new Set();
  const people = [];
  for (const [slug, e] of Object.entries(cfg.people)) {
    seen.add(slug);
    const rawE = isObj(r.people) && isObj(r.people[slug]) ? r.people[slug] : {};
    people.push({ slug, name: e.name || slug, hours: e.idleExpireHours, adminPage: rawE.adminPage === true, inFile: !!e.codeHash, owner: slug === ownerSlug,
      files: Array.isArray(e.files) ? e.files : null, header: "header" in e ? e.header : "default" });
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
    logs: Array.isArray(rr.logs) ? rr.logs : typeof rr.logs === "string" ? [rr.logs] : [] }; // TODO-6 #201 (logs: shown only)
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
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (rateLimited("api:" + ip, parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10))) return json({ error: "rate_limited" }, 429, origin);
  const win = adminWindow(env, now);
  if (!win.on) return json({ error: "admin_page_off", until: win.until }, 403, origin);
  const code = request.headers.get("X-Access-Code") || "";
  const person = await identify(env, code);
  if (!person) {
    rateLimited("tok:" + ip, parseInt(env.RATE_LIMIT_PER_MIN || "10", 10));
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
