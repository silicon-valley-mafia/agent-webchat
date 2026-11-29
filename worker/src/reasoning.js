/**
 * TODO #3 part 3 (owner 2026-11-29 07:48 IST: the reasoning "must not disappear"): show the 💭 reasoning files that
 * POST /thinking writes (<session folder>/thinking/<HHMMSS>-<4 hex>.md) INSIDE the transcripts people read:
 *   - History → View / ⬇ and "Download" in the transcript panel (/transcript),
 *   - ⬇ Download of the open chat and 💾 Save (/export with {thinking: true}).
 * Each reasoning file becomes a quoted block, placed right after the prompt it answered (the last 🧑 message whose
 * time is <= the file's time), i.e. just before the agent's reply:
 *     > 💭 **Reasoning** · 10:00:15
 *     >
 *     > <the reasoning text>
 * The message files and the History message count are unchanged (the reasoning stays in its own sub-folder).
 * Off: Worker var THINKING_IN_TRANSCRIPT = "off". Known limit: a chat that runs past midnight compares clock times
 * only, so reasoning after midnight is placed by time of day.
 * Pure functions only (no imports), so index.js can use them without an import cycle.
 */
const NAME_RE = /^(\d{2})(\d{2})(\d{2})-[0-9a-f]{4}\.md$/;
const HEAD_RE = /^### (🧑|🤖) .* · (\d{2}):(\d{2}):(\d{2})\s*$/u;
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function thinkingInTranscript(env) {
  return String((env && env.THINKING_IN_TRANSCRIPT) || "").toLowerCase() !== "off";
}

/** GraphQL tree entries of a thinking/ folder -> [{name, text}] sorted by name (only <HHMMSS>-<4 hex>.md blobs). */
export function thinkingFiles(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((e) => e && e.type === "blob" && NAME_RE.test(e.name))
    .map((e) => ({ name: e.name, text: (e.object && e.object.text) || "" }))
    .sort(byName);
}

/** The reasoning text of a file: everything after its header table (the first "---" line). */
export function thinkingBody(text) {
  const s = String(text || "").replace(/\r\n?/g, "\n");
  const i = s.indexOf("\n---\n");
  return (i >= 0 ? s.slice(i + 5) : s).trim();
}

export function thinkingBlock(f) {
  const m = NAME_RE.exec(f.name);
  const lines = ["> 💭 **Reasoning** · " + m[1] + ":" + m[2] + ":" + m[3], "> "];
  for (const l of (thinkingBody(f.text) || "(empty)").split("\n")) lines.push("> " + l);
  return lines.join("\n");
}

/** Pure: the transcript Markdown with each reasoning file inserted after the prompt it belongs to. */
export function addThinking(md, files) {
  const list = (files || []).filter((f) => f && NAME_RE.test(f.name)).slice().sort(byName);
  if (!list.length) return md;
  const lines = String(md).split("\n");
  const heads = [];
  lines.forEach((l, i) => {
    const m = HEAD_RE.exec(l);
    if (m) heads.push({ i, user: m[1] === "🧑", t: m[2] + m[3] + m[4] });
  });
  const at = new Map(); // line index -> blocks to insert before that line
  for (const f of list) {
    const t = f.name.slice(0, 6);
    let anchor = -1;
    for (let k = 0; k < heads.length; k++) if (heads[k].user && heads[k].t <= t) anchor = k;
    const pos = anchor < 0 ? (heads.length ? heads[0].i : lines.length) : anchor + 1 < heads.length ? heads[anchor + 1].i : lines.length;
    if (!at.has(pos)) at.set(pos, []);
    at.get(pos).push(thinkingBlock(f));
  }
  const out = [];
  for (let i = 0; i <= lines.length; i++) {
    if (at.has(i)) for (const b of at.get(i)) out.push(b, "");
    if (i < lines.length) out.push(lines[i]);
  }
  return out.join("\n");
}
