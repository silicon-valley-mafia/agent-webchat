// W2 (agent review 2026-12-13): Content-Security-Policy on the chat pages (index.html, group.html).
// The policy is a <meta> tag (GitHub Pages cannot send headers). These checks keep it effective: no inline script,
// no on...= attributes, no eval-like code in the page scripts, every script host allowed, and no loosening of
// script-src / object-src / base-uri. The real-browser half (Web Chat renders, no violation, injected
// <img onerror> does NOT run) is tests/layouts/run.mjs --mode csp.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const PAGES = ["index.html", "group.html"];

function policy(h) {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(h);
  assert.ok(m, "CSP meta tag present");
  const d = {};
  for (const part of m[1].split(";")) {
    const w = part.trim().split(/\s+/).filter(Boolean);
    if (w.length) d[w[0]] = w.slice(1);
  }
  return { d, at: m.index };
}
const noComments = (h) => h.replace(/<!--[\s\S]*?-->/g, "");

for (const page of PAGES) {
  test(page + ": CSP meta comes before every script and stylesheet", () => {
    const h = web(page);
    const { at } = policy(h);
    const body = noComments(h);
    const firstScript = body.indexOf("<script"), firstLink = body.indexOf("<link");
    const metaAt = body.indexOf("<meta http-equiv=\"Content-Security-Policy\"");
    assert.ok(at > 0 && metaAt > 0 && metaAt < firstScript && metaAt < firstLink, "meta before scripts/styles");
  });

  test(page + ": script-src is strict (no inline, no eval, no wildcards); object-src and base-uri none", () => {
    const { d } = policy(web(page));
    const s = d["script-src"];
    assert.ok(s, "script-src set");
    for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "https:", "http:", "data:", "blob:", "*"]) assert.ok(!s.includes(bad), "script-src must not contain " + bad);
    assert.ok(s.includes("'self'"));
    assert.deepEqual(d["object-src"], ["'none'"]);
    assert.deepEqual(d["base-uri"], ["'none'"]);
    assert.ok(d["default-src"] && d["default-src"].includes("'self'"));
    // Web Chat itself (docs/CONTENT_SECURITY_POLICY.md): img-src blob: data:, connect-src blob: + Direct Line https/wss
    for (const x of ["blob:", "data:"]) assert.ok(d["img-src"].includes(x), "img-src " + x);
    for (const x of ["blob:", "https:", "wss:"]) assert.ok(d["connect-src"].includes(x), "connect-src " + x);
  });

  test(page + ": no inline <script> and no on...= attributes (the CSP would block them)", () => {
    const h = noComments(web(page));
    for (const m of h.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.match(m[1], /\bsrc="/, "script without src: " + m[0].slice(0, 80));
      assert.equal(m[2].trim(), "", "script with src must be empty");
    }
    assert.equal(/<[a-z][^>]*[\s"'/]on[a-z]+\s*=/i.test(h), false, "inline event handler attribute");
    assert.equal(/javascript:/i.test(h), false, "javascript: URL");
  });

  test(page + ": every script host is allowed by script-src (incl. the wcfallback.js CDNs)", () => {
    const h = noComments(web(page));
    const { d } = policy(web(page));
    const srcs = [...h.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(srcs.length > 10);
    const fb = web("wcfallback.js");
    for (const m of fb.matchAll(/src="([^"]+)"/g)) srcs.push(m[1]);
    for (const u of srcs) {
      if (!/^https?:/.test(u)) { assert.ok(fs.existsSync(new URL("../../web/" + u, import.meta.url)), "local script exists: " + u); continue; }
      assert.ok(d["script-src"].includes(new URL(u).origin), "script-src allows " + new URL(u).origin);
    }
  });

  test(page + ": its local scripts use no eval-like code and build no on...= markup", () => {
    const h = noComments(web(page));
    const local = [...h.matchAll(/<script\b[^>]*\bsrc="([^":]+)"/g)].map((m) => m[1]);
    for (const f of local) {
      const js = web(f).replace(/^\s*\/\/.*$/gm, "");
      assert.equal(/\beval\s*\(|new\s+Function\s*\(|set(?:Timeout|Interval)\s*\(\s*["'\x60]/.test(js), false, f + ": eval-like code (blocked by CSP)");
      assert.equal(/["'\x60][^"'\x60\n]*<[a-z][^"'\x60\n]*\son(?:click|load|error|mouse\w*|key\w*|change|input|submit|focus|blur)\s*=/i.test(js), false, f + ": builds markup with an on...= handler (blocked by CSP)");
    }
  });
}

test("config.js tokenEndpoint is https (connect-src allows https:, not http:)", () => {
  const m = /tokenEndpoint:\s*"([^"]+)"/.exec(web("config.js"));
  assert.ok(m && /^https:\/\//.test(m[1]));
});

test("both chat pages use the same policy", () => {
  assert.deepEqual(policy(web("index.html")).d, policy(web("group.html")).d);
});
