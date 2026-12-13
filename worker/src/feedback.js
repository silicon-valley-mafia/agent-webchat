/**
 * TODO #69: 💬 Feedback (owner request 2026-11-29 07:12 IST).
 *
 * POST /feedback {text, kind?, agent?, conversationId?, page?}  (any valid access code, readOnly included)
 * Each feedback is ONE new file = ONE commit in the logs repo (create-only, never updated), sorted by person:
 *   feedback/<person slug>/<YYYY-MM-DD>/<HHMMSS>-<kind>-<4 hex>.md
 * The file says who (name + slug from the access code, never the code), when, which agent / conversation (optional,
 * the page offers it) and the text. No IP address. kind = bug | idea | question | other.
 * Limits: FEEDBACK_MAX characters; FEEDBACK_RATE_PER_MIN (default 5) per IP on top of the API limit.
 * Off: FEEDBACK = "off" in wrangler.toml (also off without LOG_REPO / LOG_REPO_TOKEN) -> {saved:false, error}.
 */
import { identify, rateLimited, json, createOnly, localParts, CONV_RE, clientKey, badCode, guessBlocked, GUESS_BLOCKED } from "./index.js";

export const FEEDBACK_KINDS = ["bug", "idea", "question", "other"];
export const FEEDBACK_MAX = 8000;
const AGENT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function feedbackOn(env) {
  return String((env && env.FEEDBACK) || "").toLowerCase() !== "off" && Boolean(env && env.LOG_REPO && env.LOG_REPO_TOKEN);
}

/** Pure: where one feedback goes. iso = UTC time, offMin = LOG_TZ_OFFSET_MIN, rand = 4 hex characters. */
export function feedbackPath(slug, kind, iso, offMin, rand) {
  const t = localParts(iso, offMin);
  return "feedback/" + slug + "/" + t.date + "/" + t.time.replace(/:/g, "") + "-" + kind + "-" + rand + ".md";
}

const one = (v, n) => String(v == null ? "" : v).replace(/[\r\n|`]/g, " ").trim().slice(0, n);

/** Pure: the file text. f = {kind, text, agent?, conversationId?, page?}. */
export function feedbackText(person, f, iso, offMin) {
  const t = localParts(iso, offMin);
  const zone = offMin === 330 ? "IST" : "local";
  const rows = [
    "# Feedback · " + f.kind + " · " + t.date + " " + t.time + " " + zone,
    "",
    "| | |",
    "|---|---|",
    "| From | " + one(person.name || person.slug, 60) + " (`" + one(person.slug, 24) + "`) |",
    "| Kind | " + f.kind + " |",
    "| Time | " + t.date + " " + t.time + " " + zone + " (" + iso + ") |",
  ];
  if (f.agent) rows.push("| Agent | `" + f.agent + "` |");
  if (f.conversationId) rows.push("| Conversation | `" + f.conversationId + "` |");
  if (f.page) rows.push("| Page | " + f.page + " |");
  rows.push("", "---", "", f.text, "");
  return rows.join("\n");
}

/** Pure: the cleaned request, or {error}. */
export function feedbackInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const text = typeof b.text === "string" ? b.text.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) return { error: "empty" };
  if (text.length > FEEDBACK_MAX) return { error: "too_long", max: FEEDBACK_MAX };
  return {
    text,
    kind: FEEDBACK_KINDS.indexOf(b.kind) >= 0 ? b.kind : "other",
    agent: typeof b.agent === "string" && AGENT_RE.test(b.agent) ? b.agent : "",
    conversationId: typeof b.conversationId === "string" && CONV_RE.test(b.conversationId) ? b.conversationId : "",
    page: b.page === "group" ? "group chat" : b.page === "main" ? "main chat" : "",
  };
}

/** POST /feedback (main.js routes it with the request's allowed origin or ""). */
export async function handleFeedback(request, env, origin, now = Date.now()) {
  if (!origin) return json({ error: "origin_not_allowed" }, 403, null);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);
  const ip = clientKey(request, env);
  if (rateLimited("api:" + ip, parseInt(env.API_RATE_LIMIT_PER_MIN || "60", 10))) return json({ error: "rate_limited" }, 429, origin);
  if (guessBlocked(env, ip)) return json(GUESS_BLOCKED, 429, origin); // W6
  const person = await identify(env, request.headers.get("X-Access-Code") || "");
  if (!person) {
    badCode(env, ip); // W6
    return json({ error: "bad_access_code" }, 401, origin);
  }
  if (!feedbackOn(env)) return json({ saved: false, error: "feedback_disabled" }, 400, origin);
  if (rateLimited("fb:" + ip, parseInt(env.FEEDBACK_RATE_PER_MIN || "5", 10))) return json({ saved: false, error: "rate_limited" }, 429, origin);
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch (e) {
    body = {};
  }
  const f = feedbackInput(body);
  if (f.error) return json({ saved: false, error: f.error, max: f.max }, f.error === "too_long" ? 413 : 400, origin);
  const iso = new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
  const off = parseInt(env.LOG_TZ_OFFSET_MIN || "330", 10);
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(2)), (x) => x.toString(16).padStart(2, "0")).join("");
  const path = feedbackPath(person.slug, f.kind, iso, off, rand);
  const r = await createOnly(env, path, feedbackText(person, f, iso, off), "feedback(" + person.slug + "): " + f.kind, { left: 3 });
  if (r.error) return json({ saved: false, error: r.error }, 502, origin);
  if (r.exists) return json({ saved: false, error: "try_again" }, 409, origin); // same second + same 4 hex: send again
  return json({ saved: true, path, repo: env.LOG_REPO }, 200, origin);
}
