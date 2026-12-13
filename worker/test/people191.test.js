// TODO-6 #191: add / edit / remove web chat users from the 👥 People page (worker/src/peopleadmin.js, web/people.html).
// Imported from pin.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeCode, cleanPerson, applyChange, realDay, listView, handlePeople, codeHashOf, peopleAdminMode } from "../src/peopleadmin.js";
import { configEnv } from "../src/main.js";
import { identify } from "../src/index.js";
import { normalizeConfig } from "../src/config.js";

const AGENTS = [{ id: "github", name: "GitHub" }, { id: "fyp", name: "FYP" }, { id: "spark", name: "SPARK" }];
const ids = AGENTS.map((a) => a.id);

test("#191 codes: 16 characters in 4 groups, no look-alike letters, different each time", () => {
  let n = 0;
  const rand = (k) => Uint8Array.from({ length: k }, () => n++ * 7);
  const c = makeCode(rand);
  assert.match(c, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.doesNotMatch(c, /[01oil]/);
  const real = (k) => crypto.getRandomValues(new Uint8Array(k));
  assert.notEqual(makeCode(real), makeCode(real));
});

test("#191 person rules: name required, known agents only, default inside the list, user/readOnly only", () => {
  assert.equal(cleanPerson({ name: " " }, ids).error, "name_required");
  assert.equal(cleanPerson({ name: "Ravi" }, ids).error, "pick_an_agent");
  assert.equal(cleanPerson({ name: "Ravi", agents: ["nope"] }, ids).error, "unknown_agent");
  assert.equal(cleanPerson({ name: "Ravi", agents: ["fyp"], defaultAgent: "spark" }, ids).error, "default_not_in_agents");
  assert.equal(cleanPerson({ name: "Ravi", agents: ["fyp"], role: "admin" }, ids).error, "bad_role", "a hashed code can never be admin");
  assert.equal(cleanPerson({ name: "Ravi", agents: ["fyp"], expires: "2026-13-40" }, ids).error, "bad_expires");
  assert.equal(cleanPerson({ name: "Ravi", agents: ["fyp"], ratePerMin: 0 }, ids).error, "bad_rate");
  const ok = cleanPerson({ name: "Ravi  K", agents: ["fyp", "spark", "fyp"], defaultAgent: "spark", expires: "2027-01-31", ratePerMin: "20", uploads: false }, ids);
  assert.equal(ok.slug, "ravi-k");
  assert.deepEqual(ok.fields, { name: "Ravi K", agents: ["fyp", "spark"], defaultAgent: "spark", role: "user", expires: "2027-01-31", ratePerMin: 20, uploads: false });
  assert.deepEqual(cleanPerson({ name: "All", agents: ["fyp", "*"] }, ids).fields.agents, ["*"]);
});

test("#191 applyChange: add needs a code, names in the secrets are refused, edits keep other keys, rename keeps the id (W8)", () => {
  const taken = new Set(["deepesh"]);
  const raw = { header: { text: "hi" }, repos: { logs: "o/l" }, people: { abhinav: { name: "Abhinav", agents: ["fyp"], codeHash: "a".repeat(64), files: ["o/r/x/"], header: null } } };
  assert.equal(applyChange(raw, { op: "save", person: { name: "Harshay", agents: ["fyp"] } }, { taken, agentIds: ids }).error, "code_required");
  assert.equal(applyChange(raw, { op: "save", person: { name: "Deepesh", agents: ["fyp"] }, codeHash: "b".repeat(64) }, { taken, agentIds: ids }).error, "name_in_secret");
  assert.equal(applyChange(raw, { op: "save", person: { name: "Abhinav", agents: ["fyp"] }, codeHash: "b".repeat(64) }, { taken, agentIds: ids }).error, "exists");
  const add = applyChange(raw, { op: "save", person: { name: "Harshay", agents: ["fyp"] }, codeHash: "c".repeat(64) }, { taken, agentIds: ids });
  assert.equal(add.slug, "harshay");
  assert.deepEqual(add.raw.people.harshay, { name: "Harshay", agents: ["fyp"], role: "user", codeHash: "c".repeat(64) });
  assert.deepEqual(add.raw.repos, { logs: "o/l" }, "the rest of the file is untouched");
  assert.equal(raw.people.harshay, undefined, "input not modified");
  const ed = applyChange(raw, { op: "save", slug: "abhinav", person: { name: "Abhinav", agents: ["fyp", "spark"], defaultAgent: "spark" } }, { taken, agentIds: ids });
  assert.deepEqual(ed.raw.people.abhinav, { codeHash: "a".repeat(64), files: ["o/r/x/"], header: null, name: "Abhinav", agents: ["fyp", "spark"], defaultAgent: "spark", role: "user" }, "code + files + header kept");
  const mv = applyChange(raw, { op: "save", slug: "abhinav", person: { name: "Abhinav S", agents: ["fyp"] } }, { taken, agentIds: ids });
  // W8 (2026-12-14): a rename keeps the person's id (history and chats stay with them); only the shown name changes
  assert.ok(mv.raw.people.abhinav && !mv.raw.people["abhinav-s"]);
  assert.equal(mv.raw.people.abhinav.name, "Abhinav S");
  assert.equal(mv.slug, "abhinav");
  assert.equal(applyChange(raw, { op: "remove", slug: "ghost" }, { taken }).error, "not_found");
  assert.equal(applyChange(raw, { op: "remove", slug: "abhinav" }, { taken }).raw.people.abhinav, undefined);
});

test("#191 listView never shows a hash; secret people listed read-only", () => {
  const v = listView({ people: { abhinav: { name: "Abhinav", agents: ["fyp"], codeHash: "a".repeat(64), files: ["o/r/x/"] } } },
    [{ name: "Deepesh", slug: "deepesh", admin: true, code: "SECRET" }], AGENTS);
  assert.equal(JSON.stringify(v).indexOf("aaaa"), -1);
  assert.equal(JSON.stringify(v).indexOf("SECRET"), -1);
  assert.deepEqual(v.people[0].other, ["files"]);
  assert.equal(v.people[0].hasCode, true);
  assert.deepEqual(v.secretPeople, [{ name: "Deepesh", slug: "deepesh", admin: true }]);
});

// ---------- the endpoint, with GitHub stubbed ----------
const ORIGIN = "https://pages.example";
function setup(initial, opts = {}) {
  const st = { raw: initial, sha: "s1", n: 1, puts: [], conflictOnce: !!opts.conflictOnce };
  const env = {
    ACCESS_CODE: "owner-code-1", OWNER_NAME: "Deepesh",
    ACCESS_CODES: JSON.stringify({ "adm-code-1": { name: "Helper", admin: true }, "abh-code-1": { name: "Abhinav S" } }),
    OWNER_PEPPER: "pep-123", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main", CONFIG_TOKEN: "tok", ALLOWED_ORIGINS: ORIGIN,
    API_RATE_LIMIT_PER_MIN: "100000", RATE_LIMIT_PER_MIN: "100000", ...(opts.env || {}),
  };
  globalThis.fetch = async (url, init = {}) => {
    assert.match(String(url), /^https:\/\/api\.github\.com\/repos\/o\/cfg\/contents\/config\/people\.json/);
    if ((init.method || "GET") === "GET") {
      if (st.raw === null) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify({ sha: st.sha, content: Buffer.from(JSON.stringify(st.raw)).toString("base64") }), { status: 200 });
    }
    const b = JSON.parse(init.body);
    st.auth = (st.auth || []).concat(init.headers.Authorization);
    if (opts.readOnly) return new Response("{}", { status: 403 });
    if (opts.writableBy && init.headers.Authorization !== "Bearer " + opts.writableBy) return new Response("{}", { status: 404 });
    if (st.conflictOnce) { // someone else commits in between
      st.conflictOnce = false;
      st.raw = { ...(st.raw || {}), people: { ...((st.raw && st.raw.people) || {}), other: { name: "Other", agents: ["github"] } } };
      st.sha = "s" + ++st.n;
    }
    if ((b.sha || null) !== (st.raw === null ? null : st.sha)) return new Response("{}", { status: 409 });
    st.puts.push(b);
    st.raw = JSON.parse(Buffer.from(b.content, "base64").toString("utf8"));
    st.sha = "s" + ++st.n;
    return new Response(JSON.stringify({ commit: { sha: "c" + st.n } }), { status: 200 });
  };
  const call = (code, body, origin = ORIGIN) => handlePeople(new Request("https://w/people", { method: "POST", headers: { Origin: origin, "X-Access-Code": code, "Content-Type": "application/json" }, body: JSON.stringify(body) }), env, origin, AGENTS);
  return { st, env, call };
}

