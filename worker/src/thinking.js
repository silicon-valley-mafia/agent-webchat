/**
 * TODO #3 (owner 2026-11-29 07:48 IST: "i dont want it to disappear, hope it is also logged along"):
 * the reasoning text an agent streams (informative typing; Anthropic and, seen 2026-12-13, GPT models) is NOT in the Direct Line transcript the Worker
 * reads for /log (typing activities are not stored), so the page sends it here once per reply.
 *
 * POST /thinking {conversationId, text, updates?, streams?, startedAt?, endedAt?, complete?}  (+ X-Agent like /log)
 * -> ONE create-only file in the chat's own log folder (the folder /log and 💾 Save use, found through /export, so the
 *    #49 ownership check and the agent allow-list apply):
 *      logs/<N>/<day>/<HHMM>-<person>--<conversation>/thinking/<HHMMSS>-<4 hex>.md
 *    The sub-folder keeps it out of the transcript join and the History message count (both only read NNNN-*.md files
 *    directly in the session folder).
 * Limits: 20000 characters; THINKING_RATE_PER_MIN (default 30) per IP. Off: THINKING_LOG = "off" (or no logs repo).
 */
import worker, { identify, rateLimited, json, createOnly, localParts, CONV_RE, clientKey, badCode, guessBlocked, GUESS_BLOCKED } from "./index.js";
import { loadConfig } from "./config.js";
import { personRules, allowedAgents, pickAgent } from "./main.js";

export const THINKING_MAX = 20000;

export function thinkingOn(env) {
  return String((env && env.THINKING_LOG) || "").toLowerCase() !== "off" && Boolean(env && env.LOG_REPO && env.LOG_REPO_TOKEN);
}

const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
function okIso(v, now) {
  if (typeof v !== "string" || !ISO_RE.test(v)) return "";
  const t = Date.parse(v);
  return Number.isFinite(t) && Math.abs(now - t) <= 2 * 86400000 ? new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z") : "";
}
const int = (v) => (Number.isInteger(v) && v >= 0 && v < 1e6 ? v : 0);

/** Pure: the cleaned request, or {error}. */
export function thinkingInput(body, now = Date.now()) {
  const b = body && typeof body === "object" ? body : {};
  if (typeof b.conversationId !== "string" || !CONV_RE.test(b.conversationId)) return { error: "bad_conversation_id" };
  const text = typeof b.text === "string" ? b.text.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) return { error: "empty" };
  if (text.length > THINKING_MAX) return { error: "too_long", max: THINKING_MAX };
  const endedAt = okIso(b.endedAt, now) || new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    conversationId: b.conversationId,
    text,
    updates: int(b.updates),
    streams: int(b.streams),
    startedAt: okIso(b.startedAt, now),
    endedAt,
    complete: b.complete !== false,
  };
}

/** Pure: the file path inside the session folder. */
export function thinkingPath(folder, endedAt, offMin, rand) {
  return folder + "/thinking/" + localParts(endedAt, offMin).time.replace(/:/g, "") + "-" + rand + ".md";
}

/** Pure: the file text. */
export function thinkingText(person, agent, f, offMin) {
  const zone = offMin === 330 ? "IST" : "local";
  const t = (iso) => (iso ? localParts(iso, offMin).date + " " + localParts(iso, offMin).time + " " + zone : "-");
  return [
    "# 💭 Reasoning · " + (agent.name || agent.id || "Agent") + " · " + t(f.endedAt),
    "",
    "| | |",
    "|---|---|",
    "| Person | " + String(person.name || person.slug).replace(/[|\r\n`]/g, " ") + " |",
    "| Agent | " + (agent.name || "") + (agent.id ? " (`" + agent.id + "`)" : "") + " |",
    "| Conversation | `" + f.conversationId + "` |",
    "| Started | " + t(f.startedAt) + " |",
    "| Ended | " + t(f.endedAt) + (f.complete ? "" : " (no reply seen: the next prompt was sent first)") + " |",
    "| Updates / streams | " + f.updates + " / " + f.streams + " |",
    "",
    "Written by the web page: the reasoning (informative typing) the agent streamed before its reply. It is not part",
    "of the Direct Line transcript, so the numbered message files don't contain it.",
    "",
    "---",
    "",
    f.text,
    "",
  ].join("\n");
}

function originOf(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  return allowed.includes(origin) ? origin : "";
}

/** POST /thinking (main.js routes it; env = the request's config-applied env, registry = agentRegistry(env)). */
export async function handleThinking(request, env, ctx, registry, now = Date.now()) {
  const origin = originOf(request, env);
  if (!origin) return json({ error: "origin_not_allowed" }, 403, null);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  if (!registry.length) return json({ error: "server_not_configured" }, 500, origin);
  const ip = clientKey(request, env);
  if (rateLimited("api:" + ip, parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10))) return json({ error: "rate_limited" }, 429, origin);
  const code = request.headers.get("X-Access-Code") || "";
  if (guessBlocked(env, ip)) return json(GUESS_BLOCKED, 429, origin); // W6
  const person = await identify(env, code);
  if (!person) {
    badCode(env, ip); // W6
    return json({ error: "bad_access_code" }, 401, origin);
  }
  if (!thinkingOn(env)) return json({ logged: false, error: "thinking_log_disabled" }, 400, origin);
  if (rateLimited("think:" + ip, parseInt(env.THINKING_RATE_PER_MIN || "30", 10))) return json({ logged: false, error: "rate_limited" }, 429, origin);
  const cfg = env.__awConfig || (await loadConfig(env));
  if (cfg.error && !person.admin) return json({ error: "config_unavailable" }, 503, origin);
  const rules = personRules(env, code, person, cfg);
  const pick = pickAgent(registry, allowedAgents(registry, rules), rules, (request.headers.get("X-Agent") || "").trim());
  if (pick.error) return json({ error: pick.error }, pick.status, origin);
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch (e) {
    body = {};
  }
  const f = thinkingInput(body, now);
  if (f.error) return json({ logged: false, error: f.error, max: f.max }, f.error === "too_long" ? 413 : 400, origin);
  // The chat's folder exactly as /log names it: ask /export (same agent secret, same ownership check).
  const a = pick.agent;
  const agentEnv = { ...env, DIRECTLINE_SECRET: a.secret, LOG_AGENT_NUM: String(a.num), LOG_AGENT_ID: a.id, LOG_AGENT_NAME: a.name };
  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  const exp = await worker.fetch(new Request(new URL("/export", request.url).toString(), { method: "POST", headers, body: JSON.stringify({ conversationId: f.conversationId }) }), agentEnv, ctx);
  if (!exp.ok) return exp; // 403 not_owner, 502 directline_error, ...
  const j = await exp.json().catch(() => null);
  if (!j || typeof j.folder !== "string" || !/^logs\//.test(j.folder)) return json({ logged: false, error: "no_folder" }, 502, origin);
  const off = parseInt(env.LOG_TZ_OFFSET_MIN || "330", 10);
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(2)), (x) => x.toString(16).padStart(2, "0")).join("");
  const path = thinkingPath(j.folder, f.endedAt, off, rand);
  const r = await createOnly(env, path, thinkingText(person, a, f, off), "thinking(" + person.slug + "): " + j.folder.slice(5), { left: 3 });
  if (r.error) return json({ logged: false, error: r.error }, 502, origin);
  if (r.exists) return json({ logged: false, error: "try_again" }, 409, origin);
  return json({ logged: true, path, repo: env.LOG_REPO }, 200, origin);
}
