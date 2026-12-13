/**
 * Attached files -> artifact repo (ARTIFACT_REPO, default branch), create-only.
 * Split out of index.js; shares its helpers (imported below, used only at call time).
 */
import { json, createOnly, contentsUrl, ghHeaders, localParts, CONV_RE, agentNum } from "./index.js";
import { pickArtifactRepo, resolvePoolRepo, repoBranch } from "./pool.js"; // TODO #70 (artifacts repo pool)

// ---------- attached files -> artifact repo ----------
// The browser base64-encodes each part and sends the complete GitHub "create file" JSON body.
// The Worker never touches those bytes (the 10 ms CPU limit on the free plan): it checks the
// caller, picks the path itself, and streams the body straight through to GitHub.

/** Cloudflare Free/Pro reject request bodies over 100 MB before the Worker runs. */
export const MAX_BODY = 100000000;
/** Largest raw part whose base64 JSON body still fits under MAX_BODY (~71.5 MiB). */
export const MAX_PART = 3 * Math.floor((MAX_BODY - 8192) / 4);
export const DEFAULT_PART = 70 * 1024 * 1024;
export const MAX_PARTS = 1000; // TODO #5: was 100 (~6.8 GiB at 70 MiB parts); now ~68 GiB
export const UPLOAD_ID_RE = /^(\d{4})(\d{2})(\d{2})-(\d{6})-([a-z0-9]{4})$/;

function artifactRepo(env) {
  return env.ARTIFACT_REPO || "";
}
function artifactToken(env) {
  return env.ARTIFACT_REPO_TOKEN || env.LOG_REPO_TOKEN || "";
}
export function artifactsEnabled(env) {
  return Boolean(artifactRepo(env) && artifactToken(env));
}
export function partBytes(env) {
  const n = parseInt(env.ARTIFACT_PART_BYTES || "", 10);
  return n > 0 ? Math.min(n, MAX_PART) : DEFAULT_PART;
}
function maxArtifactBytes(env) {
  const n = parseInt(env.ARTIFACT_MAX_BYTES || "", 10);
  return n > 0 ? n : Infinity; // TODO #5: "0", "off" or unset = no size cap (was 1 GiB)
}

/** Keeps the extension, drops path separators and odd characters. */
export function safeFileName(name) {
  const s = String(name || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[^A-Za-z0-9._ ()+-]/g, "_")
    .slice(-120)
    // bug hunt 10 (2026-12-13): trimmed AFTER the cut - cutting a long name could start it with "." or a space again
    .replace(/^[.\s]+/, "")
    .replace(/\s+$/, "");
  return s || "file";
}

/** name, or name.part01of03 when split. */
export function partName(base, i, n) {
  if (n === 1) return base;
  const w = Math.max(2, String(n).length);
  return base + ".part" + String(i).padStart(w, "0") + "of" + String(n).padStart(w, "0");
}

export function newUploadId(env, now = Date.now()) {
  const offset = parseInt(env.LOG_TZ_OFFSET_MIN || "330", 10);
  const p = localParts(new Date(now).toISOString(), offset);
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
  return p.date.replace(/-/g, "") + "-" + p.time.replace(/:/g, "") + "-" + rnd;
}

// ---- W5 (owner yes 2026-12-14): signed upload ticket ----
// /artifact begin signs what it allowed (upload id, conversation, person, repo, file name, size, part size, part
// count); every /artifact/put and the manifest must carry that ticket and stay inside it. Before, a put trusted its
// own n / name and any body up to 100 MB, so per-person and global caps could be bypassed. Ticket key: the Worker
// secret UPLOAD_TICKET_KEY, else OWNER_PEPPER, else DIRECTLINE_SECRET (always set), never sent to the page.
// Parts stay under 100 MB (MAX_PART) and go through the contents API: Git LFS is never used.
const TICKET_TTL_MS = 2 * 86400000;
const te = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
function ticketSecret(env) { return env.UPLOAD_TICKET_KEY || env.OWNER_PEPPER || env.DIRECTLINE_SECRET || env.ACCESS_CODE || ""; }
async function ticketMac(env, text) {
  const key = await crypto.subtle.importKey("raw", te.encode("agent-webchat upload ticket\n" + ticketSecret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, te.encode(text)));
}
export async function signTicket(env, t, now = Date.now()) {
  const body = b64u(te.encode(JSON.stringify({ ...t, e: now + TICKET_TTL_MS })));
  return body + "." + b64u(await ticketMac(env, body));
}
/** -> the ticket's fields, or null (bad signature, expired, malformed). */
export async function readTicket(env, ticket, now = Date.now()) {
  if (typeof ticket !== "string" || ticket.length > 2000 || !ticketSecret(env)) return null;
  const [body, mac] = ticket.split(".");
  if (!body || !mac) return null;
  let want, got;
  try { want = await ticketMac(env, body); got = unb64u(mac); } catch (e) { return null; }
  if (got.length !== want.length) return null;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want[i] ^ got[i];
  if (d) return null;
  let t;
  try { t = JSON.parse(new TextDecoder().decode(unb64u(body))); } catch (e) { return null; }
  return t && typeof t === "object" && Number(t.e) > now ? t : null;
}
/** Largest base64 body allowed for part i (1-based) of a ticket. */
export function partLimit(t, i) {
  const bytes = i < t.n ? t.pb : t.z - (t.n - 1) * t.pb;
  return 4 * Math.ceil(Math.max(0, bytes) / 3);
}