test("#191 endpoint: owner only by default; admins with PEOPLE_ADMIN=admins; off switch; wrong origin", async () => {
  const { call, env } = setup({ people: {} });
  assert.equal((await call("abh-code-1", { op: "list" })).status, 403, "a normal user");
  assert.equal((await call("adm-code-1", { op: "list" })).status, 403, "an admin who is not the owner");
  assert.equal((await call("nope", { op: "list" })).status, 401);
  assert.equal((await call("owner-code-1", { op: "list" }, "")).status, 403);
  assert.equal((await call("owner-code-1", { op: "list" })).status, 200);
  env.PEOPLE_ADMIN = "admins";
  assert.equal((await call("adm-code-1", { op: "list" })).status, 200);
  env.PEOPLE_ADMIN = "off";
  assert.equal((await call("owner-code-1", { op: "list" })).status, 403);
  assert.equal(peopleAdminMode({}), "owner");
});

test("#191 endpoint: add makes a code shown once, stores only its hash, and that code then signs in", async () => {
  const { call, st, env } = setup({ repos: { logs: "o/l" }, people: {} });
  const r = await call("owner-code-1", { op: "save", person: { name: "Harshay", agents: ["fyp"], defaultAgent: "fyp" } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.slug, "harshay");
  assert.match(j.code, /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  assert.equal(st.puts.length, 1);
  assert.match(st.puts[0].message, /^people: add harshay \(people page, by deepesh\)$/);
  assert.equal(Buffer.from(st.puts[0].content, "base64").toString().indexOf(j.code), -1, "the plain code is never written");
  assert.equal(st.raw.people.harshay.codeHash, await codeHashOf("pep-123", j.code));
  assert.deepEqual(st.raw.repos, { logs: "o/l" });
  // the existing login path (main.js configEnv + index.js identify) accepts the new code
  const env2 = await configEnv(env, { data: normalizeConfig(st.raw) }, j.code);
  const who = await identify(env2, j.code);
  assert.deepEqual(who, { name: "Harshay", slug: "harshay", admin: false });
  // list never returns the code or the hash
  const l = await (await call("owner-code-1", { op: "list" })).json();
  assert.equal(JSON.stringify(l).indexOf(j.code), -1);
  assert.equal(JSON.stringify(l).indexOf(st.raw.people.harshay.codeHash), -1);
  assert.equal(l.people[0].hasCode, true);
  assert.deepEqual(l.secretPeople.map((p) => p.slug).sort(), ["abhinav-s", "deepesh", "helper"]);
});

test("#191 endpoint: edit keeps the code unless a new one is asked for; remove; names from the secrets refused", async () => {
  const { call, st } = setup({ people: {} });
  const a = await (await call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } })).json();
  const h1 = st.raw.people.ravi.codeHash;
  const e = await (await call("owner-code-1", { op: "save", slug: "ravi", person: { name: "Ravi", agents: ["fyp", "spark"] } })).json();
  assert.equal(e.code, undefined);
  assert.equal(st.raw.people.ravi.codeHash, h1);
  assert.deepEqual(st.raw.people.ravi.agents, ["fyp", "spark"]);
  const n = await (await call("owner-code-1", { op: "save", slug: "ravi", newCode: true, person: { name: "Ravi", agents: ["fyp"] } })).json();
  assert.ok(n.code && n.code !== a.code);
  assert.notEqual(st.raw.people.ravi.codeHash, h1, "old code stops working");
  assert.equal((await call("owner-code-1", { op: "save", person: { name: "Abhinav S", agents: ["fyp"] } })).status, 400, "slug of a secret person");
  const rm = await call("owner-code-1", { op: "remove", slug: "ravi" });
  assert.equal(rm.status, 200);
  assert.equal(st.raw.people.ravi, undefined);
  assert.equal((await call("owner-code-1", { op: "remove", slug: "ravi" })).status, 404);
});

