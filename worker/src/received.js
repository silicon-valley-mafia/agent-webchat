/**
 * TODO-6 #87: files an AGENT sends back (e.g. a .docx report) are saved to the artifacts pool by the Worker while
 * /log writes the message, instead of logging only the Direct Line link (short-lived, and it carried the access
 * token "?t=..." into git).
 *
 * - Where: <pool repo>/webchat-received/<same path as the log session folder without "logs/">/<NNNN>-<k>-<name>
 *   (NNNN = message number, k = attachment number in that message). Create-only, like everything else.
 * - Which: agent messages only (user uploads are already saved by the page, #70), http(s) links on an allowed
 *   host (default: *.botframework.com; more via Worker var AGENT_FILE_HOSTS, comma list) and inline data: URIs.
 *   Cards stay as JSON in the log.
 * - How big: AGENT_FILE_MAX_MB (people.json "repos": {"agentFilesMaxMB": n}, 0..25, default 2; 0 = never download).
 *   The Worker base64-encodes the bytes itself (~2-4 ms per MB, free plan = 10 ms CPU per request), so it encodes at
 *   most that many MB per /log call; further files wait for the next /log call. A bigger file is logged as
 *   "not saved" with its size (no link token).
 * - The log line (describeAttachment in index.js) then names the repo + path + bytes + SHA-256, never the link.
 */
import { contentsUrl, ghHeaders, exists422 } from "./index.js";
import { artifactsEnabled, safeFileName } from "./artifacts.js";
import { pickArtifactRepo, artifactPool, poolOn } from "./pool.js";

export const DEFAULT_MAX_MB = 2;
export const HARD_MAX_MB = 25;
/** Files saved per message at most (keeps one message inside one /log call's subrequest budget). */
export const MAX_FILES_PER_MESSAGE = 10;

export function agentFileMaxBytes(env) {
  const raw = env && env.AGENT_FILE_MAX_MB;
  if (raw === undefined || raw === null || raw === "") return DEFAULT_MAX_MB * 1048576;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_MAX_MB * 1048576;
  return Math.min(n, HARD_MAX_MB) * 1048576;
}

/** The link without query / fragment (the Direct Line token lives in "?t="), or "" when it is not an http(s) URL. */
export function cleanLink(u) {
  try {
    const x = new URL(String(u || ""));
    if (x.protocol !== "https:" && x.protocol !== "http:") return "";
    return x.origin + x.pathname;
  } catch (e) {
    return "";
  }
}

