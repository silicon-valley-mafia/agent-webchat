/*
 * TODO-6 #87 part 2: tell the user what happened to files an AGENT sent back.
 * The Worker saves agent files to the artifacts pool during /log (worker/src/received.js) and answers with
 *   agentFiles: { saved: <count>, savedFiles: [{message, name, repo, path, bytes}], notSaved: [{message, name, reason}] }
 * The page shows one banner per /log answer: "📎 saved" with links to the copies, and "⚠ not saved: reason" for
 * the rest, so a failed save is visible in the chat instead of only in the transcript file.
 * Pure parts only (no DOM): window.AgentReceived.pick / message / link. app.js draws the banner.
 * agentReceivedBanner: false in config.js turns the banner off (files are still saved and logged).
 */
(function (root) {
  "use strict";
  var MAX_SEEN = 500; // per page load; /log never reports the same message twice except after a retry

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(/\.0$/, "") + " KB";
    return (n / 1024 / 1024).toFixed(1).replace(/\.0$/, "") + " MB";
  }
  function encodePath(p) {
    return String(p || "").split("/").map(encodeURIComponent).join("/");
  }
  /** Link to the saved copy (HEAD = the repo's default branch, whatever it is called). */
  function link(f) {
    if (!f || !/^[\w.-]+\/[\w.-]+$/.test(String(f.repo || "")) || !f.path) return "";
    return "https://github.com/" + f.repo + "/blob/HEAD/" + encodePath(f.path);
  }
  function key(conversationId, f, kind) {
    return [conversationId || "", kind, f.message || 0, f.name || "", f.path || ""].join("\u0001");
  }
  /** New items only: `seen` is a plain object kept by the caller (one per conversation or per page). */
  function pick(agentFiles, conversationId, seen) {
    var out = { saved: [], notSaved: [], savedUnlisted: 0 };
    if (!agentFiles || typeof agentFiles !== "object") return out;
    seen = seen || {};
    var listed = Array.isArray(agentFiles.savedFiles) ? agentFiles.savedFiles : [];
    listed.forEach(function (f) {
      if (!f || typeof f !== "object") return;
      var k = key(conversationId, f, "s");
      if (seen[k]) return;
      seen[k] = 1;
      out.saved.push(f);
    });
    // an older Worker sends only the count
    var count = Number(agentFiles.saved) || 0;
    if (count > listed.length) out.savedUnlisted = count - listed.length;
    (Array.isArray(agentFiles.notSaved) ? agentFiles.notSaved : []).forEach(function (f) {
      if (!f || typeof f !== "object") return;
      var k = key(conversationId, f, "n");
      if (seen[k]) return;
      seen[k] = 1;
      out.notSaved.push(f);
    });
    var ks = Object.keys(seen);
    if (ks.length > MAX_SEEN) ks.slice(0, ks.length - MAX_SEEN).forEach(function (k) { delete seen[k]; });
    return out;
  }
  function name(f) { return String(f.name || "file").slice(0, 80); }
  /** { text, links: [{label, href}], warn } or null when there is nothing new to say. */
  function message(items) {
    if (!items) return null;
    var saved = items.saved || [], bad = items.notSaved || [], extra = items.savedUnlisted || 0;
    var nSaved = saved.length + extra;
    if (!nSaved && !bad.length) return null;
    var parts = [];
    if (nSaved === 1 && saved.length === 1) parts.push("📎 Agent file saved: " + name(saved[0]) + " (" + fmtBytes(saved[0].bytes) + ").");
    else if (nSaved) parts.push("📎 " + nSaved + " agent files saved to the artifacts repo.");
    if (bad.length === 1) parts.push("⚠ Agent file not saved: " + name(bad[0]) + " — " + String(bad[0].reason || "unknown reason") + ".");
    else if (bad.length) parts.push("⚠ " + bad.length + " agent files not saved: " + bad.slice(0, 3).map(function (f) {
      return name(f) + " (" + String(f.reason || "unknown reason") + ")";
    }).join("; ") + (bad.length > 3 ? "; …" : "") + ". Download them from the chat now — links expire.");
    if (bad.length === 1) parts[parts.length - 1] += " Download it from the chat now — links expire.";
    var links = [];
    saved.slice(0, 5).forEach(function (f) {
      var href = link(f);
      if (href) links.push({ label: "Open " + name(f), href: href });
    });
    return { text: parts.join(" "), links: links, warn: bad.length > 0 };
  }

  root.AgentReceived = { pick: pick, message: message, link: link, fmtBytes: fmtBytes };
})(typeof window !== "undefined" ? window : globalThis);
