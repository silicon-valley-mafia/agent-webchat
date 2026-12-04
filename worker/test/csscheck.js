// TODO #24 queue item 4 (2026-12-04): one CSS brace check for every test (was a copied character loop in the four
// skins26 tests, fooled by a brace inside a quoted string or a comment-like text in a string, and one assert per character).
// Not a CSS parser: it only answers "do the { } pairs match", with the line and column of the first problem.

/** CSS text with comments removed and every quoted string emptied (quotes kept), same length and line breaks. */
export function stripCss(css) {
  let out = "", i = 0;
  const s = String(css);
  while (i < s.length) {
    const c = s[i];
    if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2), stop = end < 0 ? s.length : end + 2;
      out += s.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c && s[j] !== "\n") j += s[j] === "\\" ? 2 : 1;
      const stop = Math.min(j + 1, s.length);
      out += c + s.slice(i + 1, Math.min(j, s.length)).replace(/[^\n]/g, " ") + (s[j] === c ? c : "");
      i = stop;
      continue;
    }
    if (c === "\\") { out += s.slice(i, i + 2).replace(/[^\n]/g, " "); i += 2; continue; }
    out += c;
    i++;
  }
  return out;
}

function where(s, i) {
  const before = s.slice(0, i), line = before.split("\n").length;
  return { line, col: i - before.lastIndexOf("\n") };
}

/** { ok: true } or { ok: false, error, line, col } for the first stray "}", or the first "{" never closed. */
export function cssBraces(css) {
  const s = stripCss(css), open = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{") open.push(i);
    else if (s[i] === "}") {
      if (!open.length) return { ok: false, error: "stray }", ...where(s, i) };
      open.pop();
    }
  }
  if (open.length) return { ok: false, error: "unclosed {", ...where(s, open[0]) };
  return { ok: true };
}

/** For tests: throws with the position when the braces do not match. */
export function assertBalanced(css, name = "css") {
  const r = cssBraces(css);
  if (!r.ok) throw new Error(name + ": " + r.error + " at line " + r.line + ", column " + r.col);
}
