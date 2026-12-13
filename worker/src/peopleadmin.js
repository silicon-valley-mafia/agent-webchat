/**
 * TODO-6 #191 (owner 2026-12-09 16:16 IST: "can new users be added from admin page? ... if not i would like it to be
 * possible"): add / edit / remove web chat users from a page, no secret or file editing by hand.
 *
 * POST /people (owner code only by default) with {op}:
 *   {op:"list"}                         -> {people:[...], secretPeople:[...], agents:[...], canWrite, pepper, roles}
 *   {op:"save", person:{...}, newCode}   -> {ok, slug, code?, commit}   add (always gets a new code) or edit
 *   {op:"remove", slug}                  -> {ok, slug, commit}
 * Users live in the config repo file (config/people.json, docs/CONFIG.md) as before: name, agents, defaultAgent,
 * role, expires, ratePerMin, uploads, uploadMaxMB and "codeHash" = HMAC-SHA-256(OWNER_PEPPER, code). The code is
 * made here (16 letters/digits, no look-alikes), shown ONCE in the answer and never stored or logged; only the hash
 * is written. Other keys of an entry (files, header, ...) are kept as they are.
 * People defined in the ACCESS_CODE / ACCESS_CODES secrets are listed read-only (the Worker can't change secrets),
 * and their names can't be reused (the secret wins, see configEnv in main.js).
 *
 * Writes: GitHub contents API, trying in order (the next one on 403/404 = no write access there):
 *   1. PEOPLE_WRITE_TOKEN - optional secret: a fine-grained PAT with Contents: read and write on the config repo only;
 *   2. the web chat's ops App (#148) - works once agent-webchat-config is added to that App's repository access;
 *   3. the config read token (CONFIG_TOKEN, else AGENT_SYSTEM_PAT, else LOG_REPO_TOKEN) - usually read-only.
 * Each change is one commit
 * "people: <op> <slug> (people page)". If someone else changed the file in between (409/422), the change is applied
 * again on the new copy (up to 3 tries), so parallel edits never overwrite each other. The Worker's config cache is
 * cleared right after a write, so the new person can sign in at once on this isolate (others: within CONFIG_TTL_SEC).
 *
 * Who: PEOPLE_ADMIN = "owner" (default: the ACCESS_CODE only) | "admins" (every admin code) | "off".
 */
import { identify, rateLimited, json, people as secretPeople, slugify, clientKey, badCode, guessBlocked, GUESS_BLOCKED } from "./index.js";
import { configToken, configOn, normalizeConfig, _resetConfigCache } from "./config.js";

export const PEOPLE_ROLES = ["user", "readOnly"];
const SLUG_RE = /^[a-z0-9-]{1,24}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const AGENT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
// no 0/o, 1/l/i: easy to read out or type from a phone
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
// Bug hunt 2026-12-13: people.json's "people" is a plain object, so people["constructor"] was Object's constructor -
// a person named "Constructor" was refused as "exists" and removing "constructor" wrote a no-change commit.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** Pure: a real calendar day? "2026-02-31" parses (JS rolls it to 3 Mar) but isn't one. */
export function realDay(d) {
  if (!DAY_RE.test(d)) return false;
  const t = Date.parse(d + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}

/** Pure: a new access code "xxxx-xxxx-xxxx-xxxx" from 16 random bytes (rand(n) -> Uint8Array). */
export function makeCode(rand) {
  const b = rand(16);
  let s = "";
  for (let i = 0; i < 16; i++) {
    s += ALPHABET[b[i] % ALPHABET.length];
    if (i % 4 === 3 && i < 15) s += "-";
  }
  return s;
}
const cryptoRand = (n) => crypto.getRandomValues(new Uint8Array(n));

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** HMAC-SHA-256(key, msg), lower-case hex - the codeHash format (same as main.js hmacHex). */
export async function codeHashOf(key, code) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(key)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(String(code))));
}

