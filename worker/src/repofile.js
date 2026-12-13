/**
 * TODO #37a: read a text file (.md / .markdown / .txt) from an allowed GitHub repo path, for "📄 Insert file".
 *
 *   POST /file {op: "roots"}                    -> {roots: ["owner/repo/prefix/", ...], maxBytes}
 *   POST /file {op: "get", repo, path, ref?}    -> file:      {type:"file", repo, path, sha, size, text, header}
 *                                                  directory: {type:"dir", repo, path, entries:[{name, path, type}]}
 *
 * Allow-list (who may read what), never from the request:
 *   - owner code (ACCESS_CODE): Worker secret OWNER_FILES = JSON array of "owner/repo/" or "owner/repo/prefix/";
 *   - other codes: "files": [...] in their ACCESS_CODES entry; no entry = nothing (owner decision 2026-11-27);
 *   - TODO #51: "files" in the person's entry in the config branch (src/config.js) replaces both (main.js passes it).
 * Token: Worker secret FILE_READ_TOKEN (a read-only PAT), else AGENT_SYSTEM_PAT (the agent system's PAT, owner
 *   decision 2026-11-28; this code only ever sends GET with it, inside the allow-list). Without either the route
 *   answers {error: "file_disabled"}. LOG_REPO_TOKEN is never used here.
 * Limits: text files only, FILE_MAX_BYTES (default 30720 = 30 KB), no "..", no ".github/", 1 GitHub request per call.
 * Hardening (2026-11-28, the read token may cover many repos, so the Worker itself must hold the line):
 *   - default branch only: "ref" is refused (an old commit or another branch could still hold something deleted later);
 *   - a symlink is refused: GitHub answers a symlink with its TARGET, which may lie outside the allowed folder;
 *   - secret-looking names (secret(s), credential(s), password(s), passwd, api key(s), private key(s), .env) are
 *     never served or listed, even inside an allowed folder. Off: FILE_SENSITIVE_CHECK = "off";
 *   - main.js adds its own per-IP limit (FILE_RATE_PER_MIN, 30) and an audit record per read (fileAudit).
 */

export const FILE_EXT_RE = /\.(md|markdown|txt)$/i;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const PATH_RE = /^[A-Za-z0-9_.\/ ()+@,-]{0,400}$/;
/** Names that look like they hold a secret: never served or listed (hardening 2026-11-28). */
// Bug hunt 13 (2026-12-13): + token(s) (tokens.md, github_token.txt, access-token.md were served).
export const SENSITIVE_RE = /(^|[\/._ -])(secrets?|credentials?|passwords?|passwd|api[-_]?keys?|private[-_]?keys?|tokens?|\.env)([\/._ -]|$)/i;
// A name with "<something>.env" as a dotted part (prod.env, prod.env.md, x.env/): SENSITIVE_RE missed these because
// its "." separator is used up before "\.env". "dev-env-setup.md" / "environment.md" stay allowed.
export const DOTENV_RE = /(^|\/)[^\/]*\.env(\.|\/|$)/i;
export function sensitive(env, path) {
  const p = String(path || "");
  return String((env && env.FILE_SENSITIVE_CHECK) || "").toLowerCase() !== "off" && (SENSITIVE_RE.test(p) || DOTENV_RE.test(p));
}
/** FILE_MAX_BYTES: default 30720; invalid or below 1 = default; capped at 1,000,000 (GitHub's contents API sends no
 *  content above 1 MB, so a bigger limit would serve such a file as empty text). Bug hunt 13: "abc" turned the cap off. */
export const FILE_MAX_CAP = 1000000;
export function fileMaxBytes(env) {
  const n = parseInt(String((env && env.FILE_MAX_BYTES) || ""), 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, FILE_MAX_CAP) : 30720;
}

