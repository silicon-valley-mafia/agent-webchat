// 2026-12-14 (Deepesh: "them running even if either one fails", settable on the admin page): the diagram (Mermaid) and
// maths (KaTeX) add-ons come from jsDelivr OR unpkg (same bytes, same SRI hash), in the order set on the admin page;
// a site that fails is skipped. Also: the page CSP lets the KaTeX stylesheet and fonts in from both sites.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { page } from "./gfm-extras-dom.test.js";
import { cleanAddonCdns, addonCdnsFor, envAddonCdns, normalizeConfig, ADDON_CDN_KEYS } from "../src/config.js";
import { applyAdminChange, adminView } from "../src/adminpage.js";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const J = (x) => JSON.parse(JSON.stringify(x)); // values from the vm realm
const scripts = (p, re) => p.head.children.filter((c) => c.nodeName === "SCRIPT" && re.test(c.src || ""));

test("add-ons: default order jsDelivr first; a failing site falls through to the next with the SAME SRI hash", () => {
  const p = page({}, {});
  assert.deepEqual(J(p.G.cdnOrder()), ["jsdelivr", "unpkg"]);
  p.G.scan();
  let s = scripts(p, /mermaid/);
  assert.equal(s.length, 1);
  assert.equal(s[0].src, "https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.min.js");
  assert.equal(s[0].src, p.G.CDN.mermaid.src, "src stays the jsDelivr URL (old callers)");
  s[0].onerror(); // jsDelivr down / blocked / changed file
  s = scripts(p, /mermaid/);
  assert.equal(s.length, 1, "failed tag removed, next one added");
  assert.equal(s[0].src, "https://unpkg.com/mermaid@11.17.2/dist/mermaid.min.js");
  assert.equal(s[0].integrity, p.G.CDN.mermaid.sri, "same fingerprint on the backup site");
  assert.equal(s[0].crossOrigin, "anonymous");
  s[0].onerror(); // both down
  assert.equal(scripts(p, /mermaid/).length, 0);
  assert.equal(p.G.libs.mermaid, "failed", "both sites failed = plain code stays (no endless retry)");
});

test("add-ons: admin order respected (unpkg first; only one site); bad / empty lists fall back to the default", () => {
  const p = page({ mermaid: false }, {});
  assert.deepEqual(J(p.G.setCdns(["unpkg", "jsdelivr"])), ["unpkg", "jsdelivr"]);
  p.G.scan();
  const k = scripts(p, /katex/)[0];
  assert.equal(k.src, "https://unpkg.com/katex@0.16.11/dist/katex.min.js");
  const l = p.head.children.find((c) => c.nodeName === "LINK");
  assert.equal(l.href, "https://unpkg.com/katex@0.16.11/dist/katex.min.css");
  l.onerror();
  const l2 = p.head.children.find((c) => c.nodeName === "LINK");
  assert.equal(l2.href, "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css", "stylesheet falls through too");
  assert.equal(l2.integrity, p.G.CDN.katexCss.sri);
  assert.deepEqual(J(p.G.setCdns(["unpkg"])), ["unpkg"], "only one site (emergency)");
  assert.deepEqual(J(p.G.cdnUrls(p.G.CDN.mermaid)), ["https://unpkg.com/mermaid@11.17.2/dist/mermaid.min.js"]);
  for (const bad of [[], ["evil.example"], "jsdelivr", null, ["UNPKG", "unpkg"]]) {
    const got = J(p.G.setCdns(bad));
    if (Array.isArray(bad) && bad[0] === "UNPKG") assert.deepEqual(got, ["unpkg"], "case-insensitive, de-duplicated");
    else assert.deepEqual(got, ["jsdelivr", "unpkg"], "never 'no site': " + JSON.stringify(bad));
  }
});

test("add-ons: the page takes the order from the /token answer (app.js) and the Worker sends it (main.js)", () => {
  assert.match(web("app.js"), /AgentGfm\.setCdns\(t\.addonCdns\)/);
  const main = fs.readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /j\.addonCdns = addonCdnsFor\(env, cf\.cfg && cf\.cfg\.data\)/);
});

