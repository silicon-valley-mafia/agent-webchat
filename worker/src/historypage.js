/**
 * TODO #29 (owner OK 2026-11-29 09:27 IST): History without the one big recursive tree read.
 *
 * Before: /history read the WHOLE logs repo with git/trees?recursive=1 (every transcript, feedback, audit, owners and
 * handoff file). GitHub cuts that list at 100,000 entries / 7 MB ("truncated"), so as the logs grow the newest chats
 * could silently be missing from History.
 * Now (HISTORY_PAGED = "on", wrangler.toml): two small GraphQL reads per logs repo, newest days first:
 *   1. logs/ two levels deep  -> which days exist (logs/<N>/<day>/ per agent, plus the old flat logs/<day>/);
 *   2. only the chosen days   -> their session folders and the file names inside (message count).
 * A page = the newest HISTORY_DAYS days (default 7) older than {before}; when that gives fewer than 30 chats (e.g. a
 * person with few chats) up to 2 more batches of days are added. The answer's {next} = the oldest day included;
 * the page sends it back as {before} for "Load older". next = null: nothing older.
 * Same rules as before: admins see everyone, others only their own folders; older logs repos (LOG_REPOS_OLD) are read
 * too, a chat found only there gets {repo}; an older repo that can't be read is skipped.
 * Message count = NNNN-HHMMSS-user|agent.md files only (the 💾 Save file and thinking/ are not messages).
 * Rollback: HISTORY_PAGED unset / "off" = the old recursive read (index.js handleHistory, unchanged).
 */
import { ghHeaders, parseSession } from "./index.js";
import { oldLogRepos } from "./owners.js";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const NUM_RE = /^\d{1,3}$/;
const MSG_RE = /^\d{4}-\d{6}-(user|agent)\.md$/;
const TREE2 = "... on Tree{entries{name type object{... on Tree{entries{name type}}}}}";
export const HISTORY_MIN_ITEMS = 30;
export const HISTORY_MAX_BATCHES = 3;

export function historyPaged(env) {
  return String((env && env.HISTORY_PAGED) || "").toLowerCase() === "on";
}
export function historyDays(env) {
  const n = parseInt((env && env.HISTORY_DAYS) || "", 10);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : 7;
}

/** Pure: entries of logs/ (two levels) -> Map(day -> [day folder paths]). */
export function dayFolders(entries) {
  const out = new Map();
  const add = (d, f) => {
    if (!out.has(d)) out.set(d, []);
    out.get(d).push(f);
  };
  for (const e of entries || []) {
    if (!e || e.type !== "tree") continue;
    if (DAY_RE.test(e.name)) add(e.name, "logs/" + e.name);
    else if (NUM_RE.test(e.name)) {
      for (const d of (e.object && e.object.entries) || []) if (d && d.type === "tree" && DAY_RE.test(d.name)) add(d.name, "logs/" + e.name + "/" + d.name);
    }
  }
  return out;
}

/** Pure: entries of one day folder (two levels) -> [{path, files: [names]}] for valid session folders. */
export function sessionsIn(folder, entries) {
  const out = [];
  for (const s of entries || []) {
    if (!s || s.type !== "tree") continue;
    const path = folder + "/" + s.name;
    if (!parseSession(path)) continue;
    out.push({ path, files: ((s.object && s.object.entries) || []).filter((f) => f && f.type === "blob").map((f) => f.name) });
  }
  return out;
}

/** Pure: the GraphQL query for a list of folders (aliases f0, f1, ...). Paths only hold [A-Za-z0-9_/-]. */
export function foldersQuery(branch, folders) {
  return "query($o:String!,$n:String!){repository(owner:$o,name:$n){" +
    folders.map((f, i) => "f" + i + ":object(expression:" + JSON.stringify(branch + ":" + f) + "){" + TREE2 + "}").join(" ") + "}}";
}

