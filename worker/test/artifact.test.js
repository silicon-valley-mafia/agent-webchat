import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, {
  _resetRateLimiter, safeFileName, partName, partBytes, uploadIdOk, newUploadId, artifactFolder,
  MAX_BODY, MAX_PART, DEFAULT_PART, signTicket, identify, partBytes as pbOf,
} from "../src/index.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "test-secret",
  ACCESS_CODE: "open-sesame",
  ACCESS_CODES: JSON.stringify({ "ravi-code": "Ravi" }),
  LOG_REPO: "silicon-valley-mafia/agent-webchat-logs",
  LOG_REPO_TOKEN: "gh-token",
  ARTIFACT_REPO: "silicon-valley-mafia/artifacts-10",
  OWNER_NAME: "Deepesh",
};
const CONTENTS = "https://api.github.com/repos/silicon-valley-mafia/artifacts-10/contents/";

let puts, repoReads;
function mockFetch(status = () => 201, message = "", branch = "main") {
  puts = [];
  repoReads = 0;
  globalThis.fetch = async (url, init = {}) => {
    if (url === "https://api.github.com/repos/silicon-valley-mafia/artifacts-10") { // W3: size + default branch read
      repoReads++;
      return Response.json({ size: 1, default_branch: branch });
    }
    assert.ok(url.startsWith(CONTENTS), "only the artifact repo is written: " + url);
    assert.equal(init.method, "PUT");
    let body = init.body;
    if (body && typeof body.getReader === "function") body = await new Response(body).text();
    puts.push({ path: decodeURIComponent(url.slice(CONTENTS.length)), init, body });
    const s = status(puts.length);
    return new Response(JSON.stringify({ message }), { status: s });
  };
}

function post(path, body, headers = {}) {
  const h = { Origin: ORIGIN, "X-Access-Code": "open-sesame", "CF-Connecting-IP": "9.9.9.9", "Content-Type": "application/json", ...headers };
  return new Request("https://w.example" + path, { method: "POST", headers: h, body: typeof body === "string" ? body : JSON.stringify(body) });
}
async function begin(extra = {}, code = "open-sesame") {
  const r = await worker.fetch(post("/artifact", { op: "begin", conversationId: "Conv-1", name: "big video.mp4", size: 10, ...extra }, { "X-Access-Code": code }), env);
  return { status: r.status, j: await r.json() };
}
// W3: the page sends the raw base64 as text/plain; an object here means {content} (empty -> a 3-byte "AAAA")
// W5: every put carries a ticket; by default one signed for exactly this request (q.ticket: null = none)
async function ticketFor(q, code, e = env, z = 1e12) {
  const who = await identify(e, code);
  const n = parseInt(q.n, 10) || 1;
  return signTicket(e, { u: q.uploadId, c: q.conversationId, s: who ? who.slug : "", r: q.repo || e.ARTIFACT_REPO, f: safeFileName(q.name), z, pb: pbOf(e), n });
}
async function putReq(q, body, headers = {}) {
  q = { ...q };
  if (q.ticket === undefined) q.ticket = await ticketFor(q, headers["X-Access-Code"] || "open-sesame");
  if (q.ticket === null) delete q.ticket;
  const qs = new URLSearchParams(q).toString();
  const b = typeof body === "string" ? body : (body && body.content) || "AAAA";
  return post("/artifact/put?" + qs, b, { "Content-Type": "text/plain", "Content-Length": String(new TextEncoder().encode(b).length), ...headers });
}

beforeEach(() => {
  _resetRateLimiter();
  mockFetch();
});