export function hostAllowed(env, u) {
  let x;
  try {
    x = new URL(String(u || ""));
  } catch (e) {
    return false;
  }
  if (x.protocol !== "https:") return false;
  const h = x.hostname.toLowerCase();
  if (h === "botframework.com" || h.endsWith(".botframework.com")) return true;
  const extra = String((env && env.AGENT_FILE_HOSTS) || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return extra.some((e) => (e.startsWith("*.") ? h.endsWith(e.slice(1)) : h === e));
}

/** Attachments of this message the Worker should try to save (index k is 1-based in the whole list). */
export function savable(att) {
  if (!att || typeof att !== "object") return false;
  const ct = String(att.contentType || "");
  if (ct.startsWith("application/vnd.microsoft.card")) return false;
  const u = String(att.contentUrl || "");
  return u.startsWith("data:") || /^https?:\/\//i.test(u);
}

// ---------- fast base64 (table based: ~2-4 ms per MB, plain btoa over a string is ~8 ms per MB) ----------
const ALPHA = new TextEncoder().encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const PAIR = new Uint16Array(4096);
for (let i = 0; i < 4096; i++) PAIR[i] = ALPHA[i >> 6] | (ALPHA[i & 63] << 8); // two chars, little-endian
export function toBase64(u8) {
  const n = u8.length;
  const full = n - (n % 3);
  const out = new Uint8Array(Math.ceil(n / 3) * 4);
  const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (little) {
    const o16 = new Uint16Array(out.buffer, 0, out.length >> 1);
    let j = 0;
    for (let i = 0; i < full; i += 3) {
      const v = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
      o16[j++] = PAIR[v >> 12];
      o16[j++] = PAIR[v & 4095];
    }
  } else {
    let k = 0;
    for (let i = 0; i < full; i += 3) {
      const v = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
      out[k++] = ALPHA[v >> 18]; out[k++] = ALPHA[(v >> 12) & 63]; out[k++] = ALPHA[(v >> 6) & 63]; out[k++] = ALPHA[v & 63];
    }
  }
  let k = (full / 3) * 4;
  const r = n - full;
  if (r === 1) {
    const v = u8[full] << 16;
    out[k++] = ALPHA[v >> 18]; out[k++] = ALPHA[(v >> 12) & 63]; out[k++] = 61; out[k++] = 61;
  } else if (r === 2) {
    const v = (u8[full] << 16) | (u8[full + 1] << 8);
    out[k++] = ALPHA[v >> 18]; out[k++] = ALPHA[(v >> 12) & 63]; out[k++] = ALPHA[(v >> 6) & 63]; out[k++] = 61;
  }
  return new TextDecoder().decode(out); // base64 is pure ASCII, so UTF-8 (the only encoding every runtime has) is exact
}

async function sha256Hex(u8) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", u8));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fmtMB(n) {
  return (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + " MB";
}

/** Read a response body, stopping (null) as soon as it passes max bytes. */
async function readCapped(res, max) {
  if (!res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    return b.length > max ? null : b;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      try { await reader.cancel(); } catch (e) {}
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** data:[type][;base64],payload -> bytes (or null when malformed). */
export function dataUriBytes(u) {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(String(u || ""));
  if (!m) return null;
  try {
    if (m[2]) {
      const bin = atob(m[3].replace(/\s+/g, ""));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    // Bug hunt 2026-12-13: percent escapes are BYTES (RFC 2397), not UTF-8: decodeURIComponent threw on "%FF"
    // (e.g. a Latin-1 CSV) and the file was logged as "could not be read". Other characters stay UTF-8.
    const s = m[3], out = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "%" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; continue; }
      const cp = s.codePointAt(i);
      if (cp > 0xffff) i++;
      for (const b of new TextEncoder().encode(String.fromCodePoint(cp))) out.push(b);
    }
    return Uint8Array.from(out);
  } catch (e) {
    return null;
  }
}

/** Create-only PUT of base64 content (no sha sent, so an existing path = 422 = already saved). */
// agent review W22 (2026-12-13): errors that will never succeed on retry - one such file must not block the chat's log.
export const PERMANENT_WRITE = /^github_write_(400|404|413|422)$/;

async function putB64(env, repo, token, path, b64, message, budget) {
  const body = JSON.stringify({ message, content: b64 });
  for (let attempt = 0; attempt < 3; attempt++) {
    if (budget.left <= 0) return { error: "budget" };
    budget.left--;
    let r;
    try {
      r = await fetch(contentsUrl(env, path, repo), { method: "PUT", headers: ghHeaders(env, null, token), body });
    } catch (e) {
      return { error: "github_unreachable" };
    }
    if (r.ok) return { created: true };
    if (r.status === 422) return (await exists422(r)) ? { exists: true } : { error: "github_write_422" }; // agent review 2026-12-13
    if (r.status !== 409) return { error: "github_write_" + r.status };
  }
  return { error: "github_conflict" };
}

/** Agent review (c), 2026-12-14: is this path already in the repo? HEAD only (no body); any doubt = false. */
async function alreadySaved(env, repo, token, path, budget) {
  if (budget.left <= 1) return false; // keep room for the PUT
  budget.left--;
  try {
    const r = await fetch(contentsUrl(env, path, repo), { method: "HEAD", headers: ghHeaders(env, null, token) });
    return r.status === 200;
  } catch (e) {
    return false;
  }
}

/** Subrequests one message needs in the worst case (download + PUT per file, + one-time pool size reads). */
export function budgetNeed(env, msg, state) {
  const n = Math.min(MAX_FILES_PER_MESSAGE, (msg.attachments || []).filter(savable).length);
  if (!n) return 0;
  return (state.probe ? 3 : 2) * n + (state.picked || !poolOn(env) ? 0 : artifactPool(env).length); // probe = + HEAD
}

/**
 * Save the savable attachments of one agent message. Returns {infos} (one entry per attachment, aligned with
 * msg.attachments: undefined | {saved:{repo,path,bytes,sha256}} | {notSaved: reason}), or {defer: true} when this
 * call has no CPU / subrequest room left for it (the caller stops and the next /log call continues), or
 * {error} for a retryable GitHub failure (the caller returns 502 so the page tries again).
 * state = {encodedLeft, picked} shared by all messages of one /log call.
 */
export async function saveAgentFiles(env, msg, index, folder, label, budget, state) {
  const atts = msg.attachments || [];
  const infos = atts.map(() => undefined);
  if (!atts.some(savable)) return { infos };
  const max = agentFileMaxBytes(env);
  const enabled = artifactsEnabled(env);
  const token = env.ARTIFACT_REPO_TOKEN || env.LOG_REPO_TOKEN || "";
  let tried = 0;
  for (let k = 0; k < atts.length; k++) {
    const att = atts[k];
    if (!savable(att)) continue;
    if (++tried > MAX_FILES_PER_MESSAGE) { infos[k] = { notSaved: "more than " + MAX_FILES_PER_MESSAGE + " files in one message" }; continue; }
    if (!enabled) { infos[k] = { notSaved: "saving files is off (no artifacts repo configured)" }; continue; }
    if (max === 0) { infos[k] = { notSaved: "saving agent files is switched off (agentFilesMaxMB = 0)" }; continue; }
    const url = String(att.contentUrl);
    let bytes;
    if (url.startsWith("data:")) {
      bytes = dataUriBytes(url);
      if (!bytes) { infos[k] = { notSaved: "inline data could not be read" }; continue; }
      if (bytes.length > max) { infos[k] = { notSaved: "file is " + fmtMB(bytes.length) + ", over the " + fmtMB(max) + " limit for agent files (agentFilesMaxMB)", tooBig: true }; continue; }
    } else {
      // Bug hunt 15 (2026-12-13): an http:// link on an allowed host was refused (right) but logged as "host ... is not
      // on the allowed list" (wrong reason). Say what it is: only https links are downloaded.
      if (/^http:\/\//i.test(url)) { infos[k] = { notSaved: "plain http link (only https links are downloaded)" }; continue; }
      if (!hostAllowed(env, url)) {
        let host = "";
        try { host = new URL(url).hostname; } catch (e) {}
        infos[k] = { notSaved: "link host " + (host || "unknown") + " is not on the allowed list (AGENT_FILE_HOSTS)" };
        continue;
      }
      if (budget.left < 2) return { defer: true };
      budget.left--;
      let res;
      try {
        res = await fetch(url, { headers: { "User-Agent": "agent-webchat-logger" } });
      } catch (e) {
        infos[k] = { notSaved: "download failed (unreachable)" };
        continue;
      }
      if (!res.ok) {
        infos[k] = { notSaved: "download failed (HTTP " + res.status + "; the link may have expired)" };
        continue;
      }
      const len = parseInt(res.headers.get("Content-Length") || "", 10);
      if (len > max) {
        try { await res.body.cancel(); } catch (e) {}
        infos[k] = { notSaved: "file is " + fmtMB(len) + ", over the " + fmtMB(max) + " limit for agent files (agentFilesMaxMB)", tooBig: true };
        continue;
      }
      bytes = await readCapped(res, max);
      if (!bytes) { infos[k] = { notSaved: "file is over the " + fmtMB(max) + " limit for agent files (agentFilesMaxMB)", tooBig: true }; continue; }
    }
    const name = String(index).padStart(4, "0") + "-" + (k + 1) + "-" + safeFileName(att.name || "file");
    const path = "webchat-received/" + folder.replace(/^logs\//, "") + "/" + name;
    // Agent review (c), 2026-12-14: a message whose files add up to more than `max` was deferred FOREVER - every
    // /log call restarted at file 1, encoded it again (PUT 422 = already saved) and ran out of room at file 2.
    // The first agent message of a call is the only one an earlier call can have left half-saved (state.probe):
    // a cheap HEAD per file first; already saved = no encode, no PUT, no CPU allowance used.
    if (state.probe) {
      if (!state.picked && poolOn(env)) budget.left -= artifactPool(env).length; // first pick may read repo sizes
      state.picked = true;
      const p0 = await pickArtifactRepo(env, bytes.length);
      if (!p0.error && (await alreadySaved(env, p0.repo, token, path, budget))) {
        infos[k] = { saved: { repo: p0.repo, path, bytes: bytes.length, sha256: await sha256Hex(bytes) } };
        continue;
      }
    }
    // CPU: encode at most `max` bytes per /log call; a file that doesn't fit waits for the next call
    if (bytes.length > state.encodedLeft && state.encodedLeft < max) return { defer: true };
    state.encodedLeft -= bytes.length;
    if (!state.picked && poolOn(env)) budget.left -= artifactPool(env).length; // first pick may read repo sizes
    state.picked = true;
    const pick = await pickArtifactRepo(env, bytes.length);
    if (pick.error) { infos[k] = { notSaved: "artifacts pool: " + pick.error }; continue; }
    const sha256 = await sha256Hex(bytes);
    const r = await putB64(env, pick.repo, token, path, toBase64(bytes), label + " #" + index + " file " + (k + 1), budget);
    if (r.error === "budget") return { defer: true };
    if (r.error && PERMANENT_WRITE.test(r.error)) { infos[k] = { notSaved: "GitHub refused the file (" + r.error + ")" }; continue; } // W22
    if (r.error) return { error: r.error };
    infos[k] = { saved: { repo: pick.repo, path, bytes: bytes.length, sha256 } };
  }
  return { infos };
}
