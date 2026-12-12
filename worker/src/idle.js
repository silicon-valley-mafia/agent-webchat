/**
 * TODO-6 #195: end conversations that were idle too long (owner 2026-12-12 22:54 IST; default 24 h OK'd 2026-12-13
 * 01:11 IST; precedence and the rest decided by the bridge, see agent-webchat-config docs/TODO-6.md).
 *
 * Idle limit in hours, 0 = never. The most specific setting wins:
 *   1. config/people.json  people.<slug>.idleExpireHours
 *   2. config/people.json  agents.<agent id>.idleExpireHours
 *   3. config/people.json  idleExpireHours  (top level = global)
 *   4. wrangler.toml var IDLE_EXPIRE_HOURS (default 24)
 * The owner code (ACCESS_CODE) never expires unless the owner's OWN people entry sets hours (steps 2-4 skipped).
 * /token and /resume answers carry idleExpireMin (0 = off) so the page can end idle open chats (web/idle.js).
 * /resume of a chat whose newest activity is older than the limit is refused: 410 conversation_idle_expired.
 * Reading the activities fails -> the resume is allowed (fail open: this is about Microsoft's session count, not access).
 */
export const IDLE_MAX_HOURS = 8760; // one year

/** Pure: a valid hours value (0-8760, may be fractional) or undefined. */
export function normHours(v) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= IDLE_MAX_HOURS ? n : undefined;
}

/** Pure: the limit in hours for one chat. o = {person, agent, global, env, owner} (raw values). */
export function idleLimitHours(o) {
  const p = normHours(o && o.person);
  if (p !== undefined) return p;
  if (o && o.owner) return 0;
  for (const v of [o && o.agent, o && o.global, o && o.env]) {
    const h = normHours(v);
    if (h !== undefined) return h;
  }
  return 24;
}

/** Pure: the newest activity time (ms) of a conversation, 0 if none has a timestamp. */
export function lastActivityMs(acts) {
  let last = 0;
  for (const a of Array.isArray(acts) ? acts : []) {
    const t = Date.parse((a && a.timestamp) || "");
    if (t > last) last = t;
  }
  return last;
}

/** Pure: was it idle longer than the limit? limit 0 = never; no activity known = not expired. */
export function idleExpired(lastMs, hours, now = Date.now()) {
  return !!(hours > 0 && lastMs > 0 && now - lastMs > hours * 3600000);
}

/** The limit for this person + agent from the loaded config (cfg = loadConfig() answer). */
export function idleFor(env, cfg, person, agentId, isOwner) {
  const d = (cfg && cfg.data) || {};
  const pe = d.people && person ? d.people[String(person.slug || "").toLowerCase()] : null;
  const ae = d.agents && agentId ? d.agents[agentId] : null;
  return idleLimitHours({
    person: pe ? pe.idleExpireHours : undefined,
    agent: ae ? ae.idleExpireHours : undefined,
    global: d.idleExpireHours,
    env: env && env.IDLE_EXPIRE_HOURS,
    owner: !!isOwner,
  });
}