test("helpers: names, parts, sizes", () => {
  assert.equal(safeFileName("../../etc/passwd"), "passwd");
  assert.equal(safeFileName("C:\\x\\my report (v2).pdf"), "my report (v2).pdf");
  assert.equal(safeFileName("..."), "file");
  assert.equal(safeFileName("नमस्ते.txt"), "______.txt");
  assert.equal(partName("a.bin", 1, 1), "a.bin");
  assert.equal(partName("a.bin", 2, 3), "a.bin.part02of03");
  assert.equal(partName("a.bin", 7, 120), "a.bin.part007of120");
  assert.equal(partBytes({}), DEFAULT_PART);
  assert.equal(partBytes({ ARTIFACT_PART_BYTES: "999999999" }), MAX_PART);
  // a full part, base64-encoded inside the JSON body, still fits Cloudflare's 100 MB request cap
  assert.ok(Math.ceil(MAX_PART / 3) * 4 + 4096 < MAX_BODY);
  assert.ok(Math.ceil(DEFAULT_PART / 3) * 4 + 4096 < MAX_BODY);
});

test("upload ids: minted in IST, valid for 2 days only", () => {
  const now = Date.parse("2026-11-26T21:37:00Z"); // 03:07 IST on the 27th
  const id = newUploadId(env, now);
  assert.match(id, /^20261127-030700-[a-z0-9]{4}$/);
  assert.ok(uploadIdOk(env, id, now));
  assert.ok(!uploadIdOk(env, id, now + 3 * 86400000));
  assert.ok(!uploadIdOk(env, "20261127-030700-ABCD", now));
  assert.ok(!uploadIdOk(env, "../../x", now));
  assert.equal(artifactFolder({ slug: "deepesh" }, "Conv|1", id), "webchat-uploads/2026-11-27/deepesh--Conv_1/030700-" + id.slice(-4));
});

test("begin: worker picks folder and part names", async () => {
  const { status, j } = await begin({ size: DEFAULT_PART * 2 + 5 });
  assert.equal(status, 200);
  assert.equal(j.enabled, true);
  assert.equal(j.repo, "silicon-valley-mafia/artifacts-10");
  assert.equal(j.parts, 3);
  assert.deepEqual(j.names, ["big video.mp4.part01of03", "big video.mp4.part02of03", "big video.mp4.part03of03"]);
  assert.match(j.folder, /^webchat-uploads\/\d{4}-\d{2}-\d{2}\/deepesh--Conv-1\/\d{6}-[a-z0-9]{4}$/);
  assert.equal(puts.length, 0, "begin writes nothing");
  const small = await begin({ size: 1000 });
  assert.deepEqual(small.j.names, ["big video.mp4"]);
});

test("begin: too large / disabled / bad input", async () => {
  assert.equal((await begin({ size: 2 * 1024 ** 3 })).status, 200, "TODO #5: no 1 GiB cap");
  assert.equal((await begin({ size: 1001 * DEFAULT_PART })).status, 413, "over 1000 parts");
  assert.equal((await begin({ size: -1 })).status, 400);
  assert.equal((await begin({ conversationId: "bad id!" })).status, 400);
  const r = await worker.fetch(post("/artifact", { op: "begin", conversationId: "Conv-1", name: "x", size: 1 }), { ...env, ARTIFACT_REPO: "" });
  assert.deepEqual(await r.json(), { enabled: false, reason: "artifacts_disabled" });
});

test("put: base64 is streamed through, wrapped in the Worker's own keys, to the worker-chosen path", async () => {
  const { j } = await begin({ size: 3 });
  const r = await worker.fetch(await putReq({ conversationId: "Conv-1", uploadId: j.uploadId, name: "big video.mp4", i: 1, n: 1 }, "YWJj"), env);
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.ok, true);
  assert.equal(out.path, j.folder + "/big video.mp4");
  assert.equal(puts.length, 1);
  assert.equal(puts[0].path, j.folder + "/big video.mp4");
  const expected = '{"content":"YWJj","message":"webchat upload (deepesh): big video.mp4","branch":"main","sha":null,' +
    '"committer":{"name":"agent-webchat","email":"agent-webchat@users.noreply.github.com"},' +
    '"author":{"name":"agent-webchat","email":"agent-webchat@users.noreply.github.com"}}';
  assert.equal(puts[0].body, expected);
  assert.equal(puts[0].init.headers.Authorization, "Bearer gh-token");
  assert.equal(puts[0].init.headers["Content-Length"], String(expected.length));
});