/** Upload ids are minted by /artifact begin; accept them for 2 days. */
export function uploadIdOk(env, id, now = Date.now()) {
  const m = typeof id === "string" ? UPLOAD_ID_RE.exec(id) : null;
  if (!m) return false;
  const offset = parseInt(env.LOG_TZ_OFFSET_MIN || "330", 10);
  const t = Date.parse(m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4].slice(0, 2) + ":" + m[4].slice(2, 4) + ":" + m[4].slice(4) + "Z") - offset * 60000;
  return Number.isFinite(t) && Math.abs(now - t) <= 2 * 86400000;
}

/**
 * webchat-uploads/[<agent number>/]<day>/<person>--<conversation>/<HHMMSS>-<rand> (person comes from the access code).
 * The agent number (TODO #20 / #44, same numbers as logs/<N>/) is set when the page names the agent (X-Agent);
 * without it the folder is the old flat one.
 */
export function artifactFolder(person, conversationId, uploadId, num) {
  const m = UPLOAD_ID_RE.exec(uploadId);
  const safe = conversationId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  return "webchat-uploads/" + (num ? num + "/" : "") + m[1] + "-" + m[2] + "-" + m[3] + "/" + person.slug + "--" + safe + "/" + m[4] + "-" + m[5];
}

function fmtBytes(n) {
  return n >= 1048576 ? (n / 1048576).toFixed(2) + " MiB" : n >= 1024 ? (n / 1024).toFixed(1) + " KiB" : n + " B";
}

/** bug hunt 10 (2026-12-13): text going into one MANIFEST table cell / heading - a "|" or a line break in a file
 * name or type broke the table (and a newline could add Markdown lines of its own). */
export function mdCell(v) {
  return String(v == null ? "" : v).replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
}

