// Public configuration only - NO secrets here (this file is served publicly).
window.AGENT_WEBCHAT_CONFIG = {
  // Cloudflare Worker token endpoint (public URL, not a secret). Other endpoints are derived from it.
  tokenEndpoint: "https://agent-webchat-token.deepeshj-2k6.workers.dev/token",
  title: "GitHub Agent",
  locale: "en-US",

  // Look
  theme: "auto",              // "auto" (follow the device), "light" or "dark"; the 🌓 button overrides per browser
  skin: "classic",            // "classic", "focus" (centered, no reply bubbles) or "contrast" (high contrast); the 🎨 button overrides per browser
  layout: "wide",             // "wide" (full window width) or "narrow" (960 px column); the ↔ button overrides per browser
  accentColor: "#2563eb",     // your bubbles, avatars, buttons
  botAvatarInitials: "GH",
  userAvatarInitials: "",     // empty = initials of the person's name
  botAvatarImage: "",         // optional image URL, e.g. "https://avatars.githubusercontent.com/u/263164968"
  userAvatarImage: "",

  // Features
  voice: true,                // microphone button (Chrome / Edge speech recognition)
  notifications: true,        // 🔔 button: desktop notification when the agent replies in a background tab
  multilineInput: true,       // Enter sends, Shift+Enter adds a new line (desktop; see mobileEnterNewline for phones)
  mobileEnterNewline: true,   // web/mobileenter.js - phones/tablets (touch keyboard): Enter adds a new line, Send / Ctrl+Enter sends (#146)
  phoneLayout: "auto",        // web/phone.js #190: "auto" = slim top bar + ⋮ menu on screens up to 700 px, "on" = always, "off" / false = never (each browser can change it with 📱)
  pasteImageButton: true,     // web/phone.js #189: 📋 Paste image button on phones (reads an image from the clipboard); false = hidden
  peopleButton: true,         // web/peoplelink.js #191: 👥 People button (owner code only) -> people.html: add / edit / remove users
  adminLink: true,            // app.js (2026-12-13): "(admin)" next to your name links to admin.html (new tab) for admin codes; false = plain text
  domWatch: true,             // web/domwatch.js (gaAA01 2.4): one shared page watcher instead of seven; false = each module watches on its own (old way)
  dialogFocus: true,          // web/dialogs.js (gaAA01 2.4): panels get aria-modal, Tab stays inside, focus returns on close; false = off
  alwaysSendButton: true,     // web/sendbutton.js - a Send button on every device, also when the microphone takes its place (#150)
  expandedRecentReplies: 3,   // the latest N agent replies are shown in full; older long ones are collapsed
  escapeAngleBrackets: true,  // show "<id>"-style text in replies instead of letting it vanish
  exactTimeOnHover: true,     // web/timestamps.js - hover "5 minutes ago" to see the exact date and time (TODO #36)
  timestampMode: "both",      // "both" = "03:05 · 8 minutes ago" (TODO #57), "relative" = only "5 minutes ago", "absolute" = Web Chat's exact time
  timeFormat: "",             // "" = browser locale, "24h" or "12h" for the time shown on messages (#57)

  // Agent turns, multiple agents, Stop (each feature lives in its own file; false = old behaviour)
  multiAgent: true,           // web/agents.js - agent picker when the Worker offers 2+ agents (docs/AGENTS.md)
  turnHints: true,            // web/turns.js - progress notes don't end "Agent is working" (TODO #42)
  interimGraceMs: 120000,     // after a progress note, wait this long for the final reply before giving up
  debugActivities: true,      // web/turns.js - keep activity metadata (no text) for AgentTurn.summary() in DevTools
  stopButton: true,           // web/stop.js - "⏹ Stop" hides the rest of the current reply (TODO #4)
  voiceDiagnostics: true,     // web/voice.js - explain why dictation gave no text
  groupChat: true,            // web/group.html - 🧪 Group button: one prompt to several agents (TODO #43, experimental)
  groupMaxAgents: 4,          // most agents in one group (2-6); every prompt costs one agent turn per agent
  sessionRail: true,          // web/rail.js - ☰ Chats sidebar: several conversations (any agent) stay open, switch instantly (TODO #23)
  liveSessions: 4,            // conversations kept connected at once in one tab (current + 3); the oldest idle one closes first
  sendRole: true,             // web/role.js - tell the agent the code's role (owner/admin/user/readOnly) at chat start; advisory (TODO #7)
  insertFile: true,           // web/insert.js - 📄 File: insert a .md/.txt from an allowed repo path into the message (TODO #37a)
  routeToggle: true,          // web/route.js - "➡ Pass on to Coach" chip for agents with "routes" in AGENTS (TODO #37b)
  routeMarker: "both",        // "both" = visible "[route: coach]" first line + channelData (the agent's AI only sees text); "channelData" = old way
  sessionHeader: true,        // web/header.js - your session header from the private config branch on message 1, then every N (TODO #51)
  verifyButton: true,         // web/verify.js - 🔏 check a #62 identity block (owner / admin codes only)
  feedback: true,             // web/feedback.js - 💬 feedback into the logs repo, one file per feedback (TODO #69)
  showThinking: true,         // web/thinking.js - 💭 reasoning text streamed by the agent (Anthropic and GPT models), kept per chat (TODO #3)
  thinkingToggle: true,       // web/thinkpref.js - owner only: 💭 header switch, default on = box shown; Off hides it (still logged) (#75)
  storageNotice: true,        // web/storage.js - owner/admin: warn when every artifacts repo is nearly full (TODO #70)
  draftAutosave: true,        // web/extras.js - unsent text kept per conversation in this browser, put back after a reload
  reconnectBanner: true,      // web/extras.js - "connection lost - reconnecting" / "failed - Reload" / "offline" line
  outageCheck: true,          // web/extras.js - on a lost/failed connection, check who is down (your internet / Worker / Microsoft) and say so
  // directLineDomain: "https://europe.directline.botframework.com", // only if the Worker uses a regional DIRECTLINE_DOMAIN
  versionStamp: true,         // web/extras.js - "build abc1234 · 29 Nov 11:27" in the header (pages.yml writes it)
  versionCheck: true,         // web/extras.js - one GitHub request per load: offer "New version - reload" when outdated
  thinkingLog: true,          // web/thinking.js - also write each reply's reasoning to the chat's log folder (thinking/)
  pinContext: true,           // web/pin.js - 📌 pinned text added to your next / every message, per agent (TODO #38)
  resendPrompt: true,         // web/copyprompt.js - Resend under your prompts + \u21bb Regenerate under the newest reply (#28)
  otherDevices: true,         // web/sessions.js History tick-box + web/rail.js "Other devices" sidebar section (#33 step 3, #147); off until ticked; false = hide both
  syncPrefs: true,           // web/prefs.js (#194): the other-devices tick-box + chat names follow the access code to every device (kept by the Worker, POST /prefs); false = per browser as before
  renameChats: true,         // web/rail.js (#196): ✎ Rename next to each chat in the ☰ Chats list; false = hide it
  chatGroups: true,          // web/rail.js (#197): 📁 put chats in groups in the ☰ Chats list (groups + collapsed ones follow the access code); false = hide it
  idleExpiry: true,          // web/idle.js (#195): end open chats idle longer than the limit the Worker sends (config repo idleExpireHours; 0 = never); false = the page never ends them
  copyPrompt: true,           // web/copyprompt.js - Copy / Reuse under the messages you send (TODO #50)
  starterPrompts: true,       // web/starters.js - prompt chips on an empty chat, for agents with "starters" (TODO #45)
  handoffButton: true,        // web/starters.js - 📝 Hand-off button: asks the agent to write its hand-off file (TODO #47)
  handoffText: "End of session. Write the hand-off file now.",
  planBoard: true,            // web/planboard.js - task table + "Run next task" for YAML plans in replies (TODO #46)
  planBoardAgents: ["conductor"], // agents with the plan board (the Worker can also mark one with "plans": true)
  historyFilter: true,        // web/historyfilter.js - filter History by agent (TODO #20)
  gfmMarkdown: true,          // web/gfm.js - GitHub-style Markdown look for replies, prompts and History (TODO #56)
  userMarkdown: true,         // web/gfm.js - your prompts rendered as Markdown in a blue theme (false = plain text) (#56b)
  agentColors: true,          // web/gfm.css - one background tint per agent column in group chat (#56c)
  codeCopyButtons: true,      // web/gfm.js - Copy button on every code block (TODO #58)
  codeHighlight: true,        // web/gfm.js - GitHub colours for code with a language (web/vendor/highlight.min.js, loaded on first use)
  mermaid: true,              // web/gfm.js - ```mermaid blocks drawn as diagrams (mermaid 11 from jsDelivr, pinned + SRI, loaded on first use)
  math: true,                 // web/gfm.js - maths with KaTeX (jsDelivr, pinned + SRI, loaded on first use): $$..$$, \[..\], \(..\), $..$
  mathDollar: true,           // web/gfm.js - single $..$ counts as maths (GitHub's rules: "$5 and $10" stays text); false = only $$ / \( / \[
  footnotes: true,            // web/gfm.js - [^1] footnotes in prompts and History (Web Chat 4.19 does them in replies)

  // Session panel (ⓘ) links - private repos, links only work for people with access
  logTimeZone: "Asia/Kolkata",
  logRepo: "silicon-valley-mafia/agent-webchat-logs",
  artifactRepo: "silicon-valley-mafia/agent-webchat-artifcats-1",

  // Attachments (paperclip, paste, drag & drop) - see docs/README.md "Attachments"
  stageAttachments: true,     // files wait above the send box and go out WITH the typed message (false = send at once)
  saveAttachments: true,      // commit every original to the Worker's ARTIFACT_REPO (agent-webchat-artifcats-1)
  agentReceivedBanner: true,  // web/received.js - banner listing the files an AGENT sent back and where they were saved (#87)
  agentFileRescue: true,      // web/received.js - agent files over the Worker's AGENT_FILE_MAX_MB are saved from this page (#87; needs saveAttachments)
  routeCheckBanner: true,     // web/received.js - warn when a "[route: …]" message got no "answered-by" confirmation (#89)
  agentMaxFileMB: 3.8,        // per message to the agent; Direct Line rejects uploads over 4 MB
  agentMaxParts: 10,          // bigger files are not sent in chat (still saved to GitHub)
  agentFileTypes: ["docx", "csv", "pdf", "txt", "jpg", "jpeg", "png", "webp", "gif"] // others are zipped
};
