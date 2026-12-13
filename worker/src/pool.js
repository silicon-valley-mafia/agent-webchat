/**
 * TODO #70 (owner 2026-11-29 08:23 IST "ok" to the plan in agent-webchat-config docs/ARTIFACTS-EXPANSION.md):
 * a POOL of artifacts repos, so uploads move to the next repo by themselves when one fills up.
 *
 * Config (config/people.json): "repos": {"artifacts": ["owner/-1", "owner/-2", "owner/-3"],   (at most 5; a single
 *   string = one repo, exactly as before: no size reads, no limits)
 *   "artifactsMaxMB": 4500, "artifactsWarnMB": 4000}   -> Worker vars ARTIFACT_POOL / ARTIFACT_POOL_MAX_MB / _WARN_MB
 * Per file (/artifact begin): the FIRST repo in the list whose size + this file stays under artifactsMaxMB. One file
 *   never spans two repos (its parts and MANIFEST.md stay together). The page sends the chosen repo back on every part
 *   and on the manifest; the Worker only accepts repos of the pool (resolvePoolRepo), so a page can't name any repo.
 * Sizes: GitHub's GET /repos/{repo} "size" (KB; GitHub updates it with some delay), cached 5 min per isolate, plus
 *   what this isolate itself started uploading in the last hour (best effort). A repo whose size can't be read is
 *   tried only after every readable repo is full.
 * Step D (owner: refuse): a file bigger than artifactsMaxMB -> 413 too_large_for_pool; every repo full -> 413
 *   pool_full. The page says so and offers no Retry for these.
 * Step A: poolStatus() -> {pool:[{repo, mb}], maxMB, warnMB, warn}; warn = no repo is still under artifactsWarnMB.
 *   main.js adds it to /token and /resume for owner / admin codes only (web/storage.js shows a notice).
 * TODO-6 #149 step 1: logsStatus() -> fill level of the logs repo (LOG_REPO, read with LOG_REPO_TOKEN):
 *   {repo, mb, warnMB, fullMB, level: "ok" | "warn" | "full" | "unknown"}; LOG_REPO_WARN_MB (default 800) /
 *   LOG_REPO_FULL_MB (default 1000), the same defaults as github-mcp's storage watch (#162). Admins get it in
 *   /token storage.logs; /health?repos=1 shows {readable, mb, level} only (no names).
 * TODO-6 #149 step 2: pickLogsRepo() -> a logs POOL (config "repos": {"logs": ["o/logs", "o/logs-2", ...]}, 2-5 repos).
 *   New logs go to the FIRST repo under LOG_REPO_FULL_MB; the full ones before it become read-only old repos
 *   (main.js adds them to LOG_REPOS_OLD, so History, transcripts and owner records still find old chats).
 *   Never writes blind: when the next repo's size can't be read (token / logs App not on it yet), logs STAY on the
 *   last full repo and stuck = true (GitHub keeps accepting writes past the ~1 GB soft limit; the admin notice shows
 *   "full"). The first repo unreadable = used exactly as today. logsStatus() adds pool {size, index, stuck}.
 */
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const TTL_MS = 5 * 60000;
const NULL_TTL_MS = 60000;
const RESERVE_MS = 60 * 60000;

let sizes = new Map(); // repo -> {at, kb}
let branches = new Map(); // W3: repo -> default branch (read with the size)
let reserved = new Map(); // repo -> [{at, mb}]
export function _resetPoolCache() {
  sizes = new Map();
  branches = new Map();
  reserved = new Map();
}

/** The repos uploads may go to, in order. Pool mode only when ARTIFACT_POOL is set. */
export function artifactPool(env) {
  const raw = String((env && env.ARTIFACT_POOL) || "").split(",").map((s) => s.trim()).filter((s) => REPO_RE.test(s));
  const out = [];
  for (const r of raw) if (out.indexOf(r) < 0 && out.length < 5) out.push(r);
  if (out.length) return out;
  return env && env.ARTIFACT_REPO ? [env.ARTIFACT_REPO] : [];
}
export function poolOn(env) {
  return !!(env && env.ARTIFACT_POOL && artifactPool(env).length);
}
function numVar(v, d) {
  const n = parseInt(v || "", 10);
  return Number.isInteger(n) && n >= 50 ? n : d;
}
export function poolMaxMB(env) {
  return numVar(env && env.ARTIFACT_POOL_MAX_MB, 4500);
}
// Bug hunt 16 (2026-12-13): only "full at" set below the default warn (e.g. 3000 < 4000) meant no repo could ever
// pass the warn level, so the "almost full" notice never came before uploads failed with pool_full. A warn level at
// or above the full level now falls back to 90% of it.
export function poolWarnMB(env) {
  const max = poolMaxMB(env);
  const w = numVar(env && env.ARTIFACT_POOL_WARN_MB, 4000);
  return w < max ? w : Math.floor(max * 0.9);
}

/** The repo a part / manifest goes to: the one the page names if it is in the pool; none named = the first. */
export function resolvePoolRepo(env, given) {
  const pool = artifactPool(env);
  if (!given) return pool[0] || "";
  return pool.indexOf(String(given)) >= 0 ? String(given) : "";
}

