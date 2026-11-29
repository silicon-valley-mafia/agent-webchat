/* agent-webchat TODO #26 / #18, round 2 (2026-11-29 22:44 IST, owner: "deploy more skins and more uis").
 * Adds 10 more skins and 7 more layouts (full redesigns) to window.AgentSkins / AgentSkinOrder. Loaded right after
 * skins.js and before looks.js / app.js, so the 🎨 menu and app.js see them like the first ones. Page colours and
 * layout rules are in skins2.css. Inspired-by conventions only - no logos, product names or copied assets. */
(function () {
  var S = window.AgentSkins = window.AgentSkins || { classic: { label: "Classic" } };
  var O = window.AgentSkinOrder = window.AgentSkinOrder || Object.keys(S);
  var NOAVATAR = { botAvatarInitials: "", botAvatarImage: undefined, userAvatarInitials: "", userAvatarImage: undefined };
  function x(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }
  var MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
  var SERIF = "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, serif";
  var SANS = "'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif";
  var ROUND = { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 14, bubbleFromUserBorderRadius: 14 };

  // a colour skin from a small palette: page bg, reply bubble, text, prompt bubble, prompt text, accent, muted, border
  function pal(p) {
    return {
      accent: p.ac, backgroundColor: p.bg, bubbleBackground: p.bb, bubbleTextColor: p.tx,
      bubbleFromUserBackground: p.ub, bubbleFromUserTextColor: p.ut, botAvatarBackgroundColor: p.ac,
      sendBoxBackground: p.sb || p.bb, sendBoxTextColor: p.tx, sendBoxButtonColor: p.ac,
      sendBoxBorderTop: "solid 1px " + p.bd, subtle: p.mu, timestampColor: p.mu
    };
  }

  var MORE = {
    // ---------- skins (colours / fonts) ----------
    ocean: {
      label: "Ocean (deep blues, aqua prompts)", all: ROUND,
      light: pal({ bg: "#eef7fb", bb: "#ffffff", tx: "#0b2a3c", ub: "#0e7490", ut: "#ffffff", ac: "#0e7490", mu: "#4b6b7d", bd: "#cfe6f0" }),
      dark: pal({ bg: "#06141d", bb: "#0b2230", tx: "#d7eef7", ub: "#155e75", ut: "#ffffff", ac: "#22d3ee", mu: "#7fa6b8", bd: "#16384a" })
    },
    sunset: {
      label: "Sunset (warm orange and coral)", all: ROUND,
      light: pal({ bg: "#fff5ee", bb: "#ffffff", tx: "#3a1d10", ub: "#ea580c", ut: "#ffffff", ac: "#c2410c", mu: "#8a5a44", bd: "#fbd9c4" }),
      dark: pal({ bg: "#1a0d08", bb: "#26140c", tx: "#fde6d8", ub: "#9a3412", ut: "#ffffff", ac: "#fb923c", mu: "#c08b72", bd: "#45251a" })
    },
    midnight: {
      label: "Midnight (indigo night, soft glow)", all: ROUND,
      light: pal({ bg: "#eef0fb", bb: "#ffffff", tx: "#1e1b4b", ub: "#4338ca", ut: "#ffffff", ac: "#4338ca", mu: "#5b5f8a", bd: "#d9dcf5" }),
      dark: pal({ bg: "#0a0b1e", bb: "#12142e", tx: "#e0e3ff", ub: "#3730a3", ut: "#ffffff", ac: "#818cf8", mu: "#9095c4", bd: "#23264a" })
    },
    neon: {
      label: "Neon (dark city lights, magenta + cyan)",
      all: { primaryFont: SANS, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1, bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6 },
      light: x(pal({ bg: "#fdf4ff", bb: "#ffffff", tx: "#2e1065", ub: "#c026d3", ut: "#ffffff", ac: "#c026d3", mu: "#7e5a9b", bd: "#f0d4fa" }), { bubbleBorderColor: "#f0d4fa", bubbleFromUserBorderColor: "#c026d3" }),
      dark: x(pal({ bg: "#07040f", bb: "#0f0a1f", tx: "#f5e9ff", ub: "#2a0a3d", ut: "#ff7af6", ac: "#22e5ff", mu: "#a58fc2", bd: "#3b1d5c" }), { bubbleBorderColor: "#22e5ff", bubbleFromUserBorderColor: "#ff2fd6" })
    },
    lavender: {
      label: "Lavender (soft lilac, calm)", all: ROUND,
      light: pal({ bg: "#f6f3fc", bb: "#ffffff", tx: "#2f2545", ub: "#e9e0fa", ut: "#2f2545", ac: "#7c5cc4", mu: "#7a6e93", bd: "#e4dcf5" }),
      dark: pal({ bg: "#17131f", bb: "#201a2c", tx: "#ebe4f8", ub: "#3a2f55", ut: "#ebe4f8", ac: "#b9a2f0", mu: "#a196b8", bd: "#342b47" })
    },
    coffee: {
      label: "Coffee (browns and cream)",
      all: { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8 },
      light: pal({ bg: "#f5efe8", bb: "#fffaf4", tx: "#3b2a1e", ub: "#6f4e37", ut: "#fffaf4", ac: "#6f4e37", mu: "#8b7262", bd: "#e6d8c9" }),
      dark: pal({ bg: "#1a1410", bb: "#241b15", tx: "#efe3d6", ub: "#5a3e2b", ut: "#fff4e8", ac: "#d2a679", mu: "#a8907c", bd: "#3a2c22" })
    },
    mono: {
      label: "Monochrome (greys only, no colour)",
      all: { bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6 },
      light: x(pal({ bg: "#f4f4f4", bb: "#ffffff", tx: "#111111", ub: "#222222", ut: "#ffffff", ac: "#222222", mu: "#666666", bd: "#dddddd" }), { bubbleBorderColor: "#dddddd" }),
      dark: x(pal({ bg: "#0e0e0e", bb: "#161616", tx: "#eeeeee", ub: "#e5e5e5", ut: "#111111", ac: "#e5e5e5", mu: "#999999", bd: "#2a2a2a" }), { bubbleBorderColor: "#2a2a2a" })
    },
    amber: {
      label: "Amber screen (retro monospace, amber on black)",
      all: { primaryFont: MONO, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1 },
      light: x(pal({ bg: "#fbf6ea", bb: "#fffdf6", tx: "#5a3d00", ub: "#fff1cc", ut: "#5a3d00", ac: "#b45309", mu: "#8a6a2a", bd: "#e8d6a8" }), { bubbleBorderColor: "#e8d6a8", bubbleFromUserBorderColor: "#b45309" }),
      dark: x(pal({ bg: "#000000", bb: "#0a0700", tx: "#ffb000", ub: "#1a1200", ut: "#ffc94d", ac: "#ffb000", mu: "#b37b00", bd: "#3d2a00" }), { bubbleBorderColor: "#3d2a00", bubbleFromUserBorderColor: "#ffb000" })
    },
    pastel: {
      label: "Pastel (mint, peach and sky)", all: x(ROUND, { bubbleBorderRadius: 18, bubbleFromUserBorderRadius: 18 }),
      light: pal({ bg: "#f3fbf8", bb: "#ffffff", tx: "#28323a", ub: "#ffe4d6", ut: "#3a2a22", ac: "#2f9e8f", mu: "#6b7a80", bd: "#d8efe8" }),
      dark: pal({ bg: "#141a1d", bb: "#1b2327", tx: "#e6eef0", ub: "#4a3a34", ut: "#ffe9de", ac: "#6fd6c5", mu: "#93a4aa", bd: "#2a3439" })
    },
    slate: {
      label: "Slate (calm business grey-blue)",
      all: { bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8 },
      light: x(pal({ bg: "#f1f5f9", bb: "#ffffff", tx: "#0f172a", ub: "#334155", ut: "#ffffff", ac: "#334155", mu: "#64748b", bd: "#e2e8f0" }), { bubbleBorderColor: "#e2e8f0" }),
      dark: x(pal({ bg: "#0b1120", bb: "#111827", tx: "#e2e8f0", ub: "#334155", ut: "#f8fafc", ac: "#94a3b8", mu: "#94a3b8", bd: "#1e293b" }), { bubbleBorderColor: "#1e293b" })
    },

    // ---------- layouts (full redesigns) ----------
    glass: {
      label: "Glass (frosted panels over a colour backdrop)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 16, bubbleFromUserBorderRadius: 16, sendBoxBorderTop: "none" }, NOAVATAR),
      light: {
        accent: "#6d28d9", backgroundColor: "transparent", bubbleBackground: "rgba(255,255,255,0.62)", bubbleBorderColor: "rgba(255,255,255,0.8)",
        bubbleTextColor: "#1f1535", bubbleFromUserBackground: "rgba(109,40,217,0.82)", bubbleFromUserTextColor: "#ffffff",
        sendBoxBackground: "rgba(255,255,255,0.7)", sendBoxTextColor: "#1f1535", subtle: "#5b5277", timestampColor: "#5b5277"
      },
      dark: {
        accent: "#c4b5fd", backgroundColor: "transparent", bubbleBackground: "rgba(20,16,36,0.55)", bubbleBorderColor: "rgba(255,255,255,0.12)",
        bubbleTextColor: "#f1edff", bubbleFromUserBackground: "rgba(124,58,237,0.6)", bubbleFromUserTextColor: "#ffffff",
        sendBoxBackground: "rgba(20,16,36,0.65)", sendBoxTextColor: "#f1edff", subtle: "#b7aed6", timestampColor: "#b7aed6"
      }
    },
    float: {
      label: "Floating bar (header as a floating pill, chat edge to edge)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 18, bubbleFromUserBorderRadius: 18, sendBoxBorderTop: "none" }, NOAVATAR),
      light: { accent: "#2563eb", backgroundColor: "#ffffff", bubbleBackground: "#f3f4f6", bubbleTextColor: "#111827", bubbleFromUserBackground: "#2563eb", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#f3f4f6", sendBoxTextColor: "#111827" },
      dark: { accent: "#60a5fa", backgroundColor: "#0a0a0a", bubbleBackground: "#1a1a1a", bubbleTextColor: "#ededed", bubbleFromUserBackground: "#1d4ed8", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#1a1a1a", sendBoxTextColor: "#ededed" }
    },
    notebook: {
      label: "Notebook (numbered In / Out cells, like a lab notebook)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderRadius: 2, bubbleFromUserBorderRadius: 2, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1, bubbleMaxWidth: 1400 }, NOAVATAR),
      light: {
        accent: "#f57c00", backgroundColor: "#ffffff", bubbleBackground: "#ffffff", bubbleBorderColor: "#e0e0e0", bubbleTextColor: "#212121",
        bubbleFromUserBackground: "#f7f7f7", bubbleFromUserBorderColor: "#cfcfcf", bubbleFromUserTextColor: "#212121",
        sendBoxBackground: "#f7f7f7", sendBoxTextColor: "#212121", sendBoxBorderTop: "solid 1px #e0e0e0"
      },
      dark: {
        accent: "#ffa94d", backgroundColor: "#111111", bubbleBackground: "#111111", bubbleBorderColor: "#333333", bubbleTextColor: "#e0e0e0",
        bubbleFromUserBackground: "#1c1c1c", bubbleFromUserBorderColor: "#444444", bubbleFromUserTextColor: "#e0e0e0",
        sendBoxBackground: "#1c1c1c", sendBoxTextColor: "#e0e0e0", sendBoxBorderTop: "solid 1px #333333"
      }
    },
    timeline: {
      label: "Timeline (one line down the left, each message a stop on it)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 10, bubbleFromUserBorderRadius: 10, bubbleMaxWidth: 1000 }, NOAVATAR),
      light: { accent: "#0d9488", backgroundColor: "#f8fafc", bubbleBackground: "#ffffff", bubbleTextColor: "#0f172a", bubbleFromUserBackground: "#ccfbf1", bubbleFromUserTextColor: "#134e4a", sendBoxBackground: "#ffffff", sendBoxTextColor: "#0f172a" },
      dark: { accent: "#2dd4bf", backgroundColor: "#0b1116", bubbleBackground: "#121a21", bubbleTextColor: "#e2e8f0", bubbleFromUserBackground: "#134e4a", bubbleFromUserTextColor: "#ccfbf1", sendBoxBackground: "#121a21", sendBoxTextColor: "#e2e8f0" }
    },
    magazine: {
      label: "Magazine (big serif type, drop capitals, ruled columns)", layout: true,
      all: x({ primaryFont: SERIF, bubbleBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleMaxWidth: 900, sendBoxBorderTop: "none" }, NOAVATAR),
      light: { accent: "#b91c1c", backgroundColor: "#fffdf9", bubbleTextColor: "#1c1917", bubbleFromUserBackground: "transparent", bubbleFromUserTextColor: "#1c1917", sendBoxBackground: "#ffffff", sendBoxTextColor: "#1c1917" },
      dark: { accent: "#f87171", backgroundColor: "#12100e", bubbleTextColor: "#f5f0e8", bubbleFromUserBackground: "transparent", bubbleFromUserTextColor: "#f5f0e8", sendBoxBackground: "#1c1916", sendBoxTextColor: "#f5f0e8" }
    },
    retro: {
      label: "Retro desktop (grey bevelled windows, title bar)", layout: true,
      all: { primaryFont: "Tahoma, Verdana, 'Segoe UI', sans-serif", bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleBorderWidth: 2, bubbleFromUserBorderWidth: 2, sendBoxBorderTop: "solid 2px #808080" },
      light: {
        accent: "#000080", backgroundColor: "#c0c0c0", bubbleBackground: "#ffffff", bubbleBorderColor: "#808080", bubbleTextColor: "#000000",
        bubbleFromUserBackground: "#ffffe1", bubbleFromUserBorderColor: "#808080", bubbleFromUserTextColor: "#000000", botAvatarBackgroundColor: "#000080",
        sendBoxBackground: "#ffffff", sendBoxTextColor: "#000000", subtle: "#404040", timestampColor: "#404040"
      },
      dark: {
        accent: "#00a0a0", backgroundColor: "#2b2b2b", bubbleBackground: "#1e1e1e", bubbleBorderColor: "#5a5a5a", bubbleTextColor: "#e6e6e6",
        bubbleFromUserBackground: "#303018", bubbleFromUserBorderColor: "#5a5a5a", bubbleFromUserTextColor: "#f0f0d0", botAvatarBackgroundColor: "#006060",
        sendBoxBackground: "#1e1e1e", sendBoxTextColor: "#e6e6e6", sendBoxBorderTop: "solid 2px #5a5a5a", subtle: "#b0b0b0", timestampColor: "#b0b0b0"
      }
    },
    wide: {
      label: "Wide (edge-to-edge messages for big screens and tables)", layout: true,
      all: x({ bubbleMaxWidth: 4000, bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6 }, NOAVATAR)
    }
  };

  var NEW = ["ocean", "sunset", "midnight", "neon", "lavender", "coffee", "mono", "amber", "pastel", "slate",
    "glass", "float", "notebook", "timeline", "magazine", "retro", "wide"];
  NEW.forEach(function (k) {
    if (!S[k]) S[k] = MORE[k];
    if (O.indexOf(k) < 0) O.push(k);
  });
  window.AgentSkins2 = NEW.slice();
})();
