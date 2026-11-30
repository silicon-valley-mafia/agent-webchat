/* agent-webchat TODO #26 audit (2026-11-30): contrast + avatar fixes for skin rounds 1-3, applied on top of skins.js,
 * skins2.js and skins3.js (those files stay as they were). Loaded after skins4.js and before looks.js / app.js; page
 * colours are fixed the same way in skins-a11y.css. Every value below replaces one that failed WCAG AA 4.5:1
 * (recomputed by two reviewers and by worker/test/audit26.test.js). */
(function () {
  var S = window.AgentSkins || {};
  var FIX = {
    messenger: { light: { accent: "#0073e9", bubbleFromUserBackground: "#0073e9" }, dark: { bubbleFromUserBackground: "#0073e9" } },
    nord: { light: { bubbleFromUserBackground: "#5477a3", bubbleFromUserBorderColor: "#5477a3" }, dark: { bubbleFromUserBackground: "#4d6d95", bubbleFromUserBorderColor: "#4d6d95" } },
    solarized: { light: { bubbleTextColor: "#556a71", bubbleFromUserBackground: "#2074b0", bubbleFromUserBorderColor: "#2074b0", subtle: "#59696f", timestampColor: "#59696f" }, dark: { bubbleFromUserBackground: "#2074b0", bubbleFromUserBorderColor: "#2074b0", subtle: "#8c9ea0", timestampColor: "#8c9ea0" } },
    sunset: { light: { bubbleFromUserBackground: "#ca4c0a" } },
    lavender: { light: { subtle: "#706487", timestampColor: "#706487" } },
    coffee: { light: { subtle: "#766053", timestampColor: "#766053" } },
    pastel: { light: { subtle: "#627075", timestampColor: "#627075" } },
    slate: { light: { subtle: "#59687d", timestampColor: "#59687d" } },
    sakura: { light: { subtle: "#836470", timestampColor: "#836470" } },
    mint: { light: { bubbleFromUserTextColor: "#052e1f" } },
    arctic: { light: { subtle: "#537088", timestampColor: "#537088" } },
    sepia: { light: { subtle: "#745f47", timestampColor: "#745f47" } },
    candy: { light: { bubbleFromUserTextColor: "#2d1e3a" } },
    slides: { all: { bubbleFromUserBorderRadius: 24 } }
  };
  Object.keys(FIX).forEach(function (k) {
    if (!S[k]) return;
    ["all", "light", "dark"].forEach(function (part) {
      if (!FIX[k][part]) return;
      // copy first: several skins share one options object (e.g. the same rounded-bubble set)
      var o = {}, n, src = S[k][part] || {};
      for (n in src) o[n] = src[n];
      for (n in FIX[k][part]) o[n] = FIX[k][part][n];
      S[k][part] = o;
    });
  });
  // no-avatar layouts: Web Chat treats any string, even "", as "has an avatar" and keeps a 40 px gutter; undefined removes it
  Object.keys(S).forEach(function (k) {
    ["all", "light", "dark"].forEach(function (part) {
      var a = S[k] && S[k][part];
      if (!a || (a.botAvatarInitials !== "" && a.userAvatarInitials !== "")) return;
      var o = {}, n;
      for (n in a) o[n] = a[n];
      if (o.botAvatarInitials === "") o.botAvatarInitials = undefined;
      if (o.userAvatarInitials === "") o.userAvatarInitials = undefined;
      S[k][part] = o;
    });
  });
  window.AgentSkinsA11y = Object.keys(FIX);
})();