test("add-ons config: people.json > Worker var ADDON_CDNS > default; only known sites; never empty", () => {
  assert.deepEqual(ADDON_CDN_KEYS, ["jsdelivr", "unpkg"]);
  assert.deepEqual(cleanAddonCdns(["unpkg", "x", "unpkg", "JSDELIVR"]), ["unpkg", "jsdelivr"]);
  assert.equal(cleanAddonCdns([]), null);
  assert.equal(cleanAddonCdns(["x"]), null);
  assert.equal(cleanAddonCdns(5), null);
  assert.deepEqual(envAddonCdns({}), ["jsdelivr", "unpkg"]);
  assert.deepEqual(envAddonCdns({ ADDON_CDNS: "unpkg" }), ["unpkg"]);
  assert.deepEqual(envAddonCdns({ ADDON_CDNS: "nonsense" }), ["jsdelivr", "unpkg"]);
  assert.deepEqual(addonCdnsFor({ ADDON_CDNS: "unpkg" }, { addonCdns: ["jsdelivr"] }), ["jsdelivr"], "admin setting wins");
  assert.deepEqual(addonCdnsFor({ ADDON_CDNS: "unpkg" }, { addonCdns: ["bad"] }), ["unpkg"], "bad admin value = Worker var");
  assert.deepEqual(addonCdnsFor({}, null), ["jsdelivr", "unpkg"]);
  assert.deepEqual(normalizeConfig({ addonCdns: ["unpkg", "jsdelivr"] }).addonCdns, ["unpkg", "jsdelivr"]);
  assert.equal("addonCdns" in normalizeConfig({ addonCdns: ["nope"] }), false);
});

test("add-ons admin: setAddonCdns saves an order, null = default, bad lists refused; the view shows it", () => {
  const raw = { people: {} };
  assert.deepEqual(applyAdminChange(raw, { op: "setAddonCdns", order: ["unpkg", "jsdelivr"] }).raw.addonCdns, ["unpkg", "jsdelivr"]);
  assert.deepEqual(applyAdminChange(raw, { op: "setAddonCdns", order: ["jsdelivr"] }).raw.addonCdns, ["jsdelivr"]);
  assert.equal("addonCdns" in applyAdminChange({ addonCdns: ["unpkg"] }, { op: "setAddonCdns", order: null }).raw, false);
  for (const bad of [[], ["evil"], ["unpkg", "evil"], ["unpkg", "unpkg"], "unpkg"]) {
    assert.equal(applyAdminChange(raw, { op: "setAddonCdns", order: bad }).error, "bad_order", JSON.stringify(bad));
  }
  assert.deepEqual(raw, { people: {} }, "input not modified");
  const v = adminView({ addonCdns: ["unpkg"] }, { ACCESS_CODE: "o", ADDON_CDNS: "jsdelivr,unpkg" }, []);
  assert.deepEqual(v.shared.addonCdns, ["unpkg"]);
  assert.deepEqual(v.shared.envAddonCdns, ["jsdelivr", "unpkg"]);
  assert.equal(adminView({}, { ACCESS_CODE: "o" }, []).shared.addonCdns, null);
  assert.match(web("admin.js"), /op: "setAddonCdns"/);
});

test("CSP: the KaTeX stylesheet and fonts may load from both sites (were blocked before 2026-12-14)", () => {
  for (const f of ["index.html", "group.html"]) {
    const csp = web(f).match(/Content-Security-Policy" content="([^"]+)"/)[1];
    const dir = (n) => (csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(n + " ")) || "").split(/\s+/);
    for (const host of ["https://cdn.jsdelivr.net", "https://unpkg.com"]) {
      assert.ok(dir("style-src").includes(host), f + ": style-src " + host);
      assert.ok(dir("font-src").includes(host), f + ": font-src " + host);
      assert.ok(dir("script-src").includes(host), f + ": script-src " + host);
    }
    assert.ok(!/\*/.test(dir("style-src").join(" ") + dir("font-src").join(" ")), f + ": no wildcards");
  }
});
