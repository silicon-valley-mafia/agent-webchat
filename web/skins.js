/* agent-webchat skins (TODO #26): Web Chat styleOptions overrides per skin, used by app.js.
 * Page colours for each skin are in app.css (classic / focus / contrast) and skins.css (everything added 2026-11-29).
 * The 🎨 button opens a menu (web/looks.js) with two groups: "Skins" (colours / fonts) and "Layouts" (full redesigns,
 * `layout: true`). Inspired-by conventions only - no logos, product names or copied assets. */
/**
 * TODO #26: skins. Each skin = CSS variables in app.css / skins.css ([data-skin]) + Web Chat styleOptions overrides here
 * ("all" first, then the light/dark part).
 */
(function () {
  var NOAVATAR = { botAvatarInitials: "", botAvatarImage: undefined, userAvatarInitials: "", userAvatarImage: undefined };
  function x(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }
  var MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
  var SERIF = "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, serif";
  var SANS = "'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif";

  window.AgentSkins = {
    classic: { label: "Classic" },
    focus: {
      label: "Focus (centered, no reply bubbles)",
      all: x({
        bubbleBackground: "transparent", bubbleBorderWidth: 0, bubbleBorderRadius: 0,
        bubbleFromUserBorderWidth: 0, bubbleFromUserBorderRadius: 18
      }, NOAVATAR),
      light: { bubbleFromUserBackground: "#eef0f3", bubbleFromUserTextColor: "#111827", bubbleTextColor: "#111827" },
      dark: { bubbleFromUserBackground: "#1f2937", bubbleFromUserTextColor: "#e5e7eb", bubbleTextColor: "#e5e7eb" }
    },
    contrast: {
      label: "High contrast",
      all: { bubbleBorderWidth: 2, bubbleFromUserBorderWidth: 2, bubbleBorderRadius: 4, bubbleFromUserBorderRadius: 4 },
      light: {
        accent: "#0000cc", backgroundColor: "#ffffff", bubbleBackground: "#ffffff", bubbleTextColor: "#000000", bubbleBorderColor: "#000000",
        bubbleFromUserBackground: "#0000cc", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#000000",
        subtle: "#1f2937", timestampColor: "#1f2937", sendBoxTextColor: "#000000", sendBoxBackground: "#ffffff", sendBoxBorderTop: "solid 2px #000000"
      },
      dark: {
        accent: "#ffff00", backgroundColor: "#000000", bubbleBackground: "#000000", bubbleTextColor: "#ffffff", bubbleBorderColor: "#ffffff",
        bubbleFromUserBackground: "#ffff00", bubbleFromUserTextColor: "#000000", bubbleFromUserBorderColor: "#ffffff",
        subtle: "#e5e7eb", timestampColor: "#e5e7eb", sendBoxTextColor: "#ffffff", sendBoxBackground: "#000000", sendBoxBorderTop: "solid 2px #ffffff"
      }
    },

    // ---------- new skins 2026-11-29 (colours / fonts; the page layout stays Classic) ----------
    paper: {
      label: "Paper (warm, serif, for long reading)",
      all: { primaryFont: SERIF, bubbleBorderWidth: 0, bubbleBorderRadius: 4, bubbleFromUserBorderRadius: 4, bubbleFromUserBorderWidth: 0 },
      light: {
        accent: "#8a4b0f", backgroundColor: "#fbf7ef", bubbleBackground: "#fffdf8", bubbleTextColor: "#2b2620",
        bubbleFromUserBackground: "#f3ecdd", bubbleFromUserTextColor: "#2b2620", botAvatarBackgroundColor: "#8a4b0f",
        sendBoxBackground: "#fffdf8", sendBoxTextColor: "#2b2620", sendBoxBorderTop: "solid 1px #e3d9c6", subtle: "#7a6f60", timestampColor: "#7a6f60"
      },
      dark: {
        accent: "#e0a86a", backgroundColor: "#23201b", bubbleBackground: "#2c2822", bubbleTextColor: "#e9e1d3",
        bubbleFromUserBackground: "#3a342b", bubbleFromUserTextColor: "#e9e1d3", botAvatarBackgroundColor: "#a86b2d",
        sendBoxBackground: "#1b1814", sendBoxTextColor: "#e9e1d3", sendBoxBorderTop: "solid 1px #3a342b", subtle: "#a89c89", timestampColor: "#a89c89"
      }
    },
    terminal: {
      label: "Terminal (monospace, square)",
      all: { primaryFont: MONO, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 0, bubbleBorderWidth: 1, bubbleFromUserBorderWidth: 1 },
      light: {
        accent: "#166534", backgroundColor: "#f5f7f5", bubbleBackground: "#ffffff", bubbleTextColor: "#0f3d1f", bubbleBorderColor: "#b7d3bf",
        bubbleFromUserBackground: "#e6f2e9", bubbleFromUserTextColor: "#0f3d1f", bubbleFromUserBorderColor: "#166534",
        botAvatarBackgroundColor: "#166534", sendBoxBackground: "#ffffff", sendBoxTextColor: "#0f3d1f", sendBoxBorderTop: "solid 1px #166534",
        subtle: "#3f6b4c", timestampColor: "#3f6b4c"
      },
      dark: {
        accent: "#33ff66", backgroundColor: "#050805", bubbleBackground: "#0b0f0b", bubbleTextColor: "#33ff66", bubbleBorderColor: "#1f3a26",
        bubbleFromUserBackground: "#0f1a12", bubbleFromUserTextColor: "#a7ffbf", bubbleFromUserBorderColor: "#33ff66",
        botAvatarBackgroundColor: "#0f5f26", sendBoxBackground: "#000000", sendBoxTextColor: "#33ff66", sendBoxBorderTop: "solid 1px #33ff66",
        sendBoxButtonColor: "#33ff66", sendBoxPlaceholderColor: "#1fa64a", subtle: "#1fa64a", timestampColor: "#1fa64a"
      }
    },
    messenger: {
      label: "Messenger (round bubbles, yours on the right)",
      all: x({ bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 18, bubbleFromUserBorderRadius: 18, bubbleNubSize: 0, bubbleFromUserNubSize: 0 }, NOAVATAR),
      light: {
        accent: "#0b84ff", backgroundColor: "#ffffff", bubbleBackground: "#e9e9eb", bubbleTextColor: "#000000",
        bubbleFromUserBackground: "#0b84ff", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#ffffff", sendBoxBorderTop: "solid 1px #e5e5ea"
      },
      dark: {
        accent: "#0b84ff", backgroundColor: "#000000", bubbleBackground: "#262629", bubbleTextColor: "#ffffff",
        bubbleFromUserBackground: "#0b84ff", bubbleFromUserTextColor: "#ffffff", sendBoxBackground: "#1c1c1e", sendBoxTextColor: "#ffffff",
        sendBoxBorderTop: "solid 1px #2c2c2e", subtle: "#8e8e93", timestampColor: "#8e8e93"
      }
    },
    gradient: {
      label: "Gradient (colour header, soft cards)",
      all: { bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 14, bubbleFromUserBorderRadius: 14 },
      light: {
        accent: "#7c3aed", backgroundColor: "#faf7ff", bubbleBackground: "#ffffff", bubbleTextColor: "#1f1535",
        bubbleFromUserBackground: "#7c3aed", bubbleFromUserTextColor: "#ffffff", botAvatarBackgroundColor: "#db2777",
        sendBoxBackground: "#ffffff", sendBoxBorderTop: "solid 1px #ede4ff"
      },
      dark: {
        accent: "#a78bfa", backgroundColor: "#120d1f", bubbleBackground: "#1d1630", bubbleTextColor: "#ede9fe",
        bubbleFromUserBackground: "#6d28d9", bubbleFromUserTextColor: "#ffffff", botAvatarBackgroundColor: "#be185d",
        sendBoxBackground: "#0d0917", sendBoxTextColor: "#ede9fe", sendBoxBorderTop: "solid 1px #2e2450", subtle: "#a39bbd", timestampColor: "#a39bbd"
      }
    },
    nord: {
      label: "Nord (cool blue-grey)",
      all: { bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8 },
      light: {
        accent: "#5e81ac", backgroundColor: "#f8f9fb", bubbleBackground: "#eceff4", bubbleTextColor: "#2e3440", bubbleBorderColor: "#d8dee9",
        bubbleFromUserBackground: "#5e81ac", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#5e81ac",
        botAvatarBackgroundColor: "#5e81ac", userAvatarBackgroundColor: "#4c566a", sendBoxBackground: "#eceff4", sendBoxTextColor: "#2e3440",
        sendBoxBorderTop: "solid 1px #d8dee9", subtle: "#4c566a", timestampColor: "#4c566a"
      },
      dark: {
        accent: "#88c0d0", backgroundColor: "#2e3440", bubbleBackground: "#3b4252", bubbleTextColor: "#eceff4", bubbleBorderColor: "#434c5e",
        bubbleFromUserBackground: "#5e81ac", bubbleFromUserTextColor: "#eceff4", bubbleFromUserBorderColor: "#5e81ac",
        botAvatarBackgroundColor: "#81a1c1", userAvatarBackgroundColor: "#4c566a", sendBoxBackground: "#3b4252", sendBoxTextColor: "#eceff4",
        sendBoxBorderTop: "solid 1px #434c5e", sendBoxButtonColor: "#88c0d0", subtle: "#a3acbd", timestampColor: "#a3acbd"
      }
    },
    solarized: {
      label: "Solarized (low-glare cream / teal)",
      all: { bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6 },
      light: {
        accent: "#268bd2", backgroundColor: "#fdf6e3", bubbleBackground: "#eee8d5", bubbleTextColor: "#586e75", bubbleBorderColor: "#e0d8c0",
        bubbleFromUserBackground: "#268bd2", bubbleFromUserTextColor: "#fdf6e3", bubbleFromUserBorderColor: "#268bd2",
        botAvatarBackgroundColor: "#2aa198", sendBoxBackground: "#fdf6e3", sendBoxTextColor: "#586e75", sendBoxBorderTop: "solid 1px #e0d8c0",
        subtle: "#93a1a1", timestampColor: "#93a1a1"
      },
      dark: {
        accent: "#2aa198", backgroundColor: "#002b36", bubbleBackground: "#073642", bubbleTextColor: "#93a1a1", bubbleBorderColor: "#0b4554",
        bubbleFromUserBackground: "#268bd2", bubbleFromUserTextColor: "#fdf6e3", bubbleFromUserBorderColor: "#268bd2",
        botAvatarBackgroundColor: "#2aa198", sendBoxBackground: "#00212b", sendBoxTextColor: "#93a1a1", sendBoxBorderTop: "solid 1px #073642",
        sendBoxButtonColor: "#2aa198", subtle: "#657b83", timestampColor: "#657b83"
      }
    },
    rose: {
      label: "Rose (soft pink / plum)",
      all: { bubbleBorderRadius: 14, bubbleFromUserBorderRadius: 14 },
      light: {
        accent: "#db2777", backgroundColor: "#ffffff", bubbleBackground: "#fdf2f8", bubbleTextColor: "#3b0a2a", bubbleBorderColor: "#f5d0e6",
        bubbleFromUserBackground: "#db2777", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#db2777",
        botAvatarBackgroundColor: "#be185d", sendBoxBackground: "#ffffff", sendBoxTextColor: "#3b0a2a", sendBoxBorderTop: "solid 1px #f5d0e6",
        subtle: "#9d5c84", timestampColor: "#9d5c84"
      },
      dark: {
        accent: "#f472b6", backgroundColor: "#24101c", bubbleBackground: "#34152a", bubbleTextColor: "#fbe7f3", bubbleBorderColor: "#4a1f37",
        bubbleFromUserBackground: "#9d174d", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#9d174d",
        botAvatarBackgroundColor: "#be185d", sendBoxBackground: "#1a0b14", sendBoxTextColor: "#fbe7f3", sendBoxBorderTop: "solid 1px #4a1f37",
        subtle: "#d29bbb", timestampColor: "#d29bbb"
      }
    },
    forest: {
      label: "Forest (calm greens)",
      all: { bubbleBorderRadius: 10, bubbleFromUserBorderRadius: 10 },
      light: {
        accent: "#16a34a", backgroundColor: "#fbfdfb", bubbleBackground: "#eef5ee", bubbleTextColor: "#1b3a26", bubbleBorderColor: "#cfe3d4",
        bubbleFromUserBackground: "#15803d", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#15803d",
        botAvatarBackgroundColor: "#15803d", sendBoxBackground: "#fbfdfb", sendBoxTextColor: "#1b3a26", sendBoxBorderTop: "solid 1px #cfe3d4",
        subtle: "#4f7a5e", timestampColor: "#4f7a5e"
      },
      dark: {
        accent: "#4ade80", backgroundColor: "#102419", bubbleBackground: "#163323", bubbleTextColor: "#dcefe3", bubbleBorderColor: "#1f3d2b",
        bubbleFromUserBackground: "#166534", bubbleFromUserTextColor: "#ecfdf5", bubbleFromUserBorderColor: "#166534",
        botAvatarBackgroundColor: "#15803d", sendBoxBackground: "#0b1a12", sendBoxTextColor: "#dcefe3", sendBoxBorderTop: "solid 1px #1f3d2b",
        sendBoxButtonColor: "#4ade80", subtle: "#8fb8a0", timestampColor: "#8fb8a0"
      }
    },

    // ---------- layouts = full redesigns 2026-11-29 (page structure changes in skins.css) ----------
    cards: {
      label: "Cards (assistant-style: soft background, centred, round prompts, floating send box)", layout: true,
      all: x({
        primaryFont: SANS, bubbleBackground: "transparent", bubbleBorderWidth: 0, bubbleBorderRadius: 0,
        bubbleFromUserBorderWidth: 0, bubbleFromUserBorderRadius: 20, bubbleNubSize: 0, bubbleFromUserNubSize: 0, sendBoxBorderTop: "none"
      }, NOAVATAR),
      light: { accent: "#6d4aff", backgroundColor: "transparent", bubbleTextColor: "#1b1a24", bubbleFromUserBackground: "#ece8ff", bubbleFromUserTextColor: "#1b1a24", sendBoxBackground: "#ffffff", sendBoxTextColor: "#1b1a24" },
      dark: { accent: "#a594ff", backgroundColor: "transparent", bubbleTextColor: "#ecebf5", bubbleFromUserBackground: "#2d2747", bubbleFromUserTextColor: "#ecebf5", sendBoxBackground: "#1f1d2b", sendBoxTextColor: "#ecebf5" }
    },
    workspace: {
      label: "Workspace (chats sidebar always open, History as a right panel)", layout: true,
      all: { bubbleBorderRadius: 8, bubbleFromUserBorderRadius: 8 },
      light: { accent: "#2563eb", backgroundColor: "#ffffff", bubbleBackground: "#f6f8fa", bubbleBorderColor: "#d0d7de", bubbleTextColor: "#1f2328" },
      dark: { accent: "#4493f8", backgroundColor: "#0d1117", bubbleBackground: "#151b23", bubbleBorderColor: "#3d444d", bubbleTextColor: "#e6edf3", sendBoxBackground: "#010409", sendBoxBorderTop: "solid 1px #3d444d" }
    },
    answer: {
      label: "Answer page (one wide column, prompts as headings, answers as sections)", layout: true,
      all: x({
        primaryFont: SANS, bubbleBackground: "transparent", bubbleBorderWidth: 0, bubbleBorderRadius: 0,
        bubbleFromUserBackground: "transparent", bubbleFromUserBorderWidth: 0, bubbleFromUserBorderRadius: 0,
        bubbleNubSize: 0, bubbleFromUserNubSize: 0, sendBoxBorderTop: "none"
      }, NOAVATAR),
      light: { accent: "#0f766e", backgroundColor: "#ffffff", bubbleTextColor: "#111827", bubbleFromUserTextColor: "#111827", sendBoxBackground: "#ffffff", sendBoxTextColor: "#111827" },
      dark: { accent: "#2dd4bf", backgroundColor: "#0b0f14", bubbleTextColor: "#e5e7eb", bubbleFromUserTextColor: "#f9fafb", sendBoxBackground: "#111827", sendBoxTextColor: "#e5e7eb" }
    },
    studio: {
      label: "Studio (command column on the left, editor-like)", layout: true,
      all: { primaryFont: SANS, bubbleBorderRadius: 4, bubbleFromUserBorderRadius: 4 },
      light: {
        accent: "#007acc", backgroundColor: "#ffffff", bubbleBackground: "#f3f3f3", bubbleBorderColor: "#e5e5e5", bubbleTextColor: "#1e1e1e",
        bubbleFromUserBackground: "#007acc", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#007acc", botAvatarBackgroundColor: "#007acc",
        sendBoxBackground: "#f3f3f3", sendBoxTextColor: "#1e1e1e", sendBoxBorderTop: "solid 1px #e5e5e5"
      },
      dark: {
        accent: "#3794ff", backgroundColor: "#1e1e1e", bubbleBackground: "#252526", bubbleBorderColor: "#333333", bubbleTextColor: "#d4d4d4",
        bubbleFromUserBackground: "#264f78", bubbleFromUserTextColor: "#ffffff", bubbleFromUserBorderColor: "#264f78", botAvatarBackgroundColor: "#0e639c",
        sendBoxBackground: "#252526", sendBoxTextColor: "#d4d4d4", sendBoxBorderTop: "solid 1px #333333", sendBoxButtonColor: "#3794ff",
        subtle: "#9d9d9d", timestampColor: "#9d9d9d"
      }
    },
    compact: {
      label: "Compact (dense, small text, for a narrow or docked window)", layout: true,
      all: x({ bubbleBorderRadius: 6, bubbleFromUserBorderRadius: 6, paddingRegular: 6, paddingWide: 8, bubbleMinHeight: 24 }, NOAVATAR)
    },
    zen: {
      label: "Zen (header hides until you point at the top, centred text)", layout: true,
      all: x({ primaryFont: SERIF, bubbleBackground: "transparent", bubbleBorderWidth: 0, bubbleFromUserBorderWidth: 0, bubbleBorderRadius: 0, bubbleFromUserBorderRadius: 12, sendBoxBorderTop: "none" }, NOAVATAR),
      light: { accent: "#57534e", backgroundColor: "#fafaf9", bubbleTextColor: "#292524", bubbleFromUserBackground: "#f0eeeb", bubbleFromUserTextColor: "#292524", sendBoxBackground: "#fafaf9", sendBoxTextColor: "#292524" },
      dark: { accent: "#d6d3d1", backgroundColor: "#141210", bubbleTextColor: "#e7e5e4", bubbleFromUserBackground: "#24211e", bubbleFromUserTextColor: "#e7e5e4", sendBoxBackground: "#141210", sendBoxTextColor: "#e7e5e4" }
    }
  };
  window.AgentSkinOrder = [
    "classic", "focus", "contrast", "paper", "terminal", "messenger", "gradient", "nord", "solarized", "rose", "forest",
    "cards", "workspace", "answer", "studio", "compact", "zen"
  ];
})();
