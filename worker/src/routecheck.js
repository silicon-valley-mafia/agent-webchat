/**
 * TODO-6 #89 follow-up: route check in the transcript (rules reviewed with the VLSI Coach, 2026-12-03).
 * With "➡ Pass on to Coach" on, the page starts the user's message with a visible "[route: <id>]" line
 * (web/route.js). The agents' ROUTE TAG rule (wi26-vx01-005-agent-configs, SPARK v6 / CONDUCTOR v5) says a relayed
 * reply ends with "answered-by: <agent> | routed: yes"; a failed hand-off says "routing failed: <reason>" +
 * `routed: failed`; an unknown id gets "Unknown route target"; the agent's own id means "drop the line and answer".
 * On 2026-12-01 both agents ignored the tag and answered themselves, and nothing in the logs showed it.
 *
 * READ-ONLY: never changes what an agent receives. For each agent reply in a routed turn (user message starting with
 * the tag, up to the user's next message) it decides:
 *   ok      one of the LAST 4 lines STARTS with "answered-by: … <sep> routed: yes" (sep = | — – ; , or a line break;
 *           "answered by" and markdown ok). Line start + end only: a relayed Coach answer that QUOTES these strings
 *           in its body must not confirm.
 *           2026-12-11 (live false alarms, CONDUCTOR put the trailer FIRST, or before 5 lines of its own notes;
 *           widening reviewed with the Coach): also ok when the trailer is in the FIRST 3 or LAST 10 lines, but there
 *           only (a) if the named agent holds the route id as whole words (e.g. "…Coach" for coach, never "RFAST" for fast), (b) not as a "> " quote or a
 *           "- " / "* " bullet. Fenced ``` blocks are ignored everywhere.
 *   failed  those windows say "routing failed", `routed: failed` or "Unknown route target" (honest, not silent).
 *           Failure wins over a success line in the same windows.
 *   else    "⚠ Route check" line in the message file, or "interim reply" when a reply in the same turn confirmed.
 * Turns routed to the agent's own id are skipped (LOG_AGENT_ID is set per request by main.js from the chat's agent). Coach turns confirmed without the Coach's "Skipped:" footer (the
 * Coach adds it when another agent calls it) get a soft ℹ hint. The /log answer lists closed, unconfirmed turns
 * (routeCheck) so the page can show a banner once.
 */