function parseJson(s, want) {
  try {
    const v = JSON.parse(s || "null");
    return want === "array" ? (Array.isArray(v) ? v : null) : v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch (e) {
    return null;
  }
}

/** "owner/repo/prefix/" normalised: no leading slash, ends with "/". Invalid -> "". */
export function normRoot(p) {
  let s = String(p || "").trim().replace(/^\/+/, "");
  if (!s) return "";
  if (!s.endsWith("/")) s += "/";
  const parts = s.split("/");
  if (parts.length < 3 || !REPO_RE.test(parts[0] + "/" + parts[1])) return "";
  if (parts.some((x) => x === "." || x === "..")) return "";
  return s;
}

/** Allowed roots for this code. */
export function fileRoots(env, code) {
  let list = null;
  if (env.ACCESS_CODE && code === env.ACCESS_CODE) list = parseJson(env.OWNER_FILES, "array");
  else {
    const v = (parseJson(env.ACCESS_CODES) || {})[code];
    list = v && typeof v === "object" && Array.isArray(v.files) ? v.files : null;
  }
  return (list || []).map(normRoot).filter(Boolean);
}

/** Path checks that don't depend on the allow-list. -> "" ok, else an error code. */
export function badPath(repo, path) {
  if (!REPO_RE.test(repo || "")) return "bad_repo";
  const p = String(path || "");
  if (!PATH_RE.test(p) || p.startsWith("/") || p.includes("//")) return "bad_path";
  const segs = p.split("/").filter(Boolean);
  if (segs.some((s) => s === "." || s === ".." || s.toLowerCase() === ".github")) return "bad_path";
  return "";
}

/** Is repo/path inside a root? Directories (dir=true) are also allowed when they lead to a root. */
export function allowed(roots, repo, path, dir) {
  const p = String(path || "").replace(/\/+$/, "");
  const full = p ? repo + "/" + p : repo;
  const asDir = full + "/";
  return roots.some((r) => (dir ? asDir.startsWith(r) || r.startsWith(asDir) : full.startsWith(r)));
}

function decodeB64Utf8(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * -> {status, body}. Caller has already checked origin, rate limit and the access code.
 * rootsOverride (TODO #51): the person's "files" from the config branch; null = OWNER_FILES / ACCESS_CODES as before.
 */
export async function fileRequest(env, code, body, rootsOverride) {
  const maxBytes = fileMaxBytes(env);
  const token = env.FILE_READ_TOKEN || env.AGENT_SYSTEM_PAT || "";
  if (!token) return { status: 200, body: { error: "file_disabled" } };
  const roots = Array.isArray(rootsOverride) ? rootsOverride.map(normRoot).filter(Boolean) : fileRoots(env, code);
  const op = body && body.op;
  if (op === "roots") return { status: 200, body: { roots, maxBytes } };
  if (op !== "get") return { status: 400, body: { error: "bad_op" } };
  if (!roots.length) return { status: 403, body: { error: "no_file_access" } };

  const repo = String(body.repo || "");
  const path = String(body.path || "").replace(/\/+$/, "");
  const bad = badPath(repo, path);
  if (bad) return { status: 400, body: { error: bad } };
  // Default branch only: an old commit or another branch could still hold something removed from it later.
  if (body.ref) return { status: 400, body: { error: "bad_ref", hint: "default branch only" } };
  if (sensitive(env, path)) return { status: 403, body: { error: "sensitive_name" } };
  // A directory may be listed if it is inside a root or leads to one; a file must be inside a root.
  if (!allowed(roots, repo, path, true)) return { status: 403, body: { error: "path_not_allowed" } };

  const url = "https://api.github.com/repos/" + repo + "/contents/" + path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  let r;
  try {
    r = await fetch(url, {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "agent-webchat-insert-file",
      },
    });
  } catch (e) {
    return { status: 502, body: { error: "github_unreachable" } };
  }
  if (r.status === 404) return { status: 404, body: { error: "not_found" } };
  if (!r.ok) return { status: 502, body: { error: "github_read_" + r.status } };
  const j = await r.json();

  if (Array.isArray(j)) {
    const entries = j
      .filter((e) => e && (e.type === "dir" || (e.type === "file" && FILE_EXT_RE.test(e.name))))
      .filter((e) => e.name.toLowerCase() !== ".github")
      .filter((e) => !sensitive(env, e.path))
      .filter((e) => allowed(roots, repo, e.path, e.type === "dir"))
      .map((e) => ({ name: e.name, path: e.path, type: e.type, size: e.size }))
      .sort((a, b) => (a.type === b.type ? (a.name < b.name ? -1 : 1) : a.type === "dir" ? -1 : 1))
      .slice(0, 300);
    return { status: 200, body: { type: "dir", repo, path, entries } };
  }
  if (!j || j.type !== "file") return { status: 400, body: { error: "not_a_file" } };
  // A symlink makes GitHub answer with its TARGET (type "file", the target's path and name), which may be anywhere
  // in the repo: only serve exactly the path that was asked for.
  if ((j.path !== undefined && j.path !== path) || (j.name !== undefined && j.name !== path.split("/").pop())) {
    return { status: 403, body: { error: "path_not_allowed" } };
  }
  if (!allowed(roots, repo, path, false)) return { status: 403, body: { error: "path_not_allowed" } };
  if (!FILE_EXT_RE.test(j.name || path)) return { status: 415, body: { error: "not_text", hint: ".md, .markdown or .txt only" } };
  if (!(Number(j.size) <= maxBytes)) return { status: 413, body: { error: "file_too_large", size: j.size, maxBytes } };
  const text = j.encoding === "base64" ? decodeB64Utf8(j.content) : String(j.content || "");
  const sha = String(j.sha || "");
  return {
    status: 200,
    body: { type: "file", repo, path, sha, size: j.size, text, header: "[file: " + repo + "/" + path + "@" + sha.slice(0, 7) + "]" },
  };
}