test("W3: keys smuggled into the body are overridden (GitHub keeps the last duplicate key)", async () => {
  const { j } = await begin({ size: 3 });
  const evil = 'YWJj","sha":"0123456789abcdef0123456789abcdef01234567","branch":"evil","message":"forged",' +
    '"author":{"name":"Mallory","email":"m@x"},"committer":{"name":"Mallory","email":"m@x"},"content":"YWJj';
  const r = await worker.fetch(await putReq({ conversationId: "Conv-1", uploadId: j.uploadId, name: "MANIFEST.md", i: 1, n: 1 }, evil), env);
  assert.equal(r.status, 200);
  const sent = JSON.parse(puts[0].body); // JSON.parse keeps the last duplicate, like GitHub (checked live)
  assert.equal(sent.sha, null, "no sha: an existing part / MANIFEST.md can't be replaced");
  assert.equal(sent.branch, "main");
  assert.equal(sent.message, "webchat upload (deepesh): MANIFEST.md");
  assert.deepEqual(sent.author, { name: "agent-webchat", email: "agent-webchat@users.noreply.github.com" });
  assert.deepEqual(sent.committer, sent.author);
  assert.ok(puts[0].body.endsWith(',"sha":null,"committer":{"name":"agent-webchat","email":"agent-webchat@users.noreply.github.com"},"author":{"name":"agent-webchat","email":"agent-webchat@users.noreply.github.com"}}'), "Worker keys come last");
});

test("W3: a page from before the fix (JSON body) is refused, nothing written", async () => {
  const { j } = await begin({ size: 3 });
  const q = { conversationId: "Conv-1", uploadId: j.uploadId, name: "a", i: 1, n: 1 };
  const r = await worker.fetch(await putReq(q, '{"content":"YWJj","sha":"x"}', { "Content-Type": "application/json" }), env);
  assert.equal(r.status, 415);
  assert.equal((await r.json()).error, "old_page");
  assert.equal(puts.length, 0);
});

test("W3: branch = ARTIFACT_BRANCH, else the repo's default branch (read once per isolate)", async () => {
  const { _resetPoolCache } = await import("../src/pool.js");
  _resetPoolCache();
  mockFetch(() => 201, "", "trunk");
  const { j } = await begin({ size: 3 });
  const q = { conversationId: "Conv-1", uploadId: j.uploadId, name: "a", i: 1, n: 2 };
  await worker.fetch(await putReq(q, "YWJj"), env);
  await worker.fetch(await putReq({ ...q, i: 2 }, "YWJj"), env);
  assert.equal(JSON.parse(puts[0].body).branch, "trunk");
  assert.equal(JSON.parse(puts[1].body).branch, "trunk");
  assert.equal(JSON.parse(puts[1].body).message, "webchat upload (deepesh): a part 2/2");
  assert.equal(repoReads, 1, "one repo read, then cached");
  _resetPoolCache();
  mockFetch();
  await worker.fetch(await putReq(q, "YWJj"), { ...env, ARTIFACT_BRANCH: "uploads" });
  assert.equal(JSON.parse(puts[0].body).branch, "uploads");
  assert.equal(repoReads, 0);
  _resetPoolCache();
});

test("put: a name with ../ can't escape the folder; part names come from i/n", async () => {
  const { j } = await begin({ size: 3 });
  await worker.fetch(await putReq({ conversationId: "Conv-1", uploadId: j.uploadId, name: "../../logs/x.md", i: 2, n: 3 }, { content: "" }), env);
  assert.equal(puts[0].path, j.folder + "/x.md.part02of03");
});