/** Pure: the editable fields of one person from the page, validated. -> {fields} | {error}. */
export function cleanPerson(p, agentIds) {
  if (!p || typeof p !== "object") return { error: "bad_person" };
  const name = String(p.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) return { error: "name_required" };
  const slug = slugify(name);
  if (!SLUG_RE.test(slug) || slug === "user") return { error: "bad_name" };
  const f = { name };
  let agents = Array.isArray(p.agents) ? p.agents.map((x) => String(x).trim()).filter(Boolean) : [];
  if (agents.indexOf("*") >= 0) agents = ["*"];
  else {
    for (const a of agents) if (!AGENT_RE.test(a) || (agentIds && agentIds.indexOf(a) < 0)) return { error: "unknown_agent", agent: a };
    agents = agents.filter((a, i) => agents.indexOf(a) === i).slice(0, 50);
  }
  if (!agents.length) return { error: "pick_an_agent" };
  f.agents = agents;
  if (p.defaultAgent) {
    const d = String(p.defaultAgent);
    if (agents[0] !== "*" && agents.indexOf(d) < 0) return { error: "default_not_in_agents" };
    if (agents[0] === "*" && agentIds && agentIds.indexOf(d) < 0) return { error: "unknown_agent", agent: d };
    f.defaultAgent = d;
  }
  const role = p.role ? String(p.role) : "user";
  if (PEOPLE_ROLES.indexOf(role) < 0) return { error: "bad_role" };
  f.role = role;
  if (p.expires) {
    const e = String(p.expires).trim();
    if (!realDay(e)) return { error: "bad_expires" };
    f.expires = e;
  }
  if (p.ratePerMin !== undefined && p.ratePerMin !== null && p.ratePerMin !== "") {
    const n = Number(p.ratePerMin);
    if (!Number.isInteger(n) || n < 1 || n > 1000) return { error: "bad_rate" };
    f.ratePerMin = n;
  }
  if (typeof p.uploads === "boolean") f.uploads = p.uploads;
  if (p.uploadMaxMB !== undefined && p.uploadMaxMB !== null && p.uploadMaxMB !== "") {
    const n = Number(p.uploadMaxMB);
    if (!Number.isInteger(n) || n < 1 || n > 100000) return { error: "bad_upload_max" };
    f.uploadMaxMB = n;
  }
  return { fields: f, slug };
}

const EDITABLE = ["name", "agents", "defaultAgent", "role", "expires", "ratePerMin", "uploads", "uploadMaxMB"];

/**
 * Pure: apply one change to the raw config object (a copy is returned; unknown keys stay).
 * change = {op:"save", person, slug?(the entry being edited), codeHash?} | {op:"remove", slug}
 * ctx = {taken: Set of secret slugs, agentIds: [...]}. -> {raw, slug} | {error}
 */
export function applyChange(raw0, change, ctx) {
  const raw = JSON.parse(JSON.stringify(raw0 && typeof raw0 === "object" && !Array.isArray(raw0) ? raw0 : {}));
  if (!raw.people || typeof raw.people !== "object" || Array.isArray(raw.people)) raw.people = {};
  const taken = (ctx && ctx.taken) || new Set();
  // agent review W8 (owner yes 2026-12-14): a removed person's id is RETIRED (raw.retired) and never given again, so a
  // new person with the same name gets "<name>-2" and can't see the old person's chats; a rename keeps the id.
  const retired = raw.retired && typeof raw.retired === "object" && !Array.isArray(raw.retired) ? raw.retired : {};
  if (change.op === "remove") {
    const s = String(change.slug || "").toLowerCase();
    if (!own(raw.people, s)) return { error: "not_found" };
    delete raw.people[s];
    raw.retired = { ...retired, [s]: new Date().toISOString().slice(0, 10) };
    return { raw, slug: s };
  }
  if (change.op !== "save") return { error: "bad_op" };
  const c = cleanPerson(change.person, ctx && ctx.agentIds);
  if (c.error) return c;
  const was = change.slug ? String(change.slug).toLowerCase() : "";
  if (was && !own(raw.people, was)) return { error: "not_found" };
  if (taken.has(c.slug)) return { error: "name_in_secret" };
  // same name as another (active) person = refused, also when that person's id differs from their name
  for (const [k, e] of Object.entries(raw.people)) {
    if (k === was) continue;
    if (slugify((e && e.name) || k) === c.slug) return { error: "exists" }; // by NAME (ids may differ from names)
  }
  const old = was ? raw.people[was] : {};
  if (!was && !change.codeHash) return { error: "code_required" };
  const entry = { ...old };
  for (const k of EDITABLE) delete entry[k];
  Object.assign(entry, c.fields);
  if (change.codeHash) entry.codeHash = change.codeHash;
  let id = was; // rename: same id (history, prefs and chats stay with the person)
  if (!id) {
    id = c.slug;
    for (let n = 2; own(raw.people, id) || own(retired, id) || taken.has(id); n++) {
      const suf = "-" + n;
      id = c.slug.slice(0, 24 - suf.length).replace(/-+$/, "") + suf;
      if (n > 999) return { error: "exists" };
    }
  }
  raw.people[id] = entry;
  return { raw, slug: id };
}

