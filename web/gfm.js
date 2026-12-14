/* agent-webchat: GitHub-style Markdown (TODO #56) + copy button on code blocks (TODO #58).
 *
 * (a) Agent replies: Web Chat already turns them into HTML (its own markdown-it, sanitised); gfm.css gives them the
 *     GitHub look (tables with borders and zebra rows, code blocks, blockquote bar, headings with a rule).
 * (b) Your prompts: Web Chat shows them as plain text. Here each prompt bubble is rendered with the small GFM renderer
 *     below (tables, task lists, strikethrough, autolinks, nested lists, code fences) in a blue-tinted theme.
 *     The original text stays in the bubble (hidden), so Web Chat / React keep working; Copy / Reuse (#50) copy
 *     the raw Markdown you typed (bubble.__awRaw), not the HTML. A #51 session header block becomes a small fold,
 *     a #37b "[route: coach]" line a small chip.
 * (c) Group chat (#43): every agent column gets its own background tint (gfm.css, by column number).
 * (d) #58: every <pre> block in replies, prompts and the History panel gets a Copy button (copies the raw text).
 * (e) History / transcript panel: AgentMarkdown.renderMarkdown is replaced by the same renderer (load order:
 *     markdown.js, gfm.js, app.js), so History looks like the chat.
 * Safety: everything is HTML-escaped first; raw HTML in Markdown is shown as text; links only http(s) / mailto;
 * images are shown as links (no outside image loads).
 * (f) GitHub extras: code colours (highlight.js 11, served from web/vendor/, loaded only when a code block with a
 *     language appears; GitHub's light / dark colours in gfm.css; blocks without a language stay plain, like GitHub),
 *     alert boxes ("> [!NOTE]", TIP, IMPORTANT, WARNING, CAUTION), task-list checkboxes in agent replies, and common
 *     emoji shortcodes (:rocket:) in prompts and History.
 * (g) #24-queue item 6 (2026-12-04): Mermaid diagrams (```mermaid fences, in replies, prompts and History; mermaid 11
 *     from jsDelivr, pinned + SRI, loaded only when a diagram appears, securityLevel "strict"; a Code / Diagram button
 *     flips between the two; a diagram that fails to parse stays as code), maths (KaTeX 0.16 from jsDelivr, pinned +
 *     SRI, loaded on first use): prompts and History take $$...$$ and \[...\] blocks, \(...\), $$...$$ and $...$ inline
 *     (GitHub's $ rules: "$5 and $10" stays text); agent replies: Web Chat 4.19.x renders $$ / \( / \[ itself, and
 *     a $...$ left as plain text in a reply is rendered here (older Web Chat builds drop the backslashes of \( \[
 *     before this file sees them - nothing can bring those back), and footnotes ([^1] ... "[^1]: text") in prompts
 *     and History (Web Chat 4.19.x does them in replies; gfm.css styles both).
 * Off switches (web/config.js): gfmMarkdown: false (all of it), userMarkdown: false (plain prompts),
 * agentColors: false (no group tints), codeCopyButtons: false, codeHighlight: false, mermaid: false, math: false,
 * mathDollar: false (only $$ / \( / \[ count as maths, single $ stays text), footnotes: false.
 * Console: AgentGfm.render("**hi**"), AgentGfm.scan().
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};

  /* ---------- pure renderer (tested in worker/test/gfm.test.js) ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function safeUrl(u) {
    u = String(u || "").trim();
    if (/^www\./i.test(u)) u = "https://" + u;
    return /^(https?:\/\/|mailto:)/i.test(u) ? u : null;
  }
  function anchor(url, html, title) {
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer nofollow"' + (title ? ' title="' + esc(title) + '"' : "") + ">" + html + "</a>";
  }

  /** Common GitHub emoji shortcodes (:rocket: -> 🚀). Unknown codes stay as typed. */
  var EMOJI = {
    "+1": "👍", "-1": "👎", thumbsup: "👍", thumbsdown: "👎", smile: "😄", grin: "😁", joy: "😂", laughing: "😆", wink: "😉",
    slightly_smiling_face: "🙂", thinking: "🤔", heart: "❤️", tada: "🎉", rocket: "🚀", fire: "🔥", eyes: "👀", sparkles: "✨",
    star: "⭐", zap: "⚡", bug: "🐛", bulb: "💡", memo: "📝", pencil2: "✏️", art: "🎨", wrench: "🔧", hammer: "🔨",
    package: "📦", books: "📚", book: "📖", calendar: "📅", clipboard: "📋", pushpin: "📌", link: "🔗", lock: "🔒", unlock: "🔓",
    key: "🔑", construction: "🚧", hourglass: "⌛", hourglass_flowing_sand: "⏳", warning: "⚠️", white_check_mark: "✅",
    heavy_check_mark: "✔️", ballot_box_with_check: "☑️", x: "❌", no_entry: "⛔", question: "❓", exclamation: "❗",
    information_source: "ℹ️", recycle: "♻️", chart_with_upwards_trend: "📈", chart_with_downwards_trend: "📉", bar_chart: "📊",
    ok_hand: "👌", wave: "👋", pray: "🙏", clap: "👏", muscle: "💪", "100": "💯", coffee: "☕", gear: "⚙️", mag: "🔍",
    point_right: "👉", arrow_right: "➡️", arrow_left: "⬅️", arrow_up: "⬆️", arrow_down: "⬇️", new: "🆕", boom: "💥",
    hammer_and_wrench: "🛠️", test_tube: "🧪", robot: "🤖", computer: "💻", floppy_disk: "💾", file_folder: "📁", inbox_tray: "📥",
    outbox_tray: "📤", email: "📧", bell: "🔔", speech_balloon: "💬", red_circle: "🔴", green_circle: "🟢", yellow_circle: "🟡",
    large_blue_circle: "🔵", white_circle: "⚪", black_circle: "⚫", rotating_light: "🚨", stop_sign: "🛑", heavy_plus_sign: "➕",
    heavy_minus_sign: "➖", lipstick: "💄", truck: "🚚", globe_with_meridians: "🌐", triangular_flag_on_post: "🚩"
  };
  /** GitHub alert blocks: "> [!NOTE]" ... (title shown with GitHub's wording). */
  var ALERTS = { note: "\u24d8 Note", tip: "\uD83D\uDCA1 Tip", important: "\u2757 Important", warning: "\u26a0\ufe0f Warning", caution: "\u26d4 Caution" };
  var ALERT_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i;

  /** $...$ like GitHub: no space just inside the $, no digit / word right after the closing $, not $$. */
  var DOLLAR_RE = /(^|[^\\$\w])\$(?=[^\s$])((?:\\\$|[^$\n])*?[^\s\\$])\$(?![\w$])/g;
  /** A maths placeholder: the TeX stays readable as text until KaTeX turns it into maths (renderMaths). */
  function mathHtml(tex, display) {
    tex = String(tex).trim();
    return display ? '<div class="aw-math aw-math-d" data-tex="' + esc(tex) + '">' + esc("$$" + tex + "$$") + "</div>"
      : '<span class="aw-math" data-tex="' + esc(tex) + '">' + esc("$" + tex + "$") + "</span>";
  }
  var fnCtx = null, fnSeq = 0;

  /** Inline Markdown -> HTML. opts.breaks (default true): a single newline is a line break, like GitHub comments. */
  function inline(src, opts) {
    // Agent review 2026-12-13 W1 / W4: a nested call (link text) shares the outer list of held pieces, so a code span
    // held outside still shows inside the link text (it used to show as a bare number), and every held piece keeps
    // the text it came from (raw), so a URL, title or alt text never gets HTML pasted into an attribute.
    var keep = opts && opts.keep ? opts.keep : [], raws = opts && opts.raws ? opts.raws : [];
    function hold(html, raw) { keep.push(html); raws.push(raw); return "\u0001" + (keep.length - 1) + "\u0002"; }
    function unhold(t) {
      t = t == null ? t : String(t);
      for (var g = 0; g < 50 && t && t.indexOf("\u0001") >= 0; g++) {
        t = t.replace(/\u0001(\d+)\u0002/g, function (m, n) { return raws[+n] == null ? "" : raws[+n]; });
      }
      return t == null ? t : t.replace(/[\u0001\u0002]/g, "");
    }
    var s = String(src == null ? "" : src);
    if (!(opts && opts.keep)) s = s.replace(/[\u0001\u0002]/g, "");
    // code spans first: nothing inside them is Markdown
    s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, function (m, ticks, code) {
      code = code.replace(/\n/g, " ");
      if (/^ [\s\S]* $/.test(code) && /\S/.test(code)) code = code.slice(1, -1);
      return hold("<code>" + esc(code) + "</code>", m);
    });
    // maths before backslash escapes (\( would become "("): \(..\), $$..$$, $..$ (GitHub's rules) -> placeholder for KaTeX
    if (cfg.math !== false) {
      s = s.replace(/\\\(([\s\S]+?)\\\)/g, function (m, tex) { return hold(mathHtml(tex, false), m); });
      s = s.replace(/\$\$(?=\S)([^$]*?\S)\$\$/g, function (m, tex) { return hold(mathHtml(tex, false), m); });
      if (cfg.mathDollar !== false) s = s.replace(DOLLAR_RE, function (m, pre, tex) { return pre + hold(mathHtml(tex, false), m.slice(pre.length)); });
    }
    // footnote references [^label] (only labels that have a definition, like GitHub)
    if (fnCtx) {
      s = s.replace(/\[\^([^\]\s]{1,40})\]/g, function (m, label) {
        var k = label.toLowerCase(), f = fnCtx.defs[k];
        if (!f) return m;
        if (!f.n) { f.n = ++fnCtx.count; fnCtx.order.push(k); }
        f.refs++;
        var id = fnCtx.prefix + f.n;
        return hold('<sup class="aw-fnref"><a href="#' + id + '" id="' + id + "-r" + f.refs + '" data-footnote-ref>' + f.n + "</a></sup>", m);
      });
    }
    // backslash escapes and hard line breaks written as "\" at the end of a line
    s = s.replace(/\\\n/g, function (m) { return hold("<br>", m); });
    s = s.replace(/\\([!-\/:-@\[-`{-~])/g, function (m, c) { return hold(esc(c), c); });
    // <https://...> autolinks
    s = s.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, function (m, u) { return hold(anchor(u, esc(u)), m); });
    // images: shown as a link, never loaded
    s = replaceLinks(s, true, function (m, alt, u, t) {
      var url = safeUrl(unhold(u));
      var label = "\uD83D\uDDBC " + esc(unhold(alt) || "image");
      return hold(url ? anchor(url, label, unhold(t)) : label, m);
    });
    // [text](url "title")
    s = replaceLinks(s, false, function (m, text, u, t) {
      var url = safeUrl(unhold(u)), inner = inline(text, { breaks: false, nolinks: true, keep: keep, raws: raws });
      return hold(url ? anchor(url, inner, unhold(t)) : inner, m);
    });
    // bare URLs (GFM autolink extension)
    if (!(opts && opts.nolinks)) {
      s = s.replace(/(^|[\s(*_~])((?:https?:\/\/|www\.)[^\s<]*[^\s<.,:;"')\]!?*_~])/gi, function (m, pre, u) {
        var raw = unhold(u);
        return pre + hold(u === raw ? anchor(safeUrl(u), esc(u)) : anchor(safeUrl(raw), esc(raw)), u);
      });
    }
    s = esc(s);
    s = s.replace(/:([a-z0-9_+-]{1,40}):/g, function (m, k) { return EMOJI.hasOwnProperty(k) ? EMOJI[k] : m; });
    s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1<strong>$2</strong>")
      .replace(/(^|[^*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/(^|[^*])\*([^\s*])\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/(^|[^\w])_(?=[^\s_])([^_\n]*?[^\s_]|[^\s_])_(?!\w)/g, "$1<em>$2</em>")
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
      .replace(/(^|[^~])~(?=[^\s~])([^~\n]*?[^\s~]|[^\s~])~(?!~)/g, "$1<del>$2</del>");
    // W13: same as replace(/ *\n/g) / replace(/ {2,}\n/g) but without re-scanning a long run of spaces from every space
    if (s.indexOf("\n") >= 0) {
      var br = !opts || opts.breaks !== false;
      s = s.split("\n").map(function (part, k, all) {
        if (k === all.length - 1) return part;
        var cut = part.length;
        while (cut > 0 && part[cut - 1] === " ") cut--;
        return br || part.length - cut >= 2 ? part.slice(0, cut) + "<br>\n" : part + "\n";
      }).join("");
    }
    // restore held pieces (they can contain other held pieces, e.g. code inside a link)
    for (var guard = 0; guard < 5 && /\u0001\d+\u0002/.test(s); guard++) {
      s = s.replace(/\u0001(\d+)\u0002/g, function (m, n) { return keep[+n]; });
    }
    return s;
  }

  /** Agent review 2026-12-13 W13: the same matches as the old link / image regexes
   *  /!?\[text\]\(\s*<?url>?(?:\s+"title")?\s*\)/g (url = [^\s)>]+), but "[a](" or "![a](" repeated thousands of times no
   *  longer re-scans the rest of the text from every "[" (that took seconds at 100 KB). fn(match, text, url, title). */
  var LINK_HEAD = /\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(\s*(<?)/y, IMG_HEAD = /!\[([^\]]*)\]\(\s*(<?)/y;
  var LINK_TAIL = />?(?:\s+"([^"]*)")?\s*\)/y, URL_CH = /[^\s)>]/;
  function replaceLinks(s, image, fn) {
    var open = image ? "![" : "[", head = image ? IMG_HEAD : LINK_HEAD;
    var out = "", last = 0, i = 0, close = -1, ends = null, tails = {};
    while ((i = s.indexOf(open, i)) >= 0) {
      if (image) {
        if (close < i + 2) close = s.indexOf("]", i + 2);
        if (close < 0) break;
        if (s[close + 1] !== "(") { i = close + 1; continue; }
      }
      head.lastIndex = i;
      var h = head.exec(s);
      if (!h) { i++; continue; }
      if (!ends) { // ends[k]: where a URL starting at k stops (computed once per pass)
        ends = new Array(s.length + 1);
        ends[s.length] = s.length;
        for (var k = s.length - 1; k >= 0; k--) ends[k] = URL_CH.test(s[k]) ? ends[k + 1] : k;
      }
      var p = head.lastIndex, e = ends[p], u = s.slice(p, e);
      if (!u) {
        if (h[2]) u = "<"; else { i = image ? close + 1 : i + 1; continue; }
      }
      if (!tails.hasOwnProperty(e)) {
        LINK_TAIL.lastIndex = e;
        var t = LINK_TAIL.exec(s);
        tails[e] = t ? { title: t[1], end: LINK_TAIL.lastIndex } : null;
      }
      var tl = tails[e];
      if (!tl) { i = image ? close + 1 : i + 1; continue; }
      out += s.slice(last, i) + fn(s.slice(i, tl.end), h[1], u, tl.title);
      last = i = tl.end;
    }
    return last ? out + s.slice(last) : s;
  }

  var MAX_NEST = 50; // nested quote / list levels rendered as such; deeper = plain text (GitHub stops far earlier in practice)
  var RE = {
    // Agent review 2026-12-13 W13: fence and heading are small functions now (same results as the old regexes
    // /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/ and /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/), because those
    // regexes re-scanned a long run of spaces again and again: "# a" + 100 KB of spaces + "x" froze the tab for 20 s.
    fence: { exec: fenceExec, test: function (l) { return !!fenceExec(l); } },
    heading: { exec: headingExec, test: function (l) { return !!headingExec(l); } },
    hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
    quote: /^ {0,3}> ?/,
    item: /^( *)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*)|$)/,
    delim: /^ *\|? *:?-+:? *(\| *:?-+:? *)*\|? *$/
  };
  function rtrim(t) { // trailing spaces / tabs off, without a regex that backtracks
    var e = t.length;
    while (e > 0 && (t[e - 1] === " " || t[e - 1] === "\t")) e--;
    return e === t.length ? t : t.slice(0, e);
  }
  function fenceExec(l) {
    var m = /^ {0,3}(`{3,}|~{3,})/.exec(l);
    if (!m || l.indexOf("`", m[0].length) >= 0) return null;
    return [l, m[1], /^\s*([^\s`]*)/.exec(l.slice(m[0].length))[1]];
  }
  function headingExec(l) {
    var m = /^ {0,3}(#{1,6})(?![^ \t])/.exec(l);
    if (!m) return null;
    var rest = l.slice(m[0].length);
    if (/[\n\r\u2028\u2029]/.test(rest)) return null;
    var x = rtrim(rest).replace(/^[ \t]+/, "");
    if (!x) return [l, m[1], rest ? "" : undefined];
    var j = x.length, k;
    while (j > 0 && x[j - 1] === "#") j--;
    if (j < x.length && j > 0 && (x[j - 1] === " " || x[j - 1] === "\t")) {
      for (k = j; k > 0 && (x[k - 1] === " " || x[k - 1] === "\t"); k--);
      x = x.slice(0, k);
    }
    return [l, m[1], x];
  }
  function indentOf(l) { return l.match(/^ */)[0].length; }
  function blank(l) { return !/\S/.test(l); }
  function cells(line) {
    var t = line.trim().replace(/^\|/, "");
    if (/[^\\]\|$/.test(t) || t === "|") t = t.slice(0, -1);
    var out = [], cur = "", code = false;
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (c === "\\" && t[i + 1] === "|") { cur += "|"; i++; continue; }
      if (c === "`") code = !code;
      if (c === "|" && !code) { out.push(cur.trim()); cur = ""; continue; }
      cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function isTableStart(lines, i) {
    if (i + 1 >= lines.length || lines[i].indexOf("|") < 0 || !RE.delim.test(lines[i + 1]) || lines[i + 1].indexOf("-") < 0) return false;
    if (lines[i + 1].indexOf("|") < 0 && cells(lines[i]).length < 2) return false;
    return cells(lines[i]).length === cells(lines[i + 1]).length;
  }
  function sameList(m, base, ordered, marker) {
    return m && m[1].length >= base && m[1].length <= base + 3 && /\d/.test(m[2]) === ordered && m[2].slice(-1) === marker;
  }
  function startsBlock(lines, i) {
    var l = lines[i];
    return RE.fence.test(l) || RE.heading.test(l) || (cfg.math !== false && /^ {0,3}(\$\$|\\\[)/.test(l)) || RE.hr.test(l) || RE.quote.test(l) || isTableStart(lines, i) ||
      (RE.item.test(l) && indentOf(l) < 4 && !blank(l.replace(RE.item, "$4")) && (/^ *[-*+]/.test(l) || /^ *1[.)]/.test(l)));
  }

  function list(lines, i, out, opts) {
    var first = RE.item.exec(lines[i]);
    var ordered = /\d/.test(first[2]), base = first[1].length, start = ordered ? parseInt(first[2], 10) : 1;
    var marker = first[2].slice(-1), items = [], loose = false, ended = false;
    while (i < lines.length && !ended) {
      var m = RE.item.exec(lines[i]);
      if (!sameList(m, base, ordered, marker) || RE.hr.test(lines[i])) break;
      var gap = m[3] ? m[3].length : 1;
      var sp = gap > 4 || !m[4] ? 1 : gap;
      var ci = m[1].length + m[2].length + sp;
      var body = [gap > 4 && m[4] ? m[3].slice(1) + m[4] : (m[4] || "")];
      i++;
      while (i < lines.length) {
        var l = lines[i];
        if (blank(l)) {
          var j = i;
          while (j < lines.length && blank(lines[j])) j++;
          if (j >= lines.length) { i = j; ended = true; break; }
          if (indentOf(lines[j]) >= ci) { for (; i < j; i++) body.push(""); continue; }
          if (sameList(RE.item.exec(lines[j]), base, ordered, marker)) { loose = true; i = j; break; }
          i = j; ended = true; break;
        }
        if (indentOf(l) >= ci) { body.push(l.slice(ci)); i++; continue; }
        if (RE.item.test(l)) {
          if (!sameList(RE.item.exec(l), base, ordered, marker)) ended = true;
          break;
        }
        if (!startsBlock(lines, i) && !blank(body[body.length - 1] || "")) { body.push(l.trim()); i++; continue; }
        ended = true; break;
      }
      items.push(body);
    }
    items.forEach(function (b, k) { if (b.some(function (x, q) { return q > 0 && blank(x) && q < b.length - 1; })) loose = true; });
    var tag = ordered ? "ol" : "ul";
    var html = "<" + tag + (ordered && start !== 1 ? ' start="' + start + '"' : "") + (items.some(task) ? ' class="contains-task-list"' : "") + ">";
    items.forEach(function (b) {
      var check = task(b);
      if (check) b[0] = b[0].replace(/^\[[ xX]\][ \t]+/, "");
      while (b.length && blank(b[b.length - 1])) b.pop();
      html += "<li" + (check ? ' class="task-list-item"' : "") + ">" +
        (check ? '<input type="checkbox" disabled' + (check === "x" ? " checked" : "") + "> " : "") +
        blocks(b, { tight: !loose, history: opts.history, depth: (opts.depth || 0) + 1 }) + "</li>";
    });
    out.push(html + "</" + tag + ">");
    return i;
  }
  function task(b) { var m = /^\[([ xX])\][ \t]+\S/.exec(b[0] || ""); return m ? (m[1] === " " ? "o" : "x") : ""; }

  /** Block Markdown -> HTML (lines already split). opts.tight: paragraphs without <p> (tight list items). */
  function blocks(lines, opts) {
    opts = opts || {};
    // Bug hunt 2026-12-13: every nested quote / list level is one more call; ">>>>…" a few thousand deep threw
    // "Maximum call stack size exceeded" and the bubble / History did not render. Deeper than MAX_NEST: plain text.
    if ((opts.depth || 0) >= MAX_NEST) return "<p>" + inline(lines.join("\n")) + "</p>";
    var out = [], i = 0, n = lines.length, m;
    while (i < n) {
      var l = lines[i];
      if (blank(l)) { i++; continue; }
      if (opts.history && /^\s*<\/?(details|summary)\b[^>]*>/i.test(l)) {
        m = /^\s*<summary>(.*)<\/summary>\s*$/i.exec(l);
        if (m) out.push('<p class="aw-summary"><strong>' + inline(m[1]) + "</strong></p>");
        i++; continue;
      }
      if ((m = RE.fence.exec(l))) {
        var fence = m[1], lang = (m[2] || "").replace(/[^\w+#.-]/g, ""), ind = indentOf(l), code = [];
        var close = new RegExp("^ {0,3}" + (fence[0] === "`" ? "`" : "~") + "{" + fence.length + ",}\\s*$");
        i++;
        while (i < n && !close.test(lines[i])) { code.push(lines[i].replace(new RegExp("^ {0," + ind + "}"), "")); i++; }
        i++;
        out.push("<pre" + (lang ? ' data-lang="' + esc(lang) + '"' : "") + "><code" + (lang ? ' class="language-' + esc(lang) + '"' : "") + ">" +
          esc(code.join("\n")) + (code.length ? "\n" : "") + "</code></pre>");
        continue;
      }
      if (cfg.math !== false && (m = /^ {0,3}(\$\$|\\\[)(.*)$/.exec(l))) {
        var closer = m[1] === "$$" ? "$$" : "\\]", rest = m[2], tex = [], ok = false, j = i;
        var endAt = rest.lastIndexOf(closer);
        if (endAt >= 0 && rest.slice(endAt + closer.length).trim() === "") { tex.push(rest.slice(0, endAt)); ok = true; j = i + 1; }
        else {
          if (rest.trim()) tex.push(rest);
          for (j = i + 1; j < n; j++) {
            var e = lines[j].lastIndexOf(closer);
            if (e >= 0 && lines[j].slice(e + closer.length).trim() === "") { tex.push(lines[j].slice(0, e)); ok = true; j++; break; }
            tex.push(lines[j]);
          }
        }
        if (ok && tex.join("").trim()) { out.push(mathHtml(tex.join("\n"), true)); i = j; continue; }
      }
      if ((m = RE.heading.exec(l))) {
        var h = m[1].length;
        out.push("<h" + h + ">" + inline(m[2] || "", { breaks: false }) + "</h" + h + ">");
        i++; continue;
      }
      if (RE.hr.test(l)) { out.push("<hr>"); i++; continue; }
      if (RE.quote.test(l)) {
        var q = [];
        while (i < n && !blank(lines[i]) && (RE.quote.test(lines[i]) || !startsBlock(lines, i))) { q.push(lines[i].replace(RE.quote, "")); i++; }
        var al = ALERT_RE.exec(q[0] || "");
        if (al && q.length > 1) {
          var kind = al[1].toLowerCase();
          out.push('<div class="markdown-alert markdown-alert-' + kind + '"><p class="markdown-alert-title">' + ALERTS[kind] + "</p>" +
            blocks(q.slice(1), { history: opts.history, depth: (opts.depth || 0) + 1 }) + "</div>");
        } else {
          out.push("<blockquote>" + blocks(q, { history: opts.history, depth: (opts.depth || 0) + 1 }) + "</blockquote>");
        }
        continue;
      }
      if (isTableStart(lines, i)) {
        var head = cells(l), aligns = cells(lines[i + 1]).map(function (c) {
          var left = c[0] === ":", right = c[c.length - 1] === ":";
          return left && right ? "center" : right ? "right" : left ? "left" : "";
        });
        var td = function (tag, c, k) { return "<" + tag + (aligns[k] ? ' align="' + aligns[k] + '"' : "") + ">" + inline(c, { breaks: false }) + "</" + tag + ">"; };
        var t = "<table><thead><tr>" + head.map(function (c, k) { return td("th", c, k); }).join("") + "</tr></thead>";
        i += 2;
        var rows = [];
        while (i < n && !blank(lines[i]) && lines[i].indexOf("|") >= 0 && !RE.fence.test(lines[i]) && !RE.quote.test(lines[i])) {
          var r = cells(lines[i]);
          rows.push("<tr>" + head.map(function (x, k) { return td("td", r[k] || "", k); }).join("") + "</tr>");
          i++;
        }
        out.push(t + (rows.length ? "<tbody>" + rows.join("") + "</tbody>" : "") + "</table>");
        continue;
      }
      if (RE.item.test(l) && indentOf(l) < 4) { i = list(lines, i, out, opts); continue; }
      var p = [l.replace(/^ +/, "")];
      i++;
      while (i < n && !blank(lines[i]) && !startsBlock(lines, i)) { p.push(lines[i].replace(/^ +/, "")); i++; }
      var html = inline(rtrim(p.join("\n")));
      out.push(opts.tight ? html : "<p>" + html + "</p>");
    }
    return out.join("\n");
  }

  /** Markdown text -> safe HTML (GitHub Flavored Markdown subset). opts.history: drop <details>/<summary> lines. */
  function render(md, opts) {
    var lines = String(md == null ? "" : md).replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
    var o = { history: !!(opts && opts.history) };
    if (cfg.footnotes === false || fnCtx || !/\[\^[^\]\s]+\]:/.test(lines.join("\n"))) return blocks(lines, o);
    var ctx = footnoteDefs(lines);
    if (!ctx) return blocks(lines, o);
    fnCtx = ctx;
    try {
      var html = blocks(ctx.lines, o), items = [];
      // a definition can point at another footnote: render the bodies while new numbers keep appearing
      for (var k = 0; k < ctx.order.length; k++) {
        var key = ctx.order[k], f = ctx.defs[key], id = ctx.prefix + f.n, back = "";
        var body = blocks(f.body, o);
        for (var r = 1; r <= f.refs; r++) back += ' <a href="#' + id + "-r" + r + '" class="data-footnote-backref" aria-label="Back to reference ' + f.n + (f.refs > 1 ? "-" + r : "") + '">\u21a9' + (r > 1 ? "<sup>" + r + "</sup>" : "") + "</a>";
        items.push('<li id="' + id + '">' + body.replace(/(<\/p>)?$/, back + "$1") + "</li>");
      }
      return items.length ? html + '\n<section class="footnotes" data-footnotes><ol>' + items.join("") + "</ol></section>" : html;
    } finally { fnCtx = null; }
  }
  /** Takes the "[^label]: text" definitions (and their indented continuation lines) out of the text; fences are skipped. */
  function footnoteDefs(lines) {
    var keep = [], defs = {}, any = false, fence = null;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i], fm = /^ {0,3}(`{3,}|~{3,})/.exec(l);
      if (fence) { if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null; keep.push(l); continue; }
      if (fm) { fence = fm[1]; keep.push(l); continue; }
      var m = /^ {0,3}\[\^([^\]\s]{1,40})\]:[ \t]?(.*)$/.exec(l);
      if (!m) { keep.push(l); continue; }
      var body = [m[2]];
      while (i + 1 < lines.length && (/^ {4}/.test(lines[i + 1]) || (blank(lines[i + 1]) && i + 2 < lines.length && /^ {4}\S/.test(lines[i + 2])))) {
        i++; body.push(lines[i].replace(/^ {4}/, ""));
      }
      var k = m[1].toLowerCase();
      if (!defs[k]) { defs[k] = { body: body, n: 0, refs: 0 }; any = true; }
    }
    return any ? { lines: keep, defs: defs, order: [], count: 0, prefix: "aw-fn" + (++fnSeq) + "-" } : null;
  }

  /** Splits a prompt into the #51 session header, the #37b route line and what you typed. */
  function splitPrompt(text) {
    var t = String(text == null ? "" : text).replace(/\r\n/g, "\n"), header = "", route = "";
    if (t.indexOf("[session header]\n") === 0) {
      var end = t.indexOf("\n[end of header]");
      if (end > 0) { header = t.slice("[session header]\n".length, end); t = t.slice(end + "\n[end of header]".length).replace(/^\n+/, ""); }
    }
    var m = /^\[route: ([A-Za-z0-9_-]+)\]\n?/.exec(t);
    if (m) { route = m[1]; t = t.slice(m[0].length); }
    return { header: header, route: route, body: t };
  }
  /** The HTML for one prompt bubble. */
  function renderPrompt(text) {
    var p = splitPrompt(text), html = "";
    if (p.header) html += '<details class="aw-hdr"><summary>session header</summary><pre><code>' + esc(p.header) + "</code></pre></details>";
    if (p.route) html += '<div class="aw-routechip">\u27a1 route: ' + esc(p.route) + "</div>";
    return html + render(p.body);
  }
  /** Text a code block's Copy button copies: exactly the block, no language label, no button text. */
  function codeText(pre) {
    var code = pre.querySelector && pre.querySelector("code");
    if (code) return code.textContent;
    var t = "";
    Array.prototype.forEach.call(pre.childNodes || [], function (c) { if (!(c.classList && c.classList.contains("aw-codecopy"))) t += c.textContent; });
    return t;
  }

  /** Languages of the fenced code blocks in a Markdown text, in order ("" = no language). */
  function fenceLangs(md) {
    var out = [], open = null;
    String(md == null ? "" : md).replace(/\r\n?/g, "\n").split("\n").forEach(function (l) {
      var m = /^\s{0,12}(`{3,}|~{3,})\s*([^\s`]*)/.exec(l);
      if (!m) return;
      if (open) { if (m[1][0] === open[0] && m[1].length >= open.length && !m[2]) open = null; return; }
      open = m[1];
      out.push((m[2] || "").replace(/[^\w+#.-]/g, "").toLowerCase());
    });
    return out;
  }
  /** Colours one code block with highlight.js (GitHub colours in gfm.css). Plain text stays plain, like on GitHub. */
  function highlight(code, lang, hljs) {
    var text = code.textContent;
    if (code.__awHl === text + "\u0000" + lang) return false;
    code.__awHl = text + "\u0000" + lang;
    if (!hljs || !lang || !hljs.getLanguage(lang)) return false;
    var html;
    try { html = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value; } catch (e) { return false; }
    code.innerHTML = html; // highlight.js escapes the text itself
    code.__awHl = code.textContent + "\u0000" + lang;
    if (code.classList) code.classList.add("hljs");
    return true;
  }

  /** Splits plain text at $...$ maths (GitHub's rules): [{text}|{tex}], or null when there is none. */
  function dollarMath(text) {
    var out = [], last = 0, m, re = new RegExp(DOLLAR_RE.source, "g");
    while ((m = re.exec(text))) {
      var start = m.index + m[1].length;
      if (start > last) out.push({ text: text.slice(last, start) });
      out.push({ tex: m[2] });
      last = re.lastIndex;
    }
    if (!out.length) return null;
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
  }
  /** Outside libraries, loaded only when needed. Pinned versions + SRI hashes (sha256 of the exact files, 2026-12-04).
   *  2026-12-14 (Deepesh: keep running if either site fails): every file can come from jsDelivr AND unpkg - the same
   *  bytes (sha256 checked on both 2026-12-14), so the SRI hash is the same and a changed file never runs. Order = the
   *  admin page's "Add-on download sites" setting (sent with /token as addonCdns), default jsDelivr then unpkg. */
  // 2026-12-14: Mermaid 11.4.1 -> 11.17.2 (newest 11.x; same API). 11.4.1 had 4 published advisories: GHSA-8gwm-58g9-j8pw
  // (XSS, fixed 11.10.0), GHSA-ghcm-xqfw-q4vr (HTML injection, 11.15.0), GHSA-6x64-9x62-f2gx (CSS injection, 11.16.1),
  // GHSA-2v8p-3f2j-5mp7 (XY chart DoS, 11.16.1). Same bytes on jsDelivr and unpkg (sha256 581ed7d7..., checked).
  var CDN_HOSTS = { jsdelivr: "https://cdn.jsdelivr.net/npm/", unpkg: "https://unpkg.com/" };
  var DEFAULT_CDNS = ["jsdelivr", "unpkg"];
  var cdnOrder = DEFAULT_CDNS.slice();
  function lib(path, sri) { return { path: path, src: CDN_HOSTS.jsdelivr + path, sri: sri }; }
  var CDN = {
    mermaid: lib("mermaid@11.17.2/dist/mermaid.min.js", "sha256-WB7X10vZBI0OOpE2OSfXLvIpQtdyJUayf3zCnjU5Drg="),
    katex: lib("katex@0.16.11/dist/katex.min.js", "sha256-5r/l3uvUx8zScgVbq2O9OrLHO5B7bmoi01J0CoE4H9Q="),
    katexCss: lib("katex@0.16.11/dist/katex.min.css", "sha256-cXvJrnhTth8PdkVd3fDs1PUnp4P0LeKsJGhImcHEYlg=")
  };
  /** Sets the site order; anything unknown is dropped, an empty / bad list = the default (never "no site"). */
  function setCdns(list) {
    var seen = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (k) {
      k = String(k || "").toLowerCase();
      if (CDN_HOSTS[k] && !seen[k]) { seen[k] = 1; out.push(k); }
    });
    cdnOrder = out.length ? out : DEFAULT_CDNS.slice();
    return cdnOrder.slice();
  }
  function cdnUrls(item) { return cdnOrder.map(function (k) { return CDN_HOSTS[k] + item.path; }); }

  var api = { esc: esc, inline: inline, render: render, renderPrompt: renderPrompt, splitPrompt: splitPrompt, codeText: codeText, safeUrl: safeUrl,
    fenceLangs: fenceLangs, highlight: highlight, EMOJI: EMOJI, mathHtml: mathHtml, dollarMath: dollarMath, CDN: CDN,
    CDN_HOSTS: CDN_HOSTS, setCdns: setCdns, cdnUrls: cdnUrls, cdnOrder: function () { return cdnOrder.slice(); } };
  root.AgentGfm = api;
  if (cfg.gfmMarkdown === false) return;

  // History / transcript panel uses the same renderer (app.js reads AgentMarkdown.renderMarkdown when it loads)
  if (root.AgentMarkdown && !root.AgentMarkdown.renderMarkdownBasic) {
    root.AgentMarkdown.renderMarkdownBasic = root.AgentMarkdown.renderMarkdown;
    root.AgentMarkdown.renderMarkdown = function (md) { return '<div class="aw-md">' + render(md, { history: true }) + "</div>"; };
  }

  var doc = root.document;
  if (!doc || typeof root.MutationObserver !== "function") return;
  var de = doc.documentElement;
  de.classList.add("aw-gfm");
  if (cfg.userMarkdown !== false) de.classList.add("aw-usermd");
  if (cfg.agentColors !== false) de.classList.add("aw-agentcolors");

  /* ---------- DOM pass ---------- */
  /** The store activity a bubble shows (AgentTime.match ignores the session header, fence lines and alert markers). */
  function storeAct(shown, fromUser) {
    var a = root.__agentWebchat, s = a && a.cur ? a.cur() : null, st = s && s.store;
    if (!st || !root.AgentTime || !root.AgentTime.match) return null;
    try {
      var acts = st.getState().activities || [];
      // #193: a prompt must match on its WHOLE text. AgentTime.match compares the first 24 letters and skips a send
      // that has no server timestamp yet, so "old prompt" + more text (Ctrl+Z, Reuse) was drawn as the OLD prompt
      // and cached for good. Newest first, pending sends included; no exact match = show the DOM text (re-checked).
      if (fromUser) {
        var T = root.AgentTime, want = T.norm(T.visible(shown));
        for (var i = acts.length - 1; i >= 0; i--) {
          var u = acts[i];
          if (!u || u.type !== "message" || typeof u.text !== "string" || !(u.from && u.from.role === "user")) continue;
          if (T.norm(T.visible(actText(u))) === want) return u;
        }
        return null;
      }
      var act = root.AgentTime.match(acts, shown, fromUser, null);
      return act && typeof act.text === "string" ? act : null;
    } catch (e) { return null; }
  }
  function actText(act) {
    var orig = act.channelData && act.channelData.awOriginalText;
    return typeof orig === "string" ? orig : act.text;
  }
  /** Raw text of an agent reply (null when the store has no match). */
  function rawOf(shown) { var act = storeAct(shown, false); return act ? actText(act) : null; }
  /** Text of Web Chat's own (hidden or visible) text element, one line per paragraph / line break. */
  function domText(src) {
    var ps = src.querySelectorAll("p");
    if (ps.length > 1) {
      return Array.prototype.map.call(ps, function (p) {
        return Array.prototype.map.call(p.childNodes, function (n) { return n.nodeName === "BR" ? "\n" : n.textContent; }).join("");
      }).join("\n");
    }
    return src.classList.contains("aw-src") ? (src.textContent || "") : (src.innerText || src.textContent || "");
  }

  /* agent replies: Web Chat renders the Markdown; add what its renderer lacks (alerts, task lists, code colours) */
  function firstText(el) {
    var n = el && el.firstChild;
    while (n && n.nodeType === 3 && !/\S/.test(n.data)) n = n.nextSibling;
    return n && n.nodeType === 3 ? n : null;
  }
  function alerts(scope) {
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__render-markdown blockquote:not(.markdown-alert)"), function (bq) {
      var p = bq.firstElementChild, t = p && p.tagName === "P" ? firstText(p) : null;
      var m = t && /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(t.data);
      if (!m) return;
      var kind = m[1].toLowerCase();
      t.data = t.data.slice(m[0].length);
      if (!t.data && t.nextSibling && t.nextSibling.nodeName === "BR") p.removeChild(t.nextSibling);
      if (!p.textContent.trim() && !p.querySelector("*:not(br)")) p.remove();
      var title = doc.createElement("p");
      title.className = "markdown-alert-title";
      title.textContent = ALERTS[kind];
      bq.insertBefore(title, bq.firstChild);
      bq.classList.add("markdown-alert", "markdown-alert-" + kind);
    });
  }
  function taskLists(scope) {
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__render-markdown li:not(.task-list-item)"), function (li) {
      var host = li.firstElementChild && li.firstElementChild.tagName === "P" && !firstText(li) ? li.firstElementChild : li;
      var t = firstText(host), m = t && /^\s*\[([ xX])\]\s+/.exec(t.data);
      if (!m) return;
      t.data = t.data.slice(m[0].length);
      var box = doc.createElement("input");
      box.type = "checkbox"; box.disabled = true; box.checked = m[1] !== " ";
      host.insertBefore(box, t);
      host.insertBefore(doc.createTextNode(" "), t);
      li.classList.add("task-list-item");
      if (li.parentNode && li.parentNode.classList) li.parentNode.classList.add("contains-task-list");
    });
  }
  var hlState = 0; // 0 = not loaded, 1 = loading, 2 = ready, 3 = failed
  function loadHljs() {
    if (root.hljs) { hlState = 2; return true; }
    if (hlState) return false;
    hlState = 1;
    var s = doc.createElement("script");
    s.src = cfg.highlightSrc || "vendor/highlight.min.js";
    s.async = true;
    s.onload = function () { hlState = root.hljs ? 2 : 3; schedule(); };
    s.onerror = function () { hlState = 3; };
    (doc.head || doc.documentElement).appendChild(s);
    return false;
  }
  function langOf(code) {
    var m = /(?:^|\s)language-([\w+#.-]+)/.exec(code.className || "");
    return m ? m[1].toLowerCase() : "";
  }
  function colourCode(scope) {
    if (cfg.codeHighlight === false) return 0;
    var n = 0, ready = null;
    // agent replies: language from the code's class, else from the fences in the raw reply text (same order)
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__bubble:not(.webchat__bubble--from-user) .webchat__bubble__content"), function (c) {
      var pres = c.querySelectorAll("pre");
      if (!pres.length) return;
      var langs = c.__awLangs || null;
      Array.prototype.forEach.call(pres, function (pre, k) {
        var code = pre.querySelector("code");
        if (!code) return;
        var lang = langOf(code);
        if (!lang) {
          if (langs === null) {
            var raw = rawOf(c.innerText || c.textContent || "");
            langs = raw == null ? [] : (c.__awLangs = fenceLangs(raw));
          }
          lang = langs[k] || "";
        }
        if (lang && !pre.getAttribute("data-lang")) pre.setAttribute("data-lang", lang);
        if (!lang) return;
        if (ready === null) ready = loadHljs();
        if (ready && highlight(code, lang, root.hljs)) n++;
      });
    });
    // our own Markdown (prompts, History): the renderer already put language-xxx on the code
    Array.prototype.forEach.call(scope.querySelectorAll(".aw-md pre > code[class*='language-'], #historybody pre > code[class*='language-']"), function (code) {
      if (code.closest && code.closest(".aw-src")) return;
      if (ready === null) ready = loadHljs();
      if (ready && highlight(code, langOf(code), root.hljs)) n++;
    });
    return n;
  }
  function prompts(scope) {
    var n = 0;
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__bubble--from-user .webchat__bubble__content"), function (c) {
      // #74: Web Chat shows a plain-text prompt as ONE .webchat__text-content element PER LINE. Only the first was
      // hidden before, so every later line stayed visible under the rendered copy ("last line repeated"). All of
      // them are the source now: all hidden, their lines joined.
      var srcs = Array.prototype.slice.call(c.querySelectorAll(".webchat__text-content"));
      if (!srcs.length) return;
      var hideAll = function () { srcs.forEach(function (x) { x.classList.add("aw-src"); }); };
      var key = srcs.map(function (x) { return x.textContent || ""; }).join("\n");
      if (!key.trim()) return;
      var view = c.querySelector(".aw-prompt");
      if (view && c.__awKey === key && c.__awFrom === "store") { hideAll(); return; }
      // the exact text from the store (keeps line breaks, indentation, the session header); else what is shown
      var shown = srcs.map(domText).join("\n");
      var act = storeAct(shown, true);
      if (view && c.__awKey === key && !act) { hideAll(); return; }
      var raw = act ? actText(act) : shown;
      c.__awFrom = act ? "store" : "dom";
      var last = srcs[srcs.length - 1];
      if (!view) { view = doc.createElement("div"); view.className = "aw-prompt aw-md"; last.parentNode.insertBefore(view, last.nextSibling); }
      view.innerHTML = renderPrompt(raw);
      view.setAttribute("data-aw-from", c.__awFrom);
      hideAll();
      c.__awKey = key;
      var b = c.closest ? c.closest(".webchat__bubble") : null;
      if (b) b.__awRaw = raw;
      n++;
    });
    return n;
  }
  function copyButtons(scope) {
    if (cfg.codeCopyButtons === false) return 0;
    var n = 0;
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__bubble pre, .aw-md pre, #historybody pre"), function (pre) {
      if (pre.querySelector(".aw-codecopy") || (pre.closest && pre.closest(".aw-src, .aw-hdr"))) return;
      var b = doc.createElement("button");
      b.type = "button"; b.className = "aw-codecopy";
      b.setAttribute("aria-label", "Copy code"); b.title = "Copy code";
      b.addEventListener("click", function (e) {
        e.preventDefault(); e.stopPropagation();
        var text = codeText(pre);
        var done = function () { b.classList.add("done"); setTimeout(function () { b.classList.remove("done"); }, 1500); };
        if (root.AgentCopyPrompt && root.AgentCopyPrompt.copy) root.AgentCopyPrompt.copy(text, null).then(done, function () {});
        else if (root.navigator && root.navigator.clipboard) root.navigator.clipboard.writeText(text).then(done, function () {});
      });
      pre.classList.add("aw-haspre");
      pre.insertBefore(b, pre.firstChild);
      n++;
    });
    return n;
  }
  /* ---------- outside libraries (Mermaid, KaTeX): one <script> each, on first use ---------- */
  var libs = {};
  function loadLib(name, globalName, css) {
    if (root[globalName]) return true;
    var st = libs[name];
    if (st) return false;
    libs[name] = "loading";
    var head = doc.head || doc.documentElement;
    // each file: the first site in the admin order; on an error (site down, blocked, or SRI mismatch) the next one
    function tryCss(urls, i) {
      if (i >= urls.length) return;
      var l = doc.createElement("link");
      l.rel = "stylesheet"; l.href = urls[i]; l.integrity = CDN[css].sri; l.crossOrigin = "anonymous";
      l.onerror = function () { if (l.parentNode) l.parentNode.removeChild(l); tryCss(urls, i + 1); };
      head.appendChild(l);
    }
    if (css) tryCss(cdnUrls(CDN[css]), 0);
    function tryJs(urls, i) {
      if (i >= urls.length) { libs[name] = "failed"; return; }
      var s = doc.createElement("script");
      s.src = urls[i]; s.integrity = CDN[name].sri; s.crossOrigin = "anonymous"; s.async = true;
      s.onload = function () { libs[name] = root[globalName] ? "ready" : "failed"; if (libs[name] === "ready") libs[name + "From"] = urls[i]; schedule(); };
      s.onerror = function () { if (s.parentNode) s.parentNode.removeChild(s); tryJs(urls, i + 1); };
      head.appendChild(s);
    }
    tryJs(cdnUrls(CDN[name]), 0);
    return false;
  }
  api.libs = libs;

  /* Mermaid: ```mermaid blocks become diagrams; the code stays (hidden) behind a Code / Diagram button. */
  var mmdQueue = Promise.resolve(), mmdSeq = 0, mmdInit = false;
  function mermaidBlocks(scope) {
    if (cfg.mermaid === false) return 0;
    var n = 0, ready = null;
    Array.prototype.forEach.call(scope.querySelectorAll("pre[data-lang='mermaid'], pre > code.language-mermaid"), function (el) {
      var pre = el.tagName === "PRE" ? el : el.parentNode;
      if (pre.closest && pre.closest(".aw-src, .aw-hdr")) return;
      var text = codeText(pre).replace(/\s+$/, "");
      if (!text.trim() || text.length > 50000 || pre.__awMmd === text) return;
      if (ready === null) ready = loadLib("mermaid", "mermaid");
      if (!ready) return;
      pre.__awMmd = text;
      n++;
      mmdQueue = mmdQueue.then(function () { return drawMermaid(pre, text); }, function () {});
    });
    return n;
  }
  function drawMermaid(pre, text) {
    var mm = root.mermaid;
    if (!mmdInit) {
      mmdInit = true;
      var dark = doc.documentElement.getAttribute("data-theme") === "dark";
      try { mm.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" }); } catch (e) {}
    }
    var id = "aw-mmd-" + (++mmdSeq);
    return Promise.resolve().then(function () { return mm.render(id, text); }).then(function (res) {
      if (pre.__awMmd !== text || !pre.parentNode) return;
      var box = pre.previousSibling && pre.previousSibling.classList && pre.previousSibling.classList.contains("aw-mermaid") ? pre.previousSibling : null;
      if (!box) {
        box = doc.createElement("div");
        box.className = "aw-mermaid";
        pre.parentNode.insertBefore(box, pre);
      }
      box.innerHTML = '<button type="button" class="aw-mmdflip" title="Show the diagram code">Code</button>' + res.svg;
      box.firstChild.addEventListener("click", function (e) {
        e.preventDefault(); e.stopPropagation();
        var code = pre.classList.toggle("aw-mmd-src") === false;
        this.textContent = code ? "Diagram" : "Code";
        this.title = code ? "Show the diagram" : "Show the diagram code";
        box.classList.toggle("aw-mmd-off", code);
      });
      pre.classList.add("aw-mmd-src");
      pre.classList.remove("aw-mmd-err");
    }, function () {
      // not valid Mermaid (or still being typed / streamed): keep the code; mermaid may leave an error node behind
      var junk = doc.getElementById("d" + id) || doc.getElementById(id);
      if (junk && junk.parentNode && !(junk.closest && junk.closest(".aw-mermaid"))) junk.parentNode.removeChild(junk);
      var old = pre.previousSibling;
      if (old && old.classList && old.classList.contains("aw-mermaid")) old.parentNode.removeChild(old);
      pre.classList.remove("aw-mmd-src");
      pre.classList.add("aw-mmd-err");
    });
  }

  /* Maths: $...$ left as text in agent replies -> placeholders; then every placeholder -> KaTeX. */
  function replyDollars(scope) {
    if (cfg.math === false || cfg.mathDollar === false) return;
    Array.prototype.forEach.call(scope.querySelectorAll(".webchat__bubble:not(.webchat__bubble--from-user) .webchat__render-markdown"), function (md) {
      if (md.textContent.indexOf("$") < 0) return;
      var walker = doc.createTreeWalker(md, 4 /* NodeFilter.SHOW_TEXT */, null), nodes = [], t;
      while ((t = walker.nextNode())) {
        if (t.data.indexOf("$") >= 0 && !(t.parentNode.closest && t.parentNode.closest("code, pre, a, math, .katex, .aw-math"))) nodes.push(t);
      }
      nodes.forEach(function (node) {
        var parts = dollarMath(node.data);
        if (!parts) return;
        var frag = doc.createDocumentFragment();
        parts.forEach(function (p) {
          if (p.text != null) { frag.appendChild(doc.createTextNode(p.text)); return; }
          var sp = doc.createElement("span");
          sp.className = "aw-math"; sp.setAttribute("data-tex", p.tex); sp.textContent = "$" + p.tex + "$";
          frag.appendChild(sp);
        });
        node.parentNode.replaceChild(frag, node);
      });
    });
  }
  function renderMaths(scope) {
    if (cfg.math === false) return 0;
    var els = scope.querySelectorAll(".aw-math:not(.aw-math-done)");
    if (!els.length || !loadLib("katex", "katex", "katexCss")) return 0;
    var n = 0;
    Array.prototype.forEach.call(els, function (el) {
      var tex = el.getAttribute("data-tex") || "", display = el.classList.contains("aw-math-d");
      try {
        root.katex.render(tex, el, { displayMode: display, throwOnError: false, trust: false, strict: "ignore", maxSize: 50, maxExpand: 500, output: "htmlAndMathml" });
        n++;
      } catch (e) { el.textContent = display ? "$$" + tex + "$$" : "$" + tex + "$"; }
      el.classList.add("aw-math-done");
    });
    return n;
  }

  function scan() {
    var n = 0;
    if (cfg.userMarkdown !== false) n += prompts(doc);
    alerts(doc);
    taskLists(doc);
    n += copyButtons(doc);
    n += colourCode(doc);
    n += mermaidBlocks(doc);
    replyDollars(doc);
    n += renderMaths(doc);
    return n;
  }
  api.scan = scan;
  var timer = null;
  function schedule() { if (timer) return; timer = setTimeout(function () { timer = null; scan(); }, 120); }
  function start() {
    if (root.AgentDom && root.AgentDom.watch) root.AgentDom.watch(schedule, { text: true }); // one shared observer (domwatch.js)
    else new root.MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true, characterData: true });
    schedule();
  }
  if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
})(typeof window !== "undefined" ? window : globalThis);
