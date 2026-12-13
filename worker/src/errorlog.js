/**
 * Error log (owner ruling 2026-12-09, Deepesh: "yes"). Every failed web chat request - an answer of 400 or more, or a
 * crash inside the Worker - becomes ONE small JSON file in the private logs repo (create-only, written in the
 * background after the reply was sent; it never changes or delays the reply):
 *   errors/<YYYY-MM-DD>/<HHMMSS>-<status>-<4 hex>.json
 *   {"at": ISO time, "route": "/token", "method": "POST", "status": 502, "kind": "directline_error", "agent": "a2"}
 * Recorded: time, route, method, status, the reply's own one-word error code ("kind"; "crash" for an exception,
 * "http_<status>" when the reply has none) and the X-Agent id. NEVER recorded: message text, chat content, access
 * codes, IP addresses, file names, URLs with query strings.
 * Not recorded (noise, mostly bots and browsers): CORS preflights, origin_not_allowed, method_not_allowed,
 * rate_limited, and 404s of unknown routes. At most ERROR_LOG_MAX_PER_MIN files per minute per Worker instance.
 * Hardening 2026-12-10: anyone can cause a 401 bad_access_code (a wrong code from a script), so that kind gets at
 * most ERROR_LOG_BAD_CODE_PER_MIN files a minute, and every kind together at most ERROR_LOG_MAX_PER_DAY a day
 * (per Worker instance, UTC day) - the logs repo can't be filled by junk traffic.
 * Off: ERROR_LOG = "off" (wrangler.toml / config); also off without LOG_REPO / LOG_REPO_TOKEN. /health shows errorLog.
 */
import { createOnly, localParts } from "./index.js";

export const ERROR_LOG_MAX_PER_MIN = 20;
export const ERROR_LOG_BAD_CODE_PER_MIN = 3;
export const ERROR_LOG_MAX_PER_DAY = 300;
const SKIP_KINDS = new Set(["origin_not_allowed", "method_not_allowed", "rate_limited", "unknown_route"]); // W21: bots probing paths
let win = { start: 0, n: 0, bad: 0 };
let day = { key: "", n: 0 };
export function _resetErrorLog() { win = { start: 0, n: 0, bad: 0 }; day = { key: "", n: 0 }; }

export function errorLogOn(env) {
  return String((env && env.ERROR_LOG) || "").toLowerCase() !== "off" && Boolean(env && env.LOG_REPO && env.LOG_REPO_TOKEN);
}

// A short machine word, or "" (anything else could carry text the person typed).
const word = (v, max = 40) => {
  const s = String(v == null ? "" : v);
  return /^[A-Za-z0-9_.:-]{1,60}$/.test(s) ? s.slice(0, max) : "";
};
// Path only (no query string); unusual paths are not copied.
const routeOf = (request) => {
  let p = "";
  try { p = new URL(request.url).pathname; } catch (e) { p = ""; }
  return /^\/[A-Za-z0-9/_.-]{0,60}$/.test(p) ? p : "/(other)";
};

/** The reply's own error code: {"error": "bad_access_code"} -> "bad_access_code". Reads a CLONE (the reply is untouched). */
export async function kindOf(res) {
  if (!res) return "crash";
  const ct = (res.headers && res.headers.get("content-type")) || "";
  if (ct.includes("json")) {
    try {
      const j = await res.clone().json();
      const k = word(j && (j.error || j.code || j.reason));
      if (k) return k;
    } catch (e) { /* not JSON after all */ }
  }
  return "http_" + res.status;
}

/** Decides and builds the entry; null = nothing to record. now = ms (tests). */
export async function errorEntry(request, res, now = Date.now()) {
  if (!request || request.method === "OPTIONS") return null;
  if (res && res.status < 400) return null;
  const kind = await kindOf(res);
  if (SKIP_KINDS.has(kind)) return null;
  if (res && res.status === 404 && kind === "http_404") return null; // unknown route (bots probing paths)
  const e = { at: new Date(now).toISOString(), route: routeOf(request), method: word(request.method, 8) || "?", status: res ? res.status : 500, kind };
  const agent = word((request.headers && request.headers.get("X-Agent")) || "");
  if (agent) e.agent = agent;
  return e;
}

export function errorLogPath(env, e, rand) {
  const t = localParts(e.at, parseInt((env && env.LOG_TZ_OFFSET_MIN) || "330", 10));
  return "errors/" + t.date + "/" + t.time.replace(/:/g, "") + "-" + e.status + "-" + rand + ".json";
}

/** Writes the entry (create-only). Never throws. -> {written, path} | {skipped: reason} */
export async function writeErrorEntry(env, e, now = Date.now()) {
  if (!e) return { skipped: "nothing" };
  if (!errorLogOn(env)) return { skipped: "off" };
  if (now - win.start >= 60000) win = { start: now, n: 0, bad: 0 };
  const dkey = new Date(now).toISOString().slice(0, 10);
  if (day.key !== dkey) day = { key: dkey, n: 0 };
  if (win.n >= ERROR_LOG_MAX_PER_MIN) return { skipped: "cap" };
  if (day.n >= ERROR_LOG_MAX_PER_DAY) return { skipped: "day_cap" };
  const badCode = e.kind === "bad_access_code";
  if (badCode && win.bad >= ERROR_LOG_BAD_CODE_PER_MIN) return { skipped: "bad_code_cap" };
  win.n++; day.n++;
  if (badCode) win.bad++;
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(2)), (x) => x.toString(16).padStart(2, "0")).join("");
  const path = errorLogPath(env, e, rand);
  try {
    const r = await createOnly(env, path, JSON.stringify(e) + "\n", "error log: " + e.route + " " + e.status, { left: 1 });
    return r && r.error ? { skipped: r.error } : { written: true, path };
  } catch (err) {
    return { skipped: "write_failed" };
  }
}

/** For main.js: records in the background (ctx.waitUntil) so the reply is never delayed. */
export function recordError(env, ctx, request, res, now = Date.now()) {
  const p = errorEntry(request, res, now).then((e) => writeErrorEntry(env, e, now)).catch(() => ({ skipped: "error" }));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
  return p;
}
