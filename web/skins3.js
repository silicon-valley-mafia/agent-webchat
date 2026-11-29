/* agent-webchat TODO #26 / #18, round 3 (2026-11-29 23:20 IST, owner again: "continue, deploy more skins and more UIs").
 * Adds 10 more skins and 7 more layouts (full redesigns) to window.AgentSkins / AgentSkinOrder, same way as skins2.js.
 * Loaded after skins2.js and before looks.js / app.js. Page colours and layout rules are in skins3.css.
 * Inspired-by conventions only - no logos, product names or copied assets. */
(function () {
  var S = window.AgentSkins = window.AgentSkins || { classic: { label: "Classic" } };
  var O = window.AgentSkinOrder = window.AgentSkinOrder || Object.keys(S);
  var NOAVATAR = { botAvatarInitials: "", botAvatarImage: undefined, userAvatarInitials: "", userAvatarImage: undefined };
  function x(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }
  var MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
  var SERIF = "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, serif";
  var SANS = "'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif";
  var ROUND = { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 14, bubbleFromUserBorderRadius: 14 };
  var SQUARE = { bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 4, bubbleFromUserBorderRadius: 4 };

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
    sakura: {
      label: "Sakura (cherry-blossom pink and soft grey)", all: ROUND,
      light: pal({ bg: "#fff7f9", bb: "#ffffff", tx: "#3d2b33", ub: "#f9c6d3", ut: "#4a1f2e", ac: "#d6336c", mu: "#8c6b77", bd: "#f6dbe3" }),
      dark: pal({ bg: "#1b1216", bb: "#24181e", tx: "#f6e6ec", ub: "#5c2a3c", ut: "#ffe3ec", ac: "#f783ac", mu: "#b8939f", bd: "#3d2630" })
    },
    mint: {
      label: "Mint (fresh green and white)", all: ROUND,
      light: pal({ bg: "#f2fbf7", bb: "#ffffff", tx: "#12372a", ub: "#10b981", ut: "#ffffff", ac: "#059669", mu: "#4f7a69", bd: "#d3efe3" }),
      dark: pal({ bg: "#07160f", bb: "#0d2018", tx: "#d8f5e8", ub: "#047857", ut: "#ffffff", ac: "#34d399", mu: "#7fb39c", bd: "#173a2b" })
    },
    ember: {
      label: "Ember (charcoal with glowing red-orange)",
      all: { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8 },
      light: pal({ bg: "#faf6f4", bb: "#ffffff", tx: "#2a1a14", ub: "#dc2626", ut: "#ffffff", ac: "#b91c1c", mu: "#7d625a", bd: "#eddcd6" }),
      dark: pal({ bg: "#120c0a", bb: "#1c1411", tx: "#f3e3dc", ub: "#7f1d1d", ut: "#ffe4d6", ac: "#f97316", mu: "#ae8a7d", bd: "#352520" })
    },
    arctic: {
      label: "Arctic (icy white and pale blue)", all: ROUND,
      light: pal({ bg: "#f5fafd", bb: "#ffffff", tx: "#102a43", ub: "#dbeefe", ut: "#0b3a5d", ac: "#0284c7", mu: "#5b7a93", bd: "#dceaf5" }),
      dark: pal({ bg: "#0a141c", bb: "#0f1d28", tx: "#e1f0fb", ub: "#123a56", ut: "#e1f0fb", ac: "#7dd3fc", mu: "#8aa7bd", bd: "#1b3345" })
    },
    sepia: {
      label: "Sepia (old photograph, easy on the eyes)",
      all: { primaryFont: SERIF, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6 },
      light: pal({ bg: "#f4ecd8", bb: "#f9f3e3", tx: "#433422", ub: "#e5d6b5", ut: "#433422", ac: "#8b5e34", mu: "#806a4f", bd: "#e0d0ad" }),
      dark: pal({ bg: "#1f1a12", bb: "#28221a", tx: "#e8dcc4", ub: "#4a3d2b", ut: "#f1e6d0", ac: "#d4a373", mu: "#a8957a", bd: "#3c3326" })
    },
    grape: {
      label: "Grape (rich purple)", all: ROUND,
      light: pal({ bg: "#f8f4fd", bb: "#ffffff", tx: "#2a1442", ub: "#7e22ce", ut: "#ffffff", ac: "#7e22ce", mu: "#6f5a87", bd: "#e9dcf8" }),
      dark: pal({ bg: "#120a1c", bb: "#1b1029", tx: "#efe4fb", ub: "#581c87", ut: "#ffffff", ac: "#c084fc", mu: "#a48fbf", bd: "#33204b" })
    },
    citrus: {
      label: "Citrus (lemon and lime, bright)", all: x(ROUND, { bubbleBorderRadius: 16, bubbleFromUserBorderRadius: 16 }),
      light: pal({ bg: "#fefce8", bb: "#ffffff", tx: "#2b2a0e", ub: "#a3e635", ut: "#1f2a05", ac: "#65a30d", mu: "#77733f", bd: "#f2eeb8" }),
      dark: pal({ bg: "#14140a", bb: "#1d1d0f", tx: "#f4f2d6", ub: "#4d7c0f", ut: "#f7fee7", ac: "#facc15", mu: "#aaa678", bd: "#35341a" })
    },
    steel: {
      label: "Steel (industrial grey with orange)", all: SQUARE,
      light: pal({ bg: "#eef0f2", bb: "#ffffff", tx: "#1f2933", ub: "#3e4c59", ut: "#ffffff", ac: "#ea580c", mu: "#616e7c", bd: "#d9dde1", bc: "#d9dde1" }),
      dark: pal({ bg: "#13171b", bb: "#1c2228", tx: "#e4e7eb", ub: "#3e4c59", ut: "#ffffff", ac: "#fb923c", mu: "#9aa5b1", bd: "#2b333b", bc: "#2b333b" })
    },
    ink: {
      label: "Ink and gold (navy with gold accents)",
      all: { primaryFont: SERIF, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 4, bubbleFromUserBorderRadius: 4 },
      light: pal({ bg: "#f7f5ef", bb: "#ffffff", tx: "#14213d", ub: "#14213d", ut: "#fcd581", ac: "#b08900", mu: "#5c6378", bd: "#e6e0cc", bc: "#e6e0cc" }),
      dark: pal({ bg: "#0a1022", bb: "#101a33", tx: "#e9e4d4", ub: "#1d2a4d", ut: "#fcd581", ac: "#fcd581", mu: "#9aa1b8", bd: "#24345c", bc: "#24345c" })
    },
    candy: {
      label: "Candy (playful pink, blue and yellow)", all: x(ROUND, { bubbleBorderRadius: 20, bubbleFromUserBorderRadius: 20 }),
      light: pal({ bg: "#fff8fd", bb: "#eef6ff", tx: "#2d1e3a", ub: "#ff6fb5", ut: "#ffffff", ac: "#ff4fa3", mu: "#7d6a8f", bd: "#fde1f0" }),
      dark: pal({ bg: "#160d1a", bb: "#1c2235", tx: "#f8e9f6", ub: "#b0306f", ut: "#ffffff", ac: "#ffd23f", mu: "#ae97b8", bd: "#3a2540" })
    },

    // ---------- layouts (full redesigns) ----------
    split: {
      label: "Split (your prompts in a left column, answers on the right)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8, bubbleMaxWidth: 4000 }, NOAVATAR),
      light: { accent: "#4f46e5", backgroundColor: "#ffffff", bubbleBackground: "#ffffff", bubbleTextColor: "#111827", bubbleFromUserBackground: "#eef2ff", bubbleFromUserTextColor: "#1e1b4b", sendBoxBackground: "#f9fafb", sendBoxTextColor: "#111827" },
      dark: { accent: "#a5b4fc", backgroundColor: "#0d0f17", bubbleBackground: "#0d0f17", bubbleTextColor: "#e5e7eb", bubbleFromUserBackground: "#1e1b4b", bubbleFromUserTextColor: "#e0e7ff", sendBoxBackground: "#151826", sendBoxTextColor: "#e5e7eb" }
    },
    outline: {
      label: "Outline (plain text, no boxes, like an indented document)", layout: true,
      all: x({ bubbleBackground: "transparent", bubbleFromUserBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleMaxWidth: 4000, sendBoxBorderTop: "none" }, NOAVATAR),
      light: { accent: "#374151", backgroundColor: "#ffffff", bubbleTextColor: "#1f2937", bubbleFromUserTextColor: "#111827", sendBoxBackground: "#ffffff", sendBoxTextColor: "#111827" },
      dark: { accent: "#d1d5db", backgroundColor: "#0f0f10", bubbleTextColor: "#e5e7eb", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#0f0f10", sendBoxTextColor: "#e5e7eb" }
    },
    slides: {
      label: "Slides (each answer a large card, presentation style)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 18, bubbleFromUserBorderRadius: 999, bubbleMaxWidth: 1100 }, NOAVATAR),
      light: { accent: "#0f766e", backgroundColor: "#e7ecef", bubbleBackground: "#ffffff", bubbleTextColor: "#0f172a", bubbleFromUserBackground: "#0f766e", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#ffffff", sendBoxTextColor: "#0f172a" },
      dark: { accent: "#5eead4", backgroundColor: "#0b1013", bubbleBackground: "#162026", bubbleTextColor: "#e2e8f0", bubbleFromUserBackground: "#115e59", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#162026", sendBoxTextColor: "#e2e8f0" }
    },
    receipt: {
      label: "Receipt (narrow paper roll, monospace, dashed tear lines)", layout: true,
      all: x({ primaryFont: MONO, bubbleBackground: "transparent", bubbleFromUserBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, sendBoxBorderTop: "dashed 1px #9ca3af" }, NOAVATAR),
      light: { accent: "#111827", backgroundColor: "#fffef9", bubbleTextColor: "#1f2937", bubbleFromUserTextColor: "#111827", sendBoxBackground: "#fffef9", sendBoxTextColor: "#111827" },
      dark: { accent: "#e5e7eb", backgroundColor: "#1a1a17", bubbleTextColor: "#e7e5df", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#1a1a17", sendBoxTextColor: "#e7e5df", sendBoxBorderTop: "dashed 1px #57534e" }
    },
    blueprint: {
      label: "Blueprint (white lines on a blue grid, technical drawing)", layout: true,
      all: x({ primaryFont: MONO, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, sendBoxBorderTop: "solid 1px #7fb0e0" }, NOAVATAR),
      light: {
        accent: "#ffffff", backgroundColor: "transparent", bubbleBackground: "#1d4e89", bubbleBorderColor: "#9cc3ea", bubbleTextColor: "#f0f7ff",
        bubbleFromUserBackground: "#0f3460", bubbleFromUserBorderColor: "#ffffff", bubbleFromUserTextColor: "#ffffff",
        sendBoxBackground: "#123f73", sendBoxTextColor: "#ffffff", sendBoxButtonColor: "#ffffff", subtle: "#cfe3f7", timestampColor: "#cfe3f7"
      },
      dark: {
        accent: "#9cc3ea", backgroundColor: "transparent", bubbleBackground: "#0b2340", bubbleBorderColor: "#4f86c0", bubbleTextColor: "#dbeafe",
        bubbleFromUserBackground: "#06182e", bubbleFromUserBorderColor: "#9cc3ea", bubbleFromUserTextColor: "#ffffff",
        sendBoxBackground: "#081c34", sendBoxTextColor: "#dbeafe", sendBoxButtonColor: "#9cc3ea", subtle: "#8fb3d9", timestampColor: "#8fb3d9"
      }
    },
    kiosk: {
      label: "Kiosk (extra-large text and buttons, for touch screens)", layout: true,
      all: x({ primaryFont: SANS, bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 16, bubbleFromUserBorderRadius: 16, paddingRegular: 14, paddingWide: 20, bubbleMinHeight: 48, sendBoxHeight: 64, sendBoxButtonColor: "#1d4ed8" }, NOAVATAR),
      light: { accent: "#1d4ed8", backgroundColor: "#ffffff", bubbleBackground: "#f1f5f9", bubbleTextColor: "#0f172a", bubbleFromUserBackground: "#1d4ed8", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#f1f5f9", sendBoxTextColor: "#0f172a" },
      dark: { accent: "#93c5fd", backgroundColor: "#0b0f19", bubbleBackground: "#172033", bubbleTextColor: "#f1f5f9", bubbleFromUserBackground: "#1d4ed8", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#172033", sendBoxTextColor: "#f1f5f9", sendBoxButtonColor: "#93c5fd" }
    },
    bubbles: {
      label: "Comic bubbles (big speech bubbles with tails, playful)", layout: true,
      all: { primaryFont: "'Comic Neue', 'Trebuchet MS', 'Segoe UI', system-ui, sans-serif", bubbleBorderWidth: 2, bubbleFromUserBorderWidth: 2, bubbleBorderRadius: 22, bubbleFromUserBorderRadius: 22, bubbleNubSize: 10, bubbleFromUserNubSize: 10, bubbleNubOffset: "bottom", bubbleFromUserNubOffset: "bottom" },
      light: {
        accent: "#f97316", backgroundColor: "#fff9e6", bubbleBackground: "#ffffff", bubbleBorderColor: "#1f2937", bubbleTextColor: "#1f2937",
        bubbleFromUserBackground: "#ffe066", bubbleFromUserBorderColor: "#1f2937", bubbleFromUserTextColor: "#1f2937", botAvatarBackgroundColor: "#f97316",
        sendBoxBackground: "#ffffff", sendBoxTextColor: "#1f2937", sendBoxBorderTop: "solid 2px #1f2937"
      },
      dark: {
        accent: "#fbbf24", backgroundColor: "#17131f", bubbleBackground: "#241d31", bubbleBorderColor: "#f5f5f4", bubbleTextColor: "#f5f5f4",
        bubbleFromUserBackground: "#7c5c00", bubbleFromUserBorderColor: "#f5f5f4", bubbleFromUserTextColor: "#fff7d6", botAvatarBackgroundColor: "#c2410c",
        sendBoxBackground: "#241d31", sendBoxTextColor: "#f5f5f4", sendBoxBorderTop: "solid 2px #f5f5f4"
      }
    }
  };

  var NEW = ["sakura", "mint", "ember", "arctic", "sepia", "grape", "citrus", "steel", "ink", "candy",
    "split", "outline", "slides", "receipt", "blueprint", "kiosk", "bubbles"];
  NEW.forEach(function (k) {
    if (!S[k]) S[k] = MORE[k];
    if (O.indexOf(k) < 0) O.push(k);
  });
  window.AgentSkins3 = NEW.slice();
})();