/** GitHub's size of a repo in KB, or null (no access / not found / unreachable). Cached. */
export async function repoSizeKB(env, repo, now = Date.now(), token = null) {
  const c = sizes.get(repo);
  if (c && now - c.at < (c.kb === null ? NULL_TTL_MS : TTL_MS)) return c.kb;
  let kb = null;
  try {
    const r = await fetch("https://api.github.com/repos/" + repo, {
      headers: {
        Authorization: "Bearer " + (token || (env && (env.ARTIFACT_REPO_TOKEN || env.LOG_REPO_TOKEN)) || ""),
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "agent-webchat-pool",
      },
    });
    if (r.ok) {
      const j = await r.json();
      kb = j && Number.isFinite(j.size) ? j.size : null;
      if (j && typeof j.default_branch === "string" && j.default_branch) branches.set(repo, j.default_branch); // W3
    }
  } catch (e) {
    kb = null;
  }
  sizes.set(repo, { at: now, kb });
  return kb;
}

/**
 * W3 (agent review 2026-12-13): the branch an uploaded part is written to. The Worker names it itself (last key of the
 * JSON it sends), so a code holder can't point a part at another branch. ARTIFACT_BRANCH wins; else the repo's default
 * branch (read once per isolate, together with the size); "main" if GitHub can't be read.
 */
export async function repoBranch(env, repo, token = null) {
  if (env && env.ARTIFACT_BRANCH) return String(env.ARTIFACT_BRANCH);
  if (!branches.has(repo)) {
    await repoSizeKB(env, repo, Date.now() + TTL_MS * 2, token); // forces a fresh read
    if (!branches.has(repo)) branches.set(repo, ""); // unreadable: "main", one read per isolate
  }
  return branches.get(repo) || "main";
}

function reservedMB(repo, now) {
  const l = (reserved.get(repo) || []).filter((x) => now - x.at < RESERVE_MS);
  reserved.set(repo, l);
  return l.reduce((s, x) => s + x.mb, 0);
}
function reserve(repo, mb, now) {
  reservedMB(repo, now);
  reserved.get(repo).push({ at: now, mb });
}

/** -> {repo, sizeMB?} or {error: "too_large_for_pool" | "pool_full", maxMB, pool}. */
export async function pickArtifactRepo(env, bytes, now = Date.now()) {
  const pool = artifactPool(env);
  if (!poolOn(env)) return { repo: pool[0] || "" }; // one repo: unchanged behaviour, no size reads
  const maxMB = poolMaxMB(env);
  const fileMB = Math.max(0, Number(bytes) || 0) / 1048576;
  if (fileMB > maxMB) return { error: "too_large_for_pool", maxMB, pool: pool.length };
  let unknown = "";
  for (const repo of pool) {
    const kb = await repoSizeKB(env, repo, now);
    if (kb === null) {
      if (!unknown) unknown = repo;
      continue;
    }
    const used = kb / 1024 + reservedMB(repo, now);
    if (used + fileMB <= maxMB) {
      reserve(repo, fileMB, now);
      return { repo, sizeMB: Math.round(used) };
    }
  }
  if (unknown) {
    reserve(unknown, fileMB, now);
    return { repo: unknown, sizeMB: null };
  }
  return { error: "pool_full", maxMB, pool: pool.length };
}

export function logsWarnMB(env) {
  return numVar(env && env.LOG_REPO_WARN_MB, 800);
}
export function logsFullMB(env) {
  return numVar(env && env.LOG_REPO_FULL_MB, 1000);
}

/** TODO-6 #149 step 1: how full the logs repo is, or null when no (valid) LOG_REPO is set. */
export async function logsStatus(env, now = Date.now()) {
  const repo = String((env && env.LOG_REPO) || "");
  if (!REPO_RE.test(repo)) return null;
  const kb = await repoSizeKB(env, repo, now, env.LOG_REPO_TOKEN || null);
  const mb = kb === null ? null : Math.round(kb / 1024);
  const warnMB = logsWarnMB(env), fullMB = logsFullMB(env);
  const level = mb === null ? "unknown" : mb >= fullMB ? "full" : mb >= warnMB ? "warn" : "ok";
  const out = { repo, mb, warnMB, fullMB, level };
  const pool = String(env.LOG_POOL || "").split(",").filter(Boolean);
  if (pool.length > 1) out.pool = { size: pool.length, index: pool.indexOf(repo), stuck: env.LOG_POOL_STUCK === "1" };
  return out;
}

/** TODO-6 #149 step 2: -> {repo, full: [full repos before it], stuck}. See the header. */
export async function pickLogsRepo(env, pool, now = Date.now()) {
  const fullMB = logsFullMB(env);
  const full = [];
  for (let i = 0; i < pool.length; i++) {
    const kb = await repoSizeKB(env, pool[i], now, (env && env.LOG_REPO_TOKEN) || null);
    if (kb === null) {
      if (i === 0) return { repo: pool[0], full, stuck: false }; // no information: as before the pool
      return { repo: pool[i - 1], full: full.slice(0, -1), stuck: true }; // never switch to a repo we can't read
    }
    if (kb / 1024 < fullMB) return { repo: pool[i], full, stuck: false };
    full.push(pool[i]);
  }
  return { repo: pool[pool.length - 1], full: full.slice(0, -1), stuck: true }; // every repo full: keep the last
}

/** Step A: sizes of every repo in the pool (or the one repo). */
export async function poolStatus(env, now = Date.now()) {
  const pool = artifactPool(env);
  const out = [];
  for (const repo of pool) {
    const kb = await repoSizeKB(env, repo, now);
    out.push({ repo, mb: kb === null ? null : Math.round(kb / 1024) });
  }
  const warnMB = poolWarnMB(env);
  const room = out.some((p) => p.mb !== null && p.mb < warnMB);
  // no size readable at all = no warning (GitHub unreachable must not cry wolf); /health?repos=1 shows readability
  return { pool: out, maxMB: poolMaxMB(env), warnMB, warn: out.some((p) => p.mb !== null) && !room };
}