test("#191 endpoint: a parallel edit in between is kept (re-read + re-apply), read-only token gives a clear error", async () => {
  const { call, st } = setup({ people: {} }, { conflictOnce: true });
  const r = await call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } });
  assert.equal(r.status, 200);
  assert.ok(st.raw.people.other && st.raw.people.ravi, "both the other change and ours");
  const ro = setup({ people: {} }, { readOnly: true });
  const x = await ro.call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } });
  assert.equal(x.status, 403);
  assert.equal((await x.json()).error, "config_not_writable");
  const np = setup({ people: {} }, { env: { OWNER_PEPPER: "" } });
  assert.equal((await (await np.call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } })).json()).error, "pepper_missing");
  const nf = setup(null);
  assert.equal((await nf.call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } })).status, 200, "file created when missing");
  assert.ok(nf.st.raw.people.ravi);
});

test("#191 write token order: PEOPLE_WRITE_TOKEN, then the ops App token (ghs_ only), then the config token; next one on 403/404", async () => {
  const { writeTokens } = await import("../src/peopleadmin.js");
  assert.deepEqual(writeTokens({ PEOPLE_WRITE_TOKEN: "p", ARTIFACT_REPO_TOKEN: "ghs_app", AGENT_SYSTEM_PAT: "sys" }).map((t) => t.via), ["PEOPLE_WRITE_TOKEN", "ops App", "config token"]);
  assert.deepEqual(writeTokens({ ARTIFACT_REPO_TOKEN: "github_pat_x", AGENT_SYSTEM_PAT: "sys" }).map((t) => t.via), ["config token"], "a PAT in ARTIFACT_REPO_TOKEN is not borrowed");
  const s = setup({ people: {} }, { writableBy: "ghs_app", env: { ARTIFACT_REPO_TOKEN: "ghs_app", PEOPLE_WRITE_TOKEN: "nope" } });
  const j = await (await s.call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } })).json();
  assert.equal(j.ok, true);
  assert.equal(j.via, "ops App");
  assert.deepEqual(s.st.auth, ["Bearer nope", "Bearer ghs_app"]);
  const n = setup({ people: {} }, { readOnly: true, env: { ARTIFACT_REPO_TOKEN: "ghs_app" } });
  const k = await (await n.call("owner-code-1", { op: "save", person: { name: "Ravi", agents: ["fyp"] } })).json();
  assert.equal(k.error, "config_not_writable");
  assert.deepEqual(k.tried, ["ops App", "config token"]);
});