async function gql(env, repo, query, vars) {
  const [o, n] = String(repo).split("/");
  let r;
  try {
    r = await fetch("https://api.github.com/graphql", { method: "POST", headers: ghHeaders(env), body: JSON.stringify({ query, variables: { o, n, ...(vars || {}) } }) });
  } catch (e) {
    return { error: "github_unreachable" };
  }
  if (!r.ok) return { error: "github_read_" + r.status };
  const j = await r.json().catch(() => null);
  if (!j || !j.data) return { error: "github_read_graphql" };
  // Agent review (d), 2026-12-14: GraphQL answers 200 with data AND errors when part of the query failed; the
  // failed folders came back null and a day with chats looked empty. Any error = a read error (the page retries).
  if (Array.isArray(j.errors) && j.errors.length) return { error: "github_read_graphql" };
  return { repo: j.data.repository || null };
}

/** -> {items, next, truncated: false, paged: true} or {error}. */
export async function pagedHistory(env, person, body) {
  const branch = env.LOG_BRANCH || "main";
  const repos = [env.LOG_REPO].concat(oldLogRepos(env));
  const before = body && typeof body.before === "string" && DAY_RE.test(body.before) ? body.before : "";
  const perRepo = [];
  const days = new Set();
  for (let ri = 0; ri < repos.length; ri++) {
    const res = await gql(env, repos[ri], "query($o:String!,$n:String!,$e:String!){repository(owner:$o,name:$n){object(expression:$e){" + TREE2 + "}}}", { e: branch + ":logs" });
    if (res.error) {
      if (ri === 0) return { error: res.error };
      perRepo.push(null);
      continue;
    }
    const obj = res.repo && res.repo.object;
    const m = dayFolders(obj && obj.entries);
    perRepo.push(m);
    for (const d of m.keys()) if (!before || d < before) days.add(d);
  }
  const sorted = [...days].sort().reverse();
  const sessions = new Map();
  const seen = new Map();
  const per = historyDays(env);
  let used = 0;
  for (let batch = 0; batch < HISTORY_MAX_BATCHES && used < sorted.length; batch++) {
    const pick = sorted.slice(used, used + per);
    used += pick.length;
    for (let ri = 0; ri < repos.length; ri++) {
      const m = perRepo[ri];
      if (!m) continue;
      const folders = [];
      for (const d of pick) for (const f of m.get(d) || []) folders.push(f);
      if (!folders.length) continue;
      const res = await gql(env, repos[ri], foldersQuery(branch, folders));
      if (res.error) {
        if (ri === 0) return { error: res.error };
        continue;
      }
      folders.forEach((f, i) => {
        const o = res.repo && res.repo["f" + i];
        for (const s of sessionsIn(f, o && o.entries)) {
          const p = parseSession(s.path);
          // #33 step 3: {mine: true} = only your own chats, also for admins ("other devices" list)
          if ((!person.admin || (body && body.mine === true)) && p.person !== person.slug) continue;
          let it = sessions.get(s.path);
          if (!it) {
            it = { path: s.path, date: p.date, time: p.hm.slice(0, 2) + ":" + p.hm.slice(2), person: p.person, messages: 0 };
            if (p.num) it.agent = p.num;
            if (ri > 0) it.repo = repos[ri]; // only in an older logs repo
            sessions.set(s.path, it);
            seen.set(s.path, new Set());
          }
          const names = seen.get(s.path);
          for (const n of s.files) {
            if (!MSG_RE.test(n) || names.has(n)) continue;
            names.add(n);
            it.messages++;
          }
        }
      });
    }
    if (sessions.size >= HISTORY_MIN_ITEMS) break;
  }
  const key = (s) => {
    const p = parseSession(s.path);
    return p.date + p.hm + "-" + p.person + "--" + p.conv;
  };
  const items = [...sessions.values()].sort((a, b) => {
    const x = key(a), y = key(b);
    return x < y ? 1 : x > y ? -1 : a.path < b.path ? 1 : a.path > b.path ? -1 : 0;
  });
  return { items, next: used > 0 && used < sorted.length ? sorted[used - 1] : null, truncated: false, paged: true };
}