/** "[route: coach]" at the very start of the user's text (same id rule as the AGENTS registry). */
export const ROUTE_RE = /^\s*\[route:\s*([a-z0-9][a-z0-9_-]{0,31})\s*\]/i;
const M = "[\\s*_`]*"; // markdown emphasis / code marks around the parts
const L = "(?:^|\\n)[\\s*_`>]*"; // must START a line: a string quoted inside a sentence never counts
export const ANSWERED_RE = new RegExp(L + "answered[- ]by:?" + M + "[^\\n|—–;]{1,120}?" + M + "(?:[|—–;,]|\\n)" + M + "routed:?" + M + "yes\\b", "i");
export const FAILED_RE = new RegExp(L + "(?:routing failed|routed:?" + M + "failed|unknown route target)", "i");
// Wider windows (2026-12-11): no "> " quote, no "- " / "+ " / "* " bullet; the agent name is captured for the match.
const LS = "(?:^|\\n)[ \\t]*(?![>+-]|\\*\\s)[*_`]*";
const NAMED_RE = new RegExp(LS + "answered[- ]by:?" + M + "([^\\n|—–;]{1,120}?)" + M + "(?:[|—–;,]|\\n)" + M + "routed:?" + M + "yes\\b", "gi");
const FOOTER_RE = /(^|\n)[\s*_>`]*skipped\s*:/i;

const MAX_SCAN = 20000;
// trailer = last non-empty line; the separator may be a line break; "routing failed: <reason>" + `routed: failed`;
// room for the "For page-cited answers open the Coach directly." note if an agent puts it after the trailer
const TAIL_LINES = 4;
const HEAD_WIDE = 3;
const TAIL_WIDE = 10;

export function routeOf(text) {
  const m = ROUTE_RE.exec(String(text || ""));
  return m ? m[1].toLowerCase() : "";
}

/**
 * Every "text" string in an adaptive card's body (in order), so a card's last lines are its visible last lines.
 * Button rows ("actions") are skipped: they come after the body and would push the trailer out of the window.
 */
function cardTexts(node, out, depth) {
  if (!node || depth > 12 || out.length > 400) return;
  if (Array.isArray(node)) { for (const x of node) cardTexts(x, out, depth + 1); return; }
  if (typeof node !== "object") return;
  for (const k of Object.keys(node)) {
    if (k === "actions" || k === "selectAction") continue;
    const v = node[k];
    if (k === "text" && typeof v === "string") out.push(v);
    else if (v && typeof v === "object") cardTexts(v, out, depth + 1);
  }
}
function replyText(a) {
  const parts = [String((a && a.text) || "")];
  for (const att of (a && a.attachments) || []) {
    if (att && att.content && typeof att.content === "object") cardTexts(att.content, parts, 0);
  }
  const s = parts.filter(Boolean).join("\n");
  return s.length > MAX_SCAN ? s.slice(-MAX_SCAN) : s;
}
/** Non-empty lines outside ``` / ~~~ fences (a pasted log or example never confirms or fails a hand-off). */
function lines(s) {
  const out = [];
  let fence = null;
  for (const l of s.split("\n")) {
    const f = /^\s*(```|~~~)/.exec(l);
    if (f) { fence = fence === f[1] ? null : fence || f[1]; continue; }
    if (!fence && l.trim()) out.push(l);
  }
  return out;
}
const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/**
 * A trailer in text whose agent name holds the route id as WHOLE words, in order ("Studio-VLSI Internship Coach" for
 * coach). Not a substring: "VX-03-RFAST" must not confirm [route: fast] (Coach review 2026-12-11).
 */
function namedOk(text, route) {
  const want = words(route);
  if (!want.length) return false;
  NAMED_RE.lastIndex = 0;
  for (let m; (m = NAMED_RE.exec(text)); ) {
    const name = words(m[1]);
    for (let i = 0; i + want.length <= name.length; i++) if (want.every((w, j) => name[i + j] === w)) return true;
  }
  return false;
}

/**
 * notes[i] for every message: undefined (not part of a routed turn) or
 * { route, turn, ok, failed, turnOk, footer }; turns: [{ route, message, replies, ok, closedBy }].
 * selfId = the id of the agent this chat talks to (its own-id route is "answer yourself", not a hand-off).
 */
export function routeNotes(msgs, isUser, selfId) {
  const notes = new Array(msgs.length);
  const turns = [];
  const self = String(selfId || "").toLowerCase();
  let cur = null;
  for (let i = 0; i < msgs.length; i++) {
    const a = msgs[i];
    if (isUser(a)) {
      if (cur) cur.closedBy = i; // the user's next message ends the routed turn
      const r = routeOf(a.text);
      cur = r && r !== self ? { route: r, turn: i, ok: false, members: [], closedBy: -1 } : null;
      if (cur) turns.push(cur);
      continue;
    }
    if (!cur) continue;
    const full = replyText(a);
    const ls = lines(full);
    const end = ls.slice(-TAIL_LINES).join("\n");
    const head = ls.slice(0, HEAD_WIDE).join("\n");
    const wide = ls.slice(-TAIL_WIDE).join("\n");
    const failed = FAILED_RE.test(head) || FAILED_RE.test(wide); // failure wins
    const ok = !failed && (ANSWERED_RE.test(end) || namedOk(head, cur.route) || namedOk(wide, cur.route));
    if (ok || failed) cur.ok = true;
    notes[i] = { route: cur.route, turn: cur.turn, ok, failed, footer: FOOTER_RE.test(full) };
    cur.members.push(i);
  }
  for (const t of turns) for (const i of t.members) notes[i].turnOk = t.ok;
  return { notes, turns: turns.map((t) => ({ route: t.route, message: t.turn + 1, replies: t.members.length, ok: t.ok, closedBy: t.closedBy })) };
}

/**
 * Turns to report in a /log answer: no confirming reply, at least one reply, and closed by a user message that this
 * /log call wrote (index in [from, to)). Waiting for the next user message avoids flagging a turn whose relayed answer
 * simply hasn't arrived yet; each turn is reported once (the closing message is written once).
 */
export function unconfirmedTurns(turns, from, to) {
  return turns
    .filter((t) => !t.ok && t.replies > 0 && t.closedBy >= from && t.closedBy < to)
    .map((t) => ({ message: t.message, route: t.route, replies: t.replies }));
}

/** Line written into an agent message file ("" = nothing to write). */
export function routeLine(note) {
  if (!note) return "";
  if (note.ok) {
    if (note.route === "coach" && !note.footer) return "> ℹ Route check: confirmed, but the Coach's \"Skipped:\" footer is missing — a hint (not proof) that this may not be the Coach's own answer.";
    return "";
  }
  if (note.failed) return "> ↪ Route check: the agent reported that passing this on to `" + note.route + "` failed.";
  if (note.turnOk) return "> ↪ Route check: interim reply (a later reply in this turn confirms the hand-off).";
  return "> ⚠ Route check: this reply to a `[route: " + note.route + "]` message has no `answered-by: … | routed: yes` line — the agent may have answered itself instead of passing it on.";
}