/** Pure: what the page sees (never a codeHash or a code). */
export function listView(raw, secret, registry) {
  const norm = normalizeConfig(raw || {});
  const rawPeople = (raw && raw.people) || {};
  const out = [];
  for (const [slug, e] of Object.entries(norm.people)) {
    const r = rawPeople[slug] || {};
    out.push({
      slug,
      name: e.name || slug,
      agents: e.agents || [],
      defaultAgent: e.defaultAgent || "",
      role: e.role || "user",
      expires: e.expires || "",
      ratePerMin: e.ratePerMin || null,
      uploads: typeof e.uploads === "boolean" ? e.uploads : null,
      uploadMaxMB: e.uploadMaxMB || null,
      hasCode: !!e.codeHash,
      other: Object.keys(r).filter((k) => EDITABLE.indexOf(k) < 0 && k !== "codeHash"),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return {
    people: out,
    secretPeople: (secret || []).map((p) => ({ name: p.name, slug: p.slug, admin: !!p.admin })),
    agents: (registry || []).map((a) => ({ id: a.id, name: a.name || a.id })),
    roles: PEOPLE_ROLES.slice(),
  };
}

// ---------- GitHub I/O ----------
function cfgWhere(env) {
  return { repo: env.CONFIG_REPO || env.LOG_REPO, branch: String(env.CONFIG_BRANCH || "").trim(), path: env.CONFIG_PATH || "config/people.json" };
}
/** Tokens to try for a write, in order, without repeats (#191). ARTIFACT_REPO_TOKEN is the ops App's token (ghs_) when
 *  withAppTokens() could get one; a PAT there is not used for this. */
export function writeTokens(env) {
  const out = [];
  const add = (via, t) => { if (t && !out.some((x) => x.token === t)) out.push({ via, token: t }); };
  add("PEOPLE_WRITE_TOKEN", env.PEOPLE_WRITE_TOKEN);
  if (typeof env.ARTIFACT_REPO_TOKEN === "string" && env.ARTIFACT_REPO_TOKEN.indexOf("ghs_") === 0) add("ops App", env.ARTIFACT_REPO_TOKEN);
  add("config token", configToken(env));
  return out;
}
function gh(env, url, init, token) {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: "Bearer " + (token || configToken(env)),
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "agent-webchat-people",
      ...((init && init.headers) || {}),
    },
  });
}
function contentsUrl(w) {
  return "https://api.github.com/repos/" + w.repo + "/contents/" + w.path.split("/").map(encodeURIComponent).join("/");
}
function b64encode(text) {
  const bytes = new TextEncoder().encode(text);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64decode(b64) {
  const s = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** -> {raw, sha} (sha null = file missing) | {error, status}. ref = a commit sha (admin page "restore"); default the branch. */
export async function readPeopleFile(env, ref) {
  const w = cfgWhere(env);
  let r;
  try {
    r = await gh(env, contentsUrl(w) + "?ref=" + encodeURIComponent(ref || w.branch));
  } catch (e) {
    return { error: "config_unreachable", status: 502 };
  }
  if (r.status === 404) return { raw: {}, sha: null };
  if (!r.ok) return { error: "config_read_" + r.status, status: 502 };
  let j;
  try {
    j = await r.json();
    return { raw: JSON.parse(b64decode(j.content)), sha: j.sha };
  } catch (e) {
    return { error: "config_bad_json", status: 409 };
  }
}

/** Admin page (2026-12-13): the last changes of people.json -> {items: [{sha, at, message, by}]} | {error, status}. */
export async function peopleHistory(env, n = 15) {
  const w = cfgWhere(env);
  let r;
  try {
    r = await gh(env, "https://api.github.com/repos/" + w.repo + "/commits?path=" + encodeURIComponent(w.path) +
      (w.branch ? "&sha=" + encodeURIComponent(w.branch) : "") + "&per_page=" + n);
  } catch (e) {
    return { error: "config_unreachable", status: 502 };
  }
  if (!r.ok) return { error: "config_read_" + r.status, status: 502 };
  const j = await r.json().catch(() => []);
  return { items: (Array.isArray(j) ? j : []).map((c) => ({ sha: c.sha, at: (c.commit && c.commit.committer && c.commit.committer.date) || "",
    message: String((c.commit && c.commit.message) || "").split("\n")[0].slice(0, 200), by: (c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || "" })) };
}

/** -> {commit} | {conflict:true} | {error, status} */
export async function writePeopleFile(env, raw, sha, message) {
  const w = cfgWhere(env);
  const body = { message, content: b64encode(JSON.stringify(raw, null, 2) + "\n"), branch: w.branch };
  if (sha) body.sha = sha;
  const tried = [];
  for (const t of writeTokens(env)) {
    let r;
    try {
      r = await gh(env, contentsUrl(w), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, t.token);
    } catch (e) {
      return { error: "config_unreachable", status: 502 };
    }
    if (r.status === 409 || r.status === 422) return { conflict: true };
    if (r.status === 403 || r.status === 404) { tried.push(t.via); continue; }
    if (!r.ok) return { error: "config_write_" + r.status, status: 502 };
    const j = await r.json().catch(() => ({}));
    return { commit: (j.commit && j.commit.sha) || "", via: t.via };
  }
  return { error: "config_not_writable", status: 403, tried };
}

/** Pause before retry i (0 = none): 400 ms, 800 ms ... (RETRY_WAIT_MS changes the step; 0 in tests). GitHub can
 * answer a re-read right after a conflicting write with the OLD sha, so an instant retry often conflicts again. */
export function retryPause(i, env) {
  const step = Number((env && env.RETRY_WAIT_MS) ?? 400);
  const ms = i > 0 && Number.isFinite(step) && step > 0 ? Math.min(step * i, 5000) : 0;
  return ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

/** Read, apply, write; on a conflict re-read and apply again (max 3 tries). */
export async function changePeople(env, change, ctx, message) {
  for (let i = 0; i < 3; i++) {
    await retryPause(i, env);
    const cur = await readPeopleFile(env);
    if (cur.error) return cur;
    const a = applyChange(cur.raw, change, ctx);
    if (a.error) return { ...a, status: a.error === "not_found" ? 404 : 400 };
    const w = await writePeopleFile(env, a.raw, cur.sha, message.replace("{slug}", a.slug));
    if (w.conflict) continue;
    if (w.error) return w;
    _resetConfigCache();
    return { ok: true, slug: a.slug, commit: w.commit, via: w.via };
  }
  return { error: "busy_try_again", status: 409 };
}

export function peopleAdminMode(env) {
  const m = String(env.PEOPLE_ADMIN || "owner").trim().toLowerCase();
  return m === "admins" || m === "off" ? m : "owner";
}

/** POST /people - main.js routes it with the request's allowed origin ("" = refused) and the agent registry. */
export async function handlePeople(request, env, origin, registry, rand = cryptoRand) {
  if (!origin) return json({ error: "origin_not_allowed" }, 403, null);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  const ip = clientKey(request, env);
  if (rateLimited("api:" + ip, parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10))) return json({ error: "rate_limited" }, 429, origin);
  const code = request.headers.get("X-Access-Code") || "";
  if (guessBlocked(env, ip)) return json(GUESS_BLOCKED, 429, origin); // W6
  const person = await identify(env, code);
  if (!person) {
    badCode(env, ip); // W6
    return json({ error: "bad_access_code" }, 401, origin);
  }
  const mode = peopleAdminMode(env);
  if (mode === "off") return json({ error: "people_page_off" }, 403, origin);
  const isOwner = !!(env.ACCESS_CODE && code === env.ACCESS_CODE);
  if (!person.admin || (mode === "owner" && !isOwner)) return json({ error: mode === "owner" ? "owner_only" : "admin_only" }, 403, origin);
  if (!configOn(env)) return json({ error: "config_off" }, 409, origin);
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch (e) {
    body = {};
  }
  const secret = secretPeople(env);
  const agentIds = (registry || []).map((a) => a.id);
  const ctx = { taken: new Set(secret.map((p) => p.slug)), agentIds };
  const by = person.slug;
  if (body.op === "list") {
    const cur = await readPeopleFile(env);
    if (cur.error) return json({ error: cur.error }, cur.status, origin);
    return json({ ...listView(cur.raw, secret, registry), canWrite: true, pepper: !!env.OWNER_PEPPER, mode }, 200, origin);
  }
  if (body.op === "remove") {
    const r = await changePeople(env, { op: "remove", slug: body.slug }, ctx, "people: remove {slug} (people page, by " + by + ")");
    return json(r, r.error ? r.status : 200, origin);
  }
  if (body.op === "save") {
    const editing = body.slug ? String(body.slug).toLowerCase() : "";
    const wantCode = !editing || body.newCode === true;
    let newCode = "";
    let codeHash = "";
    if (wantCode) {
      if (!env.OWNER_PEPPER) return json({ error: "pepper_missing" }, 409, origin);
      newCode = makeCode(rand);
      codeHash = await codeHashOf(env.OWNER_PEPPER, newCode);
    }
    const verb = editing ? (wantCode ? "new code for" : "edit") : "add";
    const r = await changePeople(env, { op: "save", person: body.person, slug: editing, codeHash }, ctx,
      "people: " + verb + " {slug} (people page, by " + by + ")");
    if (r.error) return json(r, r.status, origin);
    return json(newCode ? { ...r, code: newCode } : r, 200, origin);
  }
  return json({ error: "bad_op" }, 400, origin);
}
