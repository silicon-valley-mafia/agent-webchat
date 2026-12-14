// TODO-6 #201 (owner 2026-12-13 06:26 IST): "files" etc. configurable from the admin page; config/people.json
// editable with a GUI. ⚙️ Settings tab: per-person folders + header, shared header + artifacts repos, raw JSON editor.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache } from "../src/config.js";
import { applyAdminChange, adminView, cleanFiles, maskRaw, unmaskRaw, HIDDEN } from "../src/adminpage.js";
import "../../web/admin.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const H = "a".repeat(64), H2 = "b".repeat(64);

test("#201 pure: setFiles validates folders, works for secret people, null removes", () => {
  const raw = { people: { ravi: { name: "Ravi", codeHash: H, agents: ["fyp"] } } };
  let r = applyAdminChange(raw, { op: "setFiles", slug: "deepesh", files: [" o/r/docs ", "o/r2", "o/r/docs/", ""] });
  assert.deepEqual(r.raw.people.deepesh, { files: ["o/r/docs/", "o/r2/"] }, "owner (secret person) gets an entry with only files");
  assert.equal(raw.people.deepesh, undefined, "input not modified");
  r = applyAdminChange(raw, { op: "setFiles", slug: "ravi", files: ["o/r/a/"] });
  assert.deepEqual(r.raw.people.ravi, { name: "Ravi", codeHash: H, agents: ["fyp"], files: ["o/r/a/"] }, "other keys kept");
  r = applyAdminChange(raw, { op: "setFiles", slug: "ravi", files: [] });
  assert.deepEqual(r.raw.people.ravi.files, [], "empty list = no folders (not the secret)");
  r = applyAdminChange({ people: { deepesh: { files: ["o/r/"] } } }, { op: "setFiles", slug: "deepesh", files: null });
  assert.equal(r.raw.people.deepesh, undefined, "null removes the key; an empty entry goes too");
  for (const bad of [["justrepo"], ["o/r/../x/"], ["o r/x/"], ["/"]]) assert.equal(applyAdminChange(raw, { op: "setFiles", slug: "ravi", files: bad }).error, "bad_folder", JSON.stringify(bad));
  assert.equal(applyAdminChange(raw, { op: "setFiles", slug: "ravi", files: "o/r/" }).error, "bad_files");
  assert.equal(cleanFiles(Array.from({ length: 51 }, (_, i) => "o/r/f" + i + "/")).error, "too_many_folders");
  assert.equal(applyAdminChange(raw, { op: "setFiles", slug: "Bad Slug", files: [] }).error, "bad_id");
});

test("#201 pure: setHeader person (own / none / default) and global", () => {
  const raw = { header: { text: "hi" }, people: { ravi: { name: "Ravi", header: null } } };
  let r = applyAdminChange(raw, { op: "setHeader", scope: "person", id: "deepesh", header: { text: " Hello ", every: "10" } });
  assert.deepEqual(r.raw.people.deepesh.header, { text: "Hello", every: 10 });
  r = applyAdminChange(raw, { op: "setHeader", scope: "person", id: "ravi", header: "default" });
  assert.equal("header" in r.raw.people.ravi, false, "default removes the key");
  r = applyAdminChange({ people: {} }, { op: "setHeader", scope: "person", id: "x", header: null });
  assert.deepEqual(r.raw.people.x, { header: null }, "null = explicitly none");
  r = applyAdminChange({ people: {} }, { op: "setHeader", scope: "person", id: "x", header: "default" });
  assert.equal(r.raw.people.x, undefined, "default on a missing entry adds nothing");
  r = applyAdminChange(raw, { op: "setHeader", scope: "global", header: null });
  assert.equal(r.raw.header, null);
  r = applyAdminChange(raw, { op: "setHeader", scope: "global", header: { text: "All", every: 0 } });
  assert.deepEqual(r.raw.header, { text: "All", every: 0 });
  assert.equal(applyAdminChange(raw, { op: "setHeader", scope: "global", header: { text: " " } }).error, "bad_header");
  assert.equal(applyAdminChange(raw, { op: "setHeader", scope: "global", header: { text: "x", every: 1001 } }).error, "bad_header");
  assert.equal(applyAdminChange(raw, { op: "setHeader", scope: "agent", header: null }).error, "bad_scope");
});