export function manifestText(person, conversationId, uploadId, folder, f) {
  const out = [
    "# " + mdCell(f.name),
    "",
    "| | |",
    "|---|---|",
    f.source === "agent" ? "| Source | **sent by the agent**, saved by " + mdCell(person.name) + "'s web page (over the Worker's agentFilesMaxMB) |" : "| Uploaded by | " + mdCell(person.name) + " |",
    "| Conversation ID | `" + conversationId + "` |",
    "| Upload ID | `" + uploadId + "` |",
    "| Original name | `" + mdCell(String(f.name).replace(/`/g, "'")) + "` |",
    "| Type | " + mdCell(f.type || "unknown") + " |",
    "| Size | " + f.size + " bytes (" + fmtBytes(f.size) + ") |",
    "| SHA-256 | " + (f.sha256 ? "`" + f.sha256 + "`" : "not computed (file too large to hash in the browser)") + " |",
    "| Parts | " + f.parts.length + " |",
    "",
    "| # | File | Bytes | SHA-256 | Saved |",
    "|---|---|---|---|---|",
  ];
  f.parts.forEach((p, i) => out.push("| " + (i + 1) + " | `" + p.name + "` | " + p.bytes + " | " + (p.sha256 ? "`" + p.sha256 + "`" : "") + " | " + (p.ok ? "yes" : "**NO**") + " |"));
  if (f.parts.length > 1) {
    out.push(
      "",
      "Rebuild the original by joining the parts in order:",
      "",
      "```",
      "# Linux / macOS",
      // bug hunt 17 (2026-12-13): "--" so a file name starting with "-" (safeFileName keeps it) is not read as an option
      "cat -- " + f.parts.map((p) => "'" + p.name + "'").join(" ") + " > '" + f.safeName + "'",
      "# Windows (cmd)",
      "copy /b " + f.parts.map((p) => '"' + p.name + '"').join("+") + ' "' + f.safeName + '"',
      "```"
    );
  }
  return out.join("\n") + "\n";
}

const HEX64 = /^[0-9a-f]{64}$/;

export async function handleArtifact(env, origin, person, body) {
  if (!artifactsEnabled(env)) return json({ enabled: false, reason: "artifacts_disabled" }, 200, origin);
  const id = body.conversationId;
  if (typeof id !== "string" || !CONV_RE.test(id)) return json({ error: "bad_conversation_id" }, 400, origin);
  const size = body.size;
  if (!Number.isInteger(size) || size < 0) return json({ error: "bad_size" }, 400, origin);
  const name = safeFileName(body.name);
  const pb = partBytes(env);
  const n = Math.max(1, Math.ceil(size / pb));

  if (body.op === "begin") {
    if (size > maxArtifactBytes(env) || n > MAX_PARTS) return json({ error: "too_large", max: Number.isFinite(maxArtifactBytes(env)) ? maxArtifactBytes(env) : null, maxParts: MAX_PARTS }, 413, origin);
    // TODO #70: with a pool, the first repo that still has room for this whole file (step D: refuse when none)
    const pick = await pickArtifactRepo(env, size);
    if (pick.error) return json({ error: pick.error, maxMB: pick.maxMB, pool: pick.pool }, 413, origin);
    const uploadId = newUploadId(env);
    const folder = artifactFolder(person, id, uploadId, agentNum(env));
    const names = Array.from({ length: n }, (_, i) => partName(name, i + 1, n));
    const ticket = await signTicket(env, { u: uploadId, c: id, s: person.slug, r: pick.repo, f: name, z: size, pb, n }); // W5
    return json({ enabled: true, repo: pick.repo, uploadId, folder, partBytes: pb, parts: n, names, maxBody: MAX_BODY, ticket }, 200, origin);
  }

  if (body.op === "manifest") {
    if (!uploadIdOk(env, body.uploadId)) return json({ error: "bad_upload_id" }, 400, origin);
    const t = await readTicket(env, body.ticket); // W5: the manifest describes exactly the upload begin allowed
    if (!t) return json({ error: "ticket_required", message: "Reload the page, then upload again." }, 400, origin);
    if (t.u !== body.uploadId || t.c !== id || t.s !== person.slug || t.f !== name || t.z !== size || t.n !== n || (body.repo && t.r !== body.repo)) return json({ error: "ticket_mismatch" }, 403, origin);
    const parts = Array.isArray(body.parts) ? body.parts : null;
    if (!parts || parts.length !== n) return json({ error: "bad_parts" }, 400, origin);
    const clean = parts.map((p, i) => ({
      name: partName(name, i + 1, n),
      bytes: Number.isInteger(p && p.bytes) ? p.bytes : 0,
      sha256: p && HEX64.test(p.sha256) ? p.sha256 : "",
      ok: !!(p && p.ok),
    }));
    const folder = artifactFolder(person, id, body.uploadId, agentNum(env));
    const text = manifestText(person, id, body.uploadId, folder, {
      name: String(body.name || name).slice(0, 200),
      safeName: name,
      type: String(body.type || "").slice(0, 100),
      size,
      sha256: HEX64.test(body.sha256) ? body.sha256 : "",
      parts: clean,
      source: body.source === "agent" ? "agent" : "", // #87 part 3
    });
    const repo = resolvePoolRepo(env, typeof body.repo === "string" ? body.repo : ""); // TODO #70: the repo begin chose
    if (!repo) return json({ error: "bad_repo" }, 400, origin);
    const target = { repo, token: artifactToken(env) };
    // TODO #24: a "Retry save" re-sends the parts (an existing part = saved) and writes MANIFEST.retry<N>.md, because
    // MANIFEST.md is create-only and already lists the parts that failed the first time.
    const attempt = Number.isInteger(body.attempt) && body.attempt > 0 && body.attempt < 100 ? body.attempt : 0;
    const mname = attempt ? "MANIFEST.retry" + attempt + ".md" : "MANIFEST.md";
    const r = await createOnly(env, folder + "/" + mname, text, "webchat upload (" + person.slug + "): " + name + " manifest" + (attempt ? " (retry " + attempt + ")" : ""), { left: 3 }, target);
    if (r.error) return json({ error: r.error }, 502, origin);
    return json({ ok: true, path: folder + "/" + mname, repo }, 200, origin);
  }
  return json({ error: "bad_op" }, 400, origin);
}

/**
 * POST /artifact/put?conversationId&uploadId&name&i&n  body = the part as raw base64 (text/plain), streamed through.
 * W3 (agent review 2026-12-13): the Worker wraps it as {"content":"<body>", <its own keys>}. GitHub keeps the LAST of
 * duplicate keys (checked live, mcp-tool-sandbox run 49145030048), so whatever a code holder smuggles into the body
 * ("sha", "branch", "committer", "author", "message") is overridden: message/branch/identity are the Worker's, and
 * "sha": null makes GitHub refuse to replace an existing file (422 "nil is not a string") - create-only, as before.
 * No parsing or scanning of the body: up to 100 MB on 10 ms of CPU stays a native pipe.
 */
export const PUT_IDENTITY = { name: "agent-webchat", email: "agent-webchat@users.noreply.github.com" };
export function putEnvelope(message, branch) {
  const tail = JSON.stringify({ message, branch, sha: null, committer: PUT_IDENTITY, author: PUT_IDENTITY });
  return { head: '{"content":"', tail: '",' + tail.slice(1) };
}
async function pipeWrapped(src, writable, head, tail) {
  try {
    const w = writable.getWriter();
    await w.write(head);
    w.releaseLock();
    await src.pipeTo(writable, { preventClose: true });
    const w2 = writable.getWriter();
    await w2.write(tail);
    await w2.close();
  } catch (e) {
    try { await writable.abort(e); } catch (e2) {}
  }
}

export async function handleArtifactPut(request, env, origin, person, url) {
  if (!artifactsEnabled(env)) return json({ error: "artifacts_disabled" }, 400, origin);
  const q = url.searchParams;
  const id = q.get("conversationId") || "";
  const uploadId = q.get("uploadId") || "";
  const i = parseInt(q.get("i") || "", 10);
  const n = parseInt(q.get("n") || "", 10);
  if (!CONV_RE.test(id)) return json({ error: "bad_conversation_id" }, 400, origin);
  if (!uploadIdOk(env, uploadId)) return json({ error: "bad_upload_id" }, 400, origin);
  if (!(n >= 1 && n <= MAX_PARTS && i >= 1 && i <= n)) return json({ error: "bad_part" }, 400, origin);
  // W5: the put must stay inside what /artifact begin signed
  const t = await readTicket(env, q.get("ticket") || "");
  if (!t) return json({ error: "ticket_required", message: "Reload the page, then upload again." }, 400, origin);
  const fname0 = safeFileName(q.get("name"));
  if (t.u !== uploadId || t.c !== id || t.s !== person.slug || t.f !== fname0 || t.n !== n || t.r !== (q.get("repo") || t.r)) return json({ error: "ticket_mismatch" }, 403, origin);
  const ctype = request.headers.get("Content-Type") || "";
  // W3: the old JSON body (a page from before the fix) is refused, not passed through
  if (/application\/json/i.test(ctype)) return json({ error: "old_page", message: "Reload the page, then upload again." }, 415, origin);
  if (!/^text\/plain/i.test(ctype)) return json({ error: "bad_content_type" }, 415, origin);
  const len = parseInt(request.headers.get("Content-Length") || "", 10);
  if (!(len > 0)) return json({ error: "length_required" }, 411, origin);
  if (len > MAX_BODY) return json({ error: "too_large", max: MAX_BODY }, 413, origin);
  if (len > partLimit(t, i)) return json({ error: "too_large_for_ticket", max: partLimit(t, i) }, 413, origin); // W5
  if (!request.body) return json({ error: "empty_body" }, 400, origin);

  const repo = resolvePoolRepo(env, t.r); // TODO #70: only repos of the pool; W5: the repo begin picked
  if (!repo) return json({ error: "bad_repo" }, 400, origin);
  const fname = safeFileName(q.get("name"));
  const path = artifactFolder(person, id, uploadId, agentNum(env)) + "/" + partName(fname, i, n);
  const branch = await repoBranch(env, repo, artifactToken(env));
  const env2 = putEnvelope("webchat upload (" + person.slug + "): " + fname + (n > 1 ? " part " + i + "/" + n : ""), branch);
  const enc = new TextEncoder();
  const head = enc.encode(env2.head), tail = enc.encode(env2.tail);
  const total = head.length + len + tail.length;
  // FixedLengthStream keeps Content-Length on the way out; piping is native, so no Worker CPU per byte
  const ts = typeof FixedLengthStream === "function" ? new FixedLengthStream(total) : new TransformStream();
  pipeWrapped(request.body, ts.writable, head, tail);
  const body = ts.readable;
  let r;
  try {
    r = await fetch(contentsUrl(env, path, repo), {
      method: "PUT",
      headers: { ...ghHeaders(env, null, artifactToken(env)), "Content-Length": String(total) },
      body,
      duplex: "half",
    });
  } catch (e) {
    return json({ error: "github_unreachable", retry: true }, 502, origin);
  }
  if (r.ok) return json({ ok: true, created: true, path, repo }, 200, origin);
  let msg = "";
  try {
    msg = String(((await r.json()) || {}).message || "");
  } catch (e) {}
  // create-only: "sha": null, so an existing path comes back as 422 about properties/sha
  if (r.status === 422 && /sha/i.test(msg)) return json({ ok: true, exists: true, path, repo }, 200, origin);
  if (r.status === 409 || r.status >= 500) return json({ error: "github_write_" + r.status, retry: true }, 503, origin);
  return json({ error: "github_write_" + r.status, detail: msg.slice(0, 200) }, 502, origin);
}