test("#191 wiring: /people routed by main.js with its own CORS preflight; page files exist", () => {
  const main = fs.readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /"\/people"/);
  assert.match(main, /handlePeople\(request, env, originOf\(request, env\), registry\)/);
  // #199: the People page lives in admin.html (👥 tab); people.html only forwards there (admin199.test.js).
  const html = fs.readFileSync(new URL("../../web/admin.html", import.meta.url), "utf8");
  assert.match(html, /src="config\.js"/);
  assert.match(html, /src="people\.js"/);
});

test("#191 page helpers: same slug rule as the Worker, typed agent list, invite text, error words", async () => {
  await import("../../web/people.js");
  const P = globalThis.AgentPeople;
  const { slugify } = await import("../src/index.js");
  for (const n of ["Ravi K", "  Abhinav  S ", "Ünïcode Näme", "a".repeat(40), "!!!"]) assert.equal(P.slug(n), slugify(n), n);
  assert.deepEqual(P.parseAgents("fyp, spark  fyp;github"), ["fyp", "spark", "github"]);
  assert.deepEqual(P.parseAgents("fyp, *"), ["*"]);
  assert.match(P.invite("Ravi", "abcd-efgh-jkmn-pqrs", "https://x/"), /Access code: abcd-efgh-jkmn-pqrs/);
  assert.match(P.why({ error: "config_not_writable" }), /Contents: read and write/);
  assert.equal(P.why({ error: "unknown_agent", agent: "zz" }), "Unknown agent: zz");
});

test("bug hunt 2026-12-13: names that are Object properties; expiry must be a real day", () => {
  const ctx = { agentIds: ["a"] };
  const add = applyChange({ people: {} }, { op: "save", person: { name: "Constructor", agents: ["a"] }, codeHash: "h" }, ctx);
  assert.equal(add.error, undefined);
  assert.equal(add.raw.people.constructor.name, "Constructor");
  assert.equal(applyChange({ people: {} }, { op: "remove", slug: "constructor" }, ctx).error, "not_found");
  assert.equal(applyChange({ people: {} }, { op: "save", slug: "constructor", person: { name: "X", agents: ["a"] } }, ctx).error, "not_found");
  assert.equal(realDay("2026-02-28"), true);
  assert.equal(realDay("2028-02-29"), true);
  assert.equal(realDay("2026-02-31"), false);
  assert.equal(realDay("2026-13-01"), false);
  assert.equal(cleanPerson({ name: "A", agents: ["a"], expires: "2026-02-31" }, ["a"]).error, "bad_expires");
  assert.equal(cleanPerson({ name: "A", agents: ["a"], expires: "2026-02-28" }, ["a"]).fields.expires, "2026-02-28");
});