test("#201 pure: setRepos artifacts pool + MB limits, logs kept", () => {
  const raw = { repos: { logs: "o/logs", artifacts: ["o/a1"], artifactsMaxMB: 4500 } };
  let r = applyAdminChange(raw, { op: "setRepos", artifacts: ["o/a1", " o/a2 ", "o/a1", ""], artifactsWarnMB: "4000" });
  assert.deepEqual(r.raw.repos, { logs: "o/logs", artifacts: ["o/a1", "o/a2"], artifactsMaxMB: 4500, artifactsWarnMB: 4000 });
  r = applyAdminChange(raw, { op: "setRepos", artifacts: [], artifactsMaxMB: "" });
  assert.deepEqual(r.raw.repos, { logs: "o/logs" }, "empty list + empty MB remove the keys");
  assert.equal(applyAdminChange(raw, { op: "setRepos", artifacts: ["bad"] }).error, "bad_repo");
  assert.equal(applyAdminChange(raw, { op: "setRepos", artifacts: ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6"] }).error, "too_many_repos");
  assert.equal(applyAdminChange(raw, { op: "setRepos", artifacts: ["o/a"], artifactsMaxMB: 10 }).error, "bad_mb");
  assert.equal(applyAdminChange(raw, { op: "setRepos", artifacts: ["o/a"], artifactsWarnMB: 5000 }).error, "warn_over_max");
});

test("#201 pure: raw editor hides codeHashes and puts them back only under the same person", () => {
  const cur = { people: { ravi: { name: "Ravi", codeHash: H }, sam: { name: "Sam", codeHash: H2 } }, header: null };
  const m = maskRaw(cur);
  assert.equal(m.people.ravi.codeHash, HIDDEN);
  assert.equal(JSON.stringify(m).includes(H), false, "no hash leaves the Worker");
  assert.equal(cur.people.ravi.codeHash, H, "input not modified");
  m.people.ravi.agents = ["fyp"];
  let u = unmaskRaw(JSON.stringify(m), cur);
  assert.deepEqual(u.raw.people.ravi, { name: "Ravi", codeHash: H, agents: ["fyp"] });
  assert.equal(u.raw.people.sam.codeHash, H2);
  const moved = maskRaw(cur);
  moved.people.newbie = moved.people.ravi;
  delete moved.people.ravi;
  u = unmaskRaw(JSON.stringify(moved), cur);
  assert.deepEqual([u.error, u.key], ["hidden_hash_moved", "newbie"], "a hidden hash can't be copied to another person");
  assert.equal(unmaskRaw("{bad", cur).error, "bad_json");
  assert.equal(unmaskRaw("[1]", cur).error, "bad_json");
  assert.equal(unmaskRaw('{"people": []}', cur).error, "bad_json");
});

test("#201 pure: adminView shows files / header per person and the shared settings", () => {
  const v = adminView({ header: { text: "S" }, repos: { artifacts: ["o/a1"], logs: "o/l", artifactsMaxMB: 4500 },
    people: { deepesh: { files: ["o/r/d/"], header: null }, ravi: { name: "Ravi", codeHash: H } } },
  { ACCESS_CODE: "oc", OWNER_NAME: "Deepesh" }, []);
  const d = v.idle.people.find((p) => p.slug === "deepesh"), ra = v.idle.people.find((p) => p.slug === "ravi");
  assert.deepEqual([d.files, d.header, d.owner], [["o/r/d/"], null, true]);
  assert.deepEqual([ra.files, ra.header], [null, "default"]);
  assert.deepEqual(v.shared, { header: { text: "S", every: 0 }, artifacts: ["o/a1"], artifactsMaxMB: 4500, artifactsWarnMB: null, logs: ["o/l"],
    oldLogs: [], envLogs: "", envArtifacts: "", uploadDefaultMB: null, envUploadDefaultMB: 100, wrongCodePerMin: null, envWrongCodePerMin: 10, ipv6Prefix: null, envIpv6Prefix: 64, autoReconnect: null, envAutoReconnect: true, reconnectDelays: [2, 5, 15],
    addonCdns: null, envAddonCdns: ["jsdelivr", "unpkg"] }); // + 2026-12-13 Repos card, + W5b upload cap, + W6 guard, + 2026-12-14 add-on sites
});

// ---------- through main.js ----------
let file, puts;
function setup(raw) {
  _resetRateLimiter();
  _resetConfigCache();
  puts = [];
  file = { text: JSON.stringify(raw || {}), sha: "s1" };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/contents/config/people.json")) {
      if (init && init.method === "PUT") {
        const b = JSON.parse(init.body);
        puts.push(b);
        if (b.sha !== file.sha) return new Response("{}", { status: 409 });
        file = { text: Buffer.from(b.content, "base64").toString("utf8"), sha: "s" + (puts.length + 1) };
        return new Response(JSON.stringify({ commit: { sha: "c" + puts.length } }), { status: 200 });
      }
      const accept = (init && init.headers && (init.headers.Accept || init.headers.accept)) || "";
      if (/raw/.test(accept)) return new Response(file.text, { status: 200 });
      return new Response(JSON.stringify({ sha: file.sha, content: Buffer.from(file.text).toString("base64") }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }), ADMIN_PAGE_WHO: "admins",
  RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "t", PEOPLE_WRITE_TOKEN: "w", FILE_READ_TOKEN: "r", ADMIN_UNTIL: String(Date.now() + 15 * 60000),
};
const post = async (path, code, body) => {
  const r = await worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "6.6.6.7", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};

test("#201 POST /admin: owner sets folders, the chat's 📄 Insert file sees them; delegated admins can't", async () => {
  setup({ people: { ravi: { adminPage: true } } });
  let r = await post("/admin", "owner-code", { op: "setFiles", slug: "deepesh", files: ["o/r/docs/", "o/r2/"] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.match(puts[0].message, /^admin: file folders for deepesh \(admin page, by deepesh\)$/);
  _resetConfigCache();
  r = await post("/file", "owner-code", { op: "roots" });
  assert.deepEqual(r.j.roots, ["o/r/docs/", "o/r2/"], "📄 Insert file uses the new list");
  for (const op of [{ op: "setFiles", slug: "ravi", files: ["o/r/"] }, { op: "setHeader", scope: "global", header: null },
    { op: "setRepos", artifacts: [] }, { op: "getRaw" }, { op: "setRaw", text: "{}", sha: "x" }]) {
    r = await post("/admin", "ravi-code", op);
    assert.deepEqual([r.status, r.j.error], [403, "owner_only"], op.op);
  }
  assert.equal(puts.length, 1, "refusals write nothing");
});

test("#201 POST /admin raw editor: hashes hidden, sha checked, hashes kept on save", async () => {
  setup({ people: { sam: { name: "Sam", codeHash: H, agents: ["x"] } } });
  let r = await post("/admin", "owner-code", { op: "getRaw" });
  assert.equal(r.status, 200);
  assert.equal(r.j.text.includes(H), false);
  assert.equal(r.j.sha, "s1");
  const edited = JSON.parse(r.j.text);
  edited.people.sam.ratePerMin = 5;
  r = await post("/admin", "owner-code", { op: "setRaw", text: JSON.stringify(edited), sha: "old" });
  assert.deepEqual([r.status, r.j.error], [409, "changed_reload"], "stale copy refused");
  r = await post("/admin", "owner-code", { op: "setRaw", text: "{nope", sha: "s1" });
  assert.equal(r.j.error, "bad_json");
  assert.equal(puts.length, 0);
  r = await post("/admin", "owner-code", { op: "setRaw", text: JSON.stringify(edited), sha: "s1" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(JSON.parse(file.text).people.sam, { name: "Sam", codeHash: H, agents: ["x"], ratePerMin: 5 });
  assert.match(puts[0].message, /^admin: people\.json edited as text/);
});

test("#201 page helpers + wiring", async () => {
  const A = globalThis.AgentAdmin;
  assert.equal(A.tab("#settings"), "settings", "the ⚙️ tab is a real tab");
  assert.deepEqual(A.parseFolders("o/r/docs\n https://github.com/o/r2/tree/main/web \n\no/r/docs/, o/r3/"), ["o/r/docs/", "o/r2/web/", "o/r3/"]);
  assert.equal(A.headerValue("default", "x", "3"), "default");
  assert.equal(A.headerValue("none", "x", "3"), null);
  assert.deepEqual(A.headerValue("own", "Hi", ""), { text: "Hi", every: 0 });
  assert.deepEqual(A.headerValue("own", "Hi", "4"), { text: "Hi", every: 4 });
  assert.deepEqual(A.headerForm("default").mode, "default");
  assert.deepEqual(A.headerForm(null).mode, "none");
  assert.deepEqual(A.headerForm({ text: "T", every: 2 }), { mode: "own", text: "T", every: "2" });
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../../web/admin.html", import.meta.url), "utf8");
  for (const id of ["setpeople", "setshared", "rawload", "rawsave", "rawtext", "rawcheck", "setnote"]) assert.match(html, new RegExp('id="' + id + '"'), id);
  assert.match(html, /data-tab="settings"/);
  assert.match(html, /data-panel="settings"/);
});
