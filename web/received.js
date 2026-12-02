/*
 * TODO-6 #87 part 2: tell the user what happened to files an AGENT sent back.
 * The Worker saves agent files to the artifacts pool during /log (worker/src/received.js) and answers with
 *   agentFiles: { saved: <count>, savedFiles: [{message, name, repo, path, bytes}], notSaved: [{message, name, reason}] }
 * The page shows one banner per /log answer: "📎 saved" with links to the copies, and "⚠ not saved: reason" for
 * the rest, so a failed save is visible in the chat instead of only in the transcript file.
 * Pure parts only (no DOM): window.AgentReceived.pick / message / link. app.js draws the banner.
 * agentReceivedBanner: false in config.js turns the banner off (files are still saved and logged).
 * TODO-6 #89 follow-up: the same banner warns when a "[route: <id>]" message got replies but none said
 * "answered-by … | routed: yes" (Worker /log routeCheck, reported once the user's next message closes the turn).
 * routeCheckBanner: false in config.js turns that part off (the transcript still gets its "⚠ Route check" line).
 * TODO-6 #87 part 3: a file over the Worker's agentFilesMaxMB (notSaved item with tooBig + activity id + index) is
 * saved by THIS PAGE instead: app.js fetches it from the chat and sends it through the normal /artifact upload (parts,
 * no Worker CPU), manifest marked "sent by the agent". agentFileRescue: false in config.js = off.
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
    if (items.rescue && bad.length && bad.every(function (f) { return f.tooBig; })) {
      parts.push((bad.length === 1 ? "📎 Agent file " + name(bad[0]) + " is" : "📎 " + bad.length + " agent files are") + " over the Worker's limit — saving from this page instead…");
      bad = [];
    }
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
    return { text: parts.join(" "), links: links, warn: bad.length > 0, autoHide: !bad.length && !items.rescue };
  }

  /** Display name for a route id: the agent list's name, else a known default, else the id. */
  function routeName(id, agents) {
    var list = agents || [];
    try {
      if (!agents && root.AgentAgents && root.AgentAgents.state) list = (root.AgentAgents.state() || {}).agents || [];
    } catch (e) { list = []; }
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id && list[i].name) return String(list[i].name).slice(0, 60);
    return { coach: "the VLSI Coach", spark: "SPARK", conductor: "CONDUCTOR" }[id] || id;
  }
  /** { text, links: [], warn: true } for routed turns not seen before, or null. Wording reviewed with the Coach. */
  function routeMessage(routeCheck, conversationId, seen, agents) {
    var list = routeCheck && Array.isArray(routeCheck.unconfirmed) ? routeCheck.unconfirmed : [];
    seen = seen || {};
    var fresh = list.filter(function (t) {
      if (!t || typeof t !== "object") return false;
      var k = [conversationId || "", "r", t.message || 0].join("\u0001");
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
    if (!fresh.length) return null;
    var id = String(fresh[0].route || "agent").replace(/[^\w-]/g, "").slice(0, 32) || "agent";
    var name = routeName(id, agents);
    // a correctly routed Coach answer still has no book pages (the Coach can't reach VX-11-PAGE when called)
    var direct = "For a sure answer, open " + name + " directly" + (id === "coach" ? " (needed for page-cited answers)." : ".");
    var text = fresh.length === 1
      ? "⚠ This reply to [route: " + id + "] has no \"answered-by … | routed: yes\" line, so another agent may have answered instead of " + name + ". " + direct
      : "⚠ " + fresh.length + " replies to [route: …] messages have no \"answered-by … | routed: yes\" line, so another agent may have answered instead. " + direct;
    return { text: text, links: [], warn: true };
  }
  /** Several banner messages (files, route check) as one. */
  function combine(list) {
    var ms = (list || []).filter(Boolean);
    if (!ms.length) return null;
    return {
      text: ms.map(function (m) { return m.text; }).join(" "),
      links: ms.reduce(function (a, m) { return a.concat(m.links || []); }, []),
      warn: ms.some(function (m) { return m.warn; }),
      // one part that must stay up (e.g. "saving from this page…") keeps the whole banner up
      autoHide: !ms.some(function (m) { return m.autoHide === false; })
    };
  }

  /** notSaved items the page can save itself (over the Worker's cap, with an activity id + attachment index). */
  function rescueList(items) {
    return ((items && items.notSaved) || []).filter(function (f) {
      return !!f && f.tooBig === true && typeof f.id === "string" && f.id !== "" && Number.isInteger(f.k) && f.k >= 0 && f.k < 50;
    });
  }
  /** The file's link in the chat (https or inline data only), or "" when the activity/attachment isn't there. */
  function attachmentUrl(activities, id, k) {
    var list = activities || [];
    for (var i = list.length - 1; i >= 0; i--) {
      var a = list[i];
      if (!a || a.id !== id) continue;
      var att = (a.attachments || [])[k];
      var url = att ? String(att.contentUrl || "") : "";
      return /^(https:\/\/|data:)/i.test(url) ? url : "";
    }
    return "";
  }

  root.AgentReceived = { pick: pick, message: message, link: link, fmtBytes: fmtBytes, routeMessage: routeMessage, combine: combine, rescueList: rescueList, attachmentUrl: attachmentUrl };
})(typeof window !== "undefined" ? window : globalThis);
