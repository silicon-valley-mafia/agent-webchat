/* agent-webchat TODO #26 / #18, round 4 (2026-11-30 00:25 IST, owner: "continue, deploy more skins and more uis").
 * Adds 10 more skins and 7 more layouts (full redesigns) to window.AgentSkins / AgentSkinOrder, same way as skins2/3.js.
 * Loaded after skins3.js and before looks.js / app.js. Page colours and layout rules are in skins4.css.
 * Every colour pair was checked for WCAG AA (4.5:1) before shipping (worker/test/skins26d.test.js re-checks them).
 * Inspired-by conventions only - no logos, product names or copied assets. */
(function () {
  var S = window.AgentSkins = window.AgentSkins || { classic: { label: "Classic" } };
  var O = window.AgentSkinOrder = window.AgentSkinOrder || Object.keys(S);
  // undefined (not ""): Web Chat treats any string as "has an avatar"
  var NOAVATAR = { botAvatarInitials: undefined, botAvatarImage: undefined, userAvatarInitials: undefined, userAvatarImage: undefined };
  function x(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }
  var MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
  var SERIF = "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, serif";
  var SANS = "'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif";
  var ROUND = { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 14, bubbleFromUserBorderRadius: 14 };
  var SOFT = { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 10, bubbleFromUserBorderRadius: 10 };

  // palette -> styleOptions: page bg, reply bubble, text, prompt bubble, prompt text, accent, muted, border
  function pal(p) {
    var o = {
      accent: p.ac, backgroundColor: p.bg, bubbleBackground: p.bb, bubbleTextColor: p.tx,
      bubbleFromUserBackground: p.ub, bubbleFromUserTextColor: p.ut, botAvatarBackgroundColor: p.ac,
      sendBoxBackground: p.sb || p.bb, sendBoxTextColor: p.tx, sendBoxButtonColor: p.ac,
      sendBoxBorderTop: "solid 1px " + p.bd, subtle: p.mu, timestampColor: p.mu
    };
    if (p.bc) o.bubbleBorderColor = p.bc;
    return o;
  }

  var MORE = {
    // ---------- skins (colours / fonts) ----------
    aurora: {
      label: "Aurora (teal to violet northern lights)", all: ROUND,
      light: pal({ bg: "#f4fbfb", bb: "#ffffff", tx: "#10263a", ub: "#0f766e", ut: "#ffffff", ac: "#0f766e", mu: "#4f6b78", bd: "#d4ecec" }),
      dark: pal({ bg: "#070d1a", bb: "#0e1729", tx: "#e2f3f5", ub: "#5b21b6", ut: "#ffffff", ac: "#5eead4", mu: "#8fa9bd", bd: "#1c2a44" })
    },
    dune: {
      label: "Dune (warm sand and terracotta)", all: SOFT,
      light: pal({ bg: "#f8f1e7", bb: "#fffaf3", tx: "#3b2414", ub: "#a4471f", ut: "#ffffff", ac: "#a4471f", mu: "#77593f", bd: "#ead9c2" }),
      dark: pal({ bg: "#1a120c", bb: "#241a12", tx: "#f1e2cf", ub: "#7c3416", ut: "#fff1e3", ac: "#e8a06f", mu: "#b39880", bd: "#3c2c1f" })
    },
    matcha: {
      label: "Matcha (soft tea green and cream)", all: ROUND,
      light: pal({ bg: "#f6f8ee", bb: "#ffffff", tx: "#24301a", ub: "#dfe8c6", ut: "#24301a", ac: "#4d7c0f", mu: "#5d6b4a", bd: "#e1e8cf" }),
      dark: pal({ bg: "#10140b", bb: "#171d10", tx: "#e4ecd3", ub: "#3f5a1c", ut: "#f3f8e8", ac: "#a3c45f", mu: "#9aa785", bd: "#2a3320" })
    },
    cobalt: {
      label: "Cobalt (deep blue with bright cyan)",
      all: { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6 },
      light: pal({ bg: "#f1f5ff", bb: "#ffffff", tx: "#0b1b45", ub: "#1e40af", ut: "#ffffff", ac: "#1e40af", mu: "#4b5b84", bd: "#d6e0fb" }),
      dark: pal({ bg: "#06112e", bb: "#0b1a42", tx: "#e3ecff", ub: "#1e3a8a", ut: "#ffffff", ac: "#22d3ee", mu: "#8fa3cf", bd: "#1c2d5c" })
    },
    rosegold: {
      label: "Rose gold (blush with metallic warmth)", all: x(ROUND, { bubbleBorderRadius: 18, bubbleFromUserBorderRadius: 18 }),
      light: pal({ bg: "#fbf4f1", bb: "#ffffff", tx: "#3a2420", ub: "#f2d4cb", ut: "#3a2420", ac: "#a0524a", mu: "#7a5d57", bd: "#f0ddd6" }),
      dark: pal({ bg: "#1a1312", bb: "#231a19", tx: "#f3e3df", ub: "#6b3b35", ut: "#fff0ec", ac: "#e8a598", mu: "#b39a95", bd: "#3d2d2a" })
    },
    olive: {
      label: "Olive (muted military green, calm)",
      all: { primaryFont: SANS, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 4, bubbleFromUserBorderRadius: 4 },
      light: pal({ bg: "#f3f3ea", bb: "#fbfbf5", tx: "#262a17", ub: "#4d5a24", ut: "#ffffff", ac: "#4d5a24", mu: "#5f6449", bd: "#dddfc9", bc: "#dddfc9" }),
      dark: pal({ bg: "#12140c", bb: "#1a1d12", tx: "#e5e8d3", ub: "#3d4720", ut: "#f7f9ea", ac: "#b5c27a", mu: "#9ea287", bd: "#2d3220", bc: "#2d3220" })
    },
    berry: {
      label: "Berry (deep magenta and plum)", all: ROUND,
      light: pal({ bg: "#fcf3f8", bb: "#ffffff", tx: "#3b0f2c", ub: "#9d174d", ut: "#ffffff", ac: "#9d174d", mu: "#7a5068", bd: "#f3d7e6" }),
      dark: pal({ bg: "#16080f", bb: "#200d17", tx: "#fbe4f0", ub: "#831843", ut: "#ffffff", ac: "#f472b6", mu: "#bf93a9", bd: "#3e1a2c" })
    },
    graphite: {
      label: "Graphite (pencil greys, very quiet)",
      all: { bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1, bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8 },
      light: pal({ bg: "#f4f4f5", bb: "#ffffff", tx: "#18181b", ub: "#e4e4e7", ut: "#18181b", ac: "#3f3f46", mu: "#5f5f67", bd: "#e4e4e7", bc: "#d4d4d8" }),
      dark: pal({ bg: "#111113", bb: "#1a1a1d", tx: "#e4e4e7", ub: "#2e2e33", ut: "#f4f4f5", ac: "#d4d4d8", mu: "#a1a1aa", bd: "#2a2a2e", bc: "#2e2e33" })
    },
    peach: {
      label: "Peach (soft apricot, friendly)", all: x(ROUND, { bubbleBorderRadius: 16, bubbleFromUserBorderRadius: 16 }),
      light: pal({ bg: "#fff6f0", bb: "#ffffff", tx: "#3d2417", ub: "#ffd8bf", ut: "#3d2417", ac: "#b4501f", mu: "#7d5e4e", bd: "#fbe1d0" }),
      dark: pal({ bg: "#1a110c", bb: "#241812", tx: "#fbe6d8", ub: "#7a3c1c", ut: "#fff1e8", ac: "#fdba8c", mu: "#b89a88", bd: "#3d2a1f" })
    },
    lagoon: {
      label: "Lagoon (turquoise water and white sand)", all: ROUND,
      light: pal({ bg: "#f0fbfb", bb: "#ffffff", tx: "#0c3036", ub: "#0e7490", ut: "#ffffff", ac: "#0e7490", mu: "#4a6c72", bd: "#cdeef0" }),
      dark: pal({ bg: "#041418", bb: "#082027", tx: "#d9f4f6", ub: "#155e75", ut: "#ffffff", ac: "#67e8f9", mu: "#86aeb4", bd: "#123840" })
    },

    // ---------- layouts (full redesigns) ----------
    widget: {
      label: "Widget (small chat window docked bottom-right, like a help widget)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 16, bubbleFromUserBorderRadius: 16 }, NOAVATAR),
      light: { accent: "#2563eb", backgroundColor: "#ffffff", bubbleBackground: "#f1f5f9", bubbleTextColor: "#0f172a", bubbleFromUserBackground: "#2563eb", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#ffffff", sendBoxTextColor: "#0f172a", subtle: "#5b6678", timestampColor: "#5b6678" },
      dark: { accent: "#93c5fd", backgroundColor: "#0f172a", bubbleBackground: "#1e293b", bubbleTextColor: "#e2e8f0", bubbleFromUserBackground: "#1d4ed8", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#0f172a", sendBoxTextColor: "#e2e8f0", subtle: "#94a3b8", timestampColor: "#94a3b8" }
    },
    letter: {
      label: "Letter (answers on writing paper, serif, drop capitals)", layout: true,
      all: x({ primaryFont: SERIF, bubbleBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 4, bubbleMaxWidth: 4000 }, NOAVATAR),
      light: { accent: "#7c2d12", backgroundColor: "#fdfaf3", bubbleTextColor: "#2b2118", bubbleFromUserBackground: "#f1e9d8", bubbleFromUserTextColor: "#2b2118", sendBoxBackground: "#fdfaf3", sendBoxTextColor: "#2b2118", subtle: "#6b5a48", timestampColor: "#6b5a48" },
      dark: { accent: "#f0b48a", backgroundColor: "#1b1712", bubbleTextColor: "#eee4d3", bubbleFromUserBackground: "#2e271f", bubbleFromUserTextColor: "#f6eddc", sendBoxBackground: "#1b1712", sendBoxTextColor: "#eee4d3", subtle: "#a8998a", timestampColor: "#a8998a" }
    },
    thread: {
      label: "Thread (forum posts: numbered cards with a header strip)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1, bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6, bubbleMaxWidth: 4000 }, NOAVATAR),
      light: { accent: "#0969da", backgroundColor: "#f6f8fa", bubbleBackground: "#ffffff", bubbleBorderColor: "#d0d7de", bubbleTextColor: "#1f2328", bubbleFromUserBackground: "#ffffff", bubbleFromUserBorderColor: "#54aeff", bubbleFromUserTextColor: "#1f2328", sendBoxBackground: "#ffffff", sendBoxTextColor: "#1f2328", subtle: "#59636e", timestampColor: "#59636e" },
      dark: { accent: "#4493f8", backgroundColor: "#0d1117", bubbleBackground: "#151b23", bubbleBorderColor: "#3d444d", bubbleTextColor: "#e6edf3", bubbleFromUserBackground: "#151b23", bubbleFromUserBorderColor: "#1f6feb", bubbleFromUserTextColor: "#e6edf3", sendBoxBackground: "#151b23", sendBoxTextColor: "#e6edf3", subtle: "#9198a1", timestampColor: "#9198a1" }
    },
    spotlight: {
      label: "Spotlight (latest exchange bright, older turns dimmed until hovered)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 12, bubbleFromUserBorderRadius: 12, bubbleMaxWidth: 900 }, NOAVATAR),
      light: { accent: "#7c3aed", backgroundColor: "#fafafa", bubbleBackground: "#ffffff", bubbleTextColor: "#18181b", bubbleFromUserBackground: "#ede9fe", bubbleFromUserTextColor: "#2e1065", sendBoxBackground: "#ffffff", sendBoxTextColor: "#18181b", subtle: "#5f5f67", timestampColor: "#5f5f67" },
      dark: { accent: "#c4b5fd", backgroundColor: "#09090b", bubbleBackground: "#18181b", bubbleTextColor: "#f4f4f5", bubbleFromUserBackground: "#2e1065", bubbleFromUserTextColor: "#ede9fe", sendBoxBackground: "#18181b", sendBoxTextColor: "#f4f4f5", subtle: "#a1a1aa", timestampColor: "#a1a1aa" }
    },
    ledger: {
      label: "Ledger (green-ruled accounting paper, monospace)", layout: true,
      all: x({ primaryFont: MONO, bubbleBackground: "transparent", bubbleFromUserBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleMaxWidth: 4000 }, NOAVATAR),
      light: { accent: "#166534", backgroundColor: "#f7fbf3", bubbleTextColor: "#1c2b1a", bubbleFromUserTextColor: "#14532d", sendBoxBackground: "#f7fbf3", sendBoxTextColor: "#1c2b1a", subtle: "#4e6249", timestampColor: "#4e6249" },
      dark: { accent: "#86efac", backgroundColor: "#0b130c", bubbleTextColor: "#dcebd8", bubbleFromUserTextColor: "#bbf7d0", sendBoxBackground: "#0b130c", sendBoxTextColor: "#dcebd8", subtle: "#8fa88a", timestampColor: "#8fa88a" }
    },
    postit: {
      label: "Sticky notes (answers on yellow notes pinned to a cork board)", layout: true,
      all: x({ primaryFont: "'Segoe Print', 'Bradley Hand', 'Comic Neue', 'Trebuchet MS', system-ui, sans-serif", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 2, bubbleFromUserBorderRadius: 2 }, NOAVATAR),
      light: { accent: "#9a3412", backgroundColor: "#c9a57a", bubbleBackground: "#fff59d", bubbleTextColor: "#2a2310", bubbleFromUserBackground: "#bfe3ff", bubbleFromUserTextColor: "#0f2a40", sendBoxBackground: "#fffbe6", sendBoxTextColor: "#2a2310", subtle: "#2a2310", timestampColor: "#2a2310" },
      dark: { accent: "#fbbf24", backgroundColor: "#2b2016", bubbleBackground: "#4a4316", bubbleTextColor: "#fff8d1", bubbleFromUserBackground: "#173a57", bubbleFromUserTextColor: "#e0f2ff", sendBoxBackground: "#3a2d1f", sendBoxTextColor: "#fff8d1", subtle: "#e8d9b8", timestampColor: "#e8d9b8" }
    },
    theater: {
      label: "Theater (dark stage, large centred captions, cinema letterbox)", layout: true,
      all: x({ primaryFont: SANS, bubbleBackground: "transparent", bubbleFromUserBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleMaxWidth: 1000 }, NOAVATAR),
      light: { accent: "#fbbf24", backgroundColor: "#111111", bubbleTextColor: "#f5f5f5", bubbleFromUserTextColor: "#fde68a", sendBoxBackground: "#1c1c1c", sendBoxTextColor: "#f5f5f5", sendBoxButtonColor: "#fbbf24", subtle: "#a3a3a3", timestampColor: "#a3a3a3" },
      dark: { accent: "#fbbf24", backgroundColor: "#000000", bubbleTextColor: "#e5e5e5", bubbleFromUserTextColor: "#fcd34d", sendBoxBackground: "#121212", sendBoxTextColor: "#e5e5e5", sendBoxButtonColor: "#fbbf24", subtle: "#a3a3a3", timestampColor: "#a3a3a3" }
    }
  };

  var NEW = ["aurora", "dune", "matcha", "cobalt", "rosegold", "olive", "berry", "graphite", "peach", "lagoon",
    "widget", "letter", "thread", "spotlight", "ledger", "postit", "theater"];
  NEW.forEach(function (k) {
    if (!S[k]) S[k] = MORE[k];
    if (O.indexOf(k) < 0) O.push(k);
  });
  window.AgentSkins4 = NEW.slice();
})();