test("put: person in the path comes from the access code, not the request", async () => {
  const { j } = await begin({ size: 3 }, "ravi-code");
  assert.match(j.folder, /\/ravi--Conv-1\//);
  await worker.fetch(await putReq({ conversationId: "Conv-1", uploadId: j.uploadId, name: "a", i: 1, n: 1 }, { content: "" }, { "X-Access-Code": "ravi-code" }), env);
  assert.match(puts[0].path, /^webchat-uploads\/[^/]+\/ravi--Conv-1\//);
});

test("put: existing path (422 sha) = ok/exists; conflicts ask the browser to retry; other errors surface", async () => {
  const { j } = await begin({ size: 3 });
  const q = { conversationId: "Conv-1", uploadId: j.uploadId, name: "a", i: 1, n: 1 };
  mockFetch(() => 422, "Invalid request.\n\n\"sha\" wasn't supplied.");
  assert.deepEqual(await (await worker.fetch(await putReq(q, { content: "" }), env)).json(), { ok: true, exists: true, path: j.folder + "/a", repo: env.ARTIFACT_REPO });
  mockFetch(() => 409);
  const c = await worker.fetch(await putReq(q, { content: "" }), env);
  assert.equal(c.status, 503);
  assert.equal((await c.json()).retry, true);
  mockFetch(() => 422, "content is not valid Base64");
  const bad = await worker.fetch(await putReq(q, { content: "!!" }), env);
  assert.equal(bad.status, 502);
  assert.equal((await bad.json()).error, "github_write_422");
});

test("put: validation (upload id, part range, type, length)", async () => {
  const { j } = await begin({ size: 3 });
  const ok = { conversationId: "Conv-1", uploadId: j.uploadId, name: "a", i: 1, n: 1 };
  assert.equal((await worker.fetch(await putReq({ ...ok, uploadId: "20200101-000000-abcd" }, {}), env)).status, 400);
  assert.equal((await worker.fetch(await putReq({ ...ok, i: 2 }, {}), env)).status, 400);
  assert.equal((await worker.fetch(await putReq({ ...ok, n: 1001, i: 1 }, {}), env)).status, 400);
  assert.equal((await worker.fetch(await putReq(ok, {}, { "Content-Type": "application/octet-stream" }), env)).status, 415);
  assert.equal((await worker.fetch(await putReq(ok, {}, { "Content-Length": String(MAX_BODY + 1) }), env)).status, 413);
  assert.equal((await worker.fetch(await putReq(ok, {}, { "X-Access-Code": "nope" }), env)).status, 401);
  assert.equal(puts.length, 0);
});

test("manifest: create-only MANIFEST.md with parts, hashes and a join recipe", async () => {
  const size = DEFAULT_PART + 10;
  const { j } = await begin({ size });
  const h = "a".repeat(64);
  const r = await worker.fetch(post("/artifact", {
    op: "manifest", ticket: j.ticket, conversationId: "Conv-1", uploadId: j.uploadId, name: "big video.mp4", size, type: "video/mp4", sha256: h,
    parts: [{ bytes: DEFAULT_PART, sha256: h, ok: true }, { bytes: 10, sha256: "nothex", ok: false }],
  }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).path, j.folder + "/MANIFEST.md");
  assert.equal(puts.length, 1);
  assert.equal(puts[0].path, j.folder + "/MANIFEST.md");
  const sent = JSON.parse(puts[0].body);
  assert.equal(sent.branch, undefined, "artifact repo uses its default branch");
  const text = new TextDecoder().decode(Uint8Array.from(atob(sent.content), (c) => c.charCodeAt(0)));
  assert.match(text, /\| Uploaded by \| Deepesh \|/);
  assert.match(text, /\| SHA-256 \| `a{64}` \|/);
  assert.match(text, /`big video.mp4.part01of02` \| 73400320 \| `a{64}` \| yes/);
  assert.match(text, /`big video.mp4.part02of02` \| 10 \|  \| \*\*NO\*\*/);
  assert.match(text, /cat -- 'big video.mp4.part01of02' 'big video.mp4.part02of02' > 'big video.mp4'/);
  assert.match(text, /copy \/b "big video.mp4.part01of02"\+"big video.mp4.part02of02" "big video.mp4"/);
});

test("manifest: part count must match the size", async () => {
  const { j } = await begin({ size: 5, name: "a" });
  const r = await worker.fetch(post("/artifact", { op: "manifest", ticket: j.ticket, conversationId: "Conv-1", uploadId: j.uploadId, name: "a", size: 5, parts: [{}, {}] }), env);
  assert.equal(r.status, 400);
  assert.equal(puts.length, 0);
});

test("health reports artifacts flag; separate artifact token is used when set", async () => {
  const h = await (await worker.fetch(new Request("https://w.example/health"), env)).json();
  assert.equal(h.artifacts, true);
  const env2 = { ...env, ARTIFACT_REPO_TOKEN: "art-token" };
  const b = await worker.fetch(post("/artifact", { op: "begin", conversationId: "Conv-1", name: "a", size: 1 }), env2);
  const { uploadId } = await b.json();
  await worker.fetch(await putReq({ conversationId: "Conv-1", uploadId, name: "a", i: 1, n: 1 }, { content: "" }), env2);
  assert.equal(puts[0].init.headers.Authorization, "Bearer art-token");
});

// TODO-6 #87 part 3: an agent file saved by the page (source "agent") is labelled in its manifest
test("manifest: source agent → 'sent by the agent', anything else → 'Uploaded by'", async () => {
  const { j } = await begin({ size: 5, name: "r.docx" });
  await worker.fetch(post("/artifact", { op: "manifest", ticket: j.ticket, conversationId: "Conv-1", uploadId: j.uploadId, name: "r.docx", size: 5, parts: [{ bytes: 5, ok: true }], source: "agent" }), env);
  const t1 = new TextDecoder().decode(Uint8Array.from(atob(JSON.parse(puts[0].body).content), (c) => c.charCodeAt(0)));
  assert.match(t1, /\| Source \| \*\*sent by the agent\*\*, saved by Deepesh's web page/);
  const b2 = await begin({ size: 5, name: "r.docx" });
  await worker.fetch(post("/artifact", { op: "manifest", ticket: b2.j.ticket, conversationId: "Conv-1", uploadId: b2.j.uploadId, name: "r.docx", size: 5, parts: [{ bytes: 5, ok: true }], source: "<b>agent</b>" }), env);
  const t2 = new TextDecoder().decode(Uint8Array.from(atob(JSON.parse(puts[puts.length - 1].body).content), (c) => c.charCodeAt(0)));
  assert.match(t2, /\| Uploaded by \| Deepesh \|/);
});

test("bug hunt 17: the Linux rebuild line works for a name starting with '-' (cat --), checked with a real shell", async () => {
  const { manifestText: mt, safeFileName: sf, partName: pn } = await import("../src/artifacts.js");
  const { execFileSync } = await import("node:child_process");
  const fsm = await import("node:fs");
  const os = await import("node:os");
  const pth = await import("node:path");
  const base = sf("-n report.txt");
  assert.equal(base, "-n report.txt");
  const parts = [1, 2].map((i) => ({ name: pn(base, i, 2), bytes: 3, sha256: "", ok: true }));
  const text = mt({ name: "Deepesh", slug: "deepesh" }, "c1", "20261213-120000-abcd", "f", { name: base, safeName: base, type: "text/plain", size: 6, sha256: "", parts });
  const line = text.split("\n").find((l) => l.startsWith("cat "));
  const dir = fsm.mkdtempSync(pth.join(os.tmpdir(), "bh17-"));
  fsm.writeFileSync(pth.join(dir, parts[0].name), "abc");
  fsm.writeFileSync(pth.join(dir, parts[1].name), "def");
  execFileSync("sh", ["-c", line], { cwd: dir });
  assert.equal(fsm.readFileSync(pth.join(dir, base), "utf8"), "abcdef");
  fsm.rmSync(dir, { recursive: true, force: true });
});
