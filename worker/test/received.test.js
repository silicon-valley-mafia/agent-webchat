// TODO-6 #87: files an agent sends back are saved to the artifacts pool by /log; the Direct Line token never goes to git.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { _resetRateLimiter, describeAttachment, renderTranscript } from "../src/index.js";
import { toBase64, cleanLink, hostAllowed, agentFileMaxBytes, dataUriBytes } from "../src/received.js";
import { _resetPoolCache } from "../src/pool.js";
import { normalizeConfig } from "../src/config.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const LOGS = "silicon-valley-mafia/agent-webchat-logs";
const ART = "silicon-valley-mafia/agent-webchat-artifcats-1";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "test-secret",
  ACCESS_CODE: "open-sesame",
  LOG_REPO: LOGS,
  LOG_REPO_TOKEN: "gh-token",
  ARTIFACT_REPO: ART,
  OWNER_NAME: "Deepesh",
};
const FOLDER = "logs/2026-11-27/0140-deepesh--Conv-87-in";
const DL = "https://directline.botframework.com/v3/directline/conversations/Conv-87-in/attachments/";
const DOCX = new Uint8Array(3000).map((_, i) => (i * 37 + 11) & 255);
const dlUrl = (id) => "https://directline.botframework.com/attachments/Conv-87-in/" + id + "/0?t=SECRET-DL-TOKEN";

function acts(atts) {
  return [
    { id: "c|1", type: "message", text: "make a report", timestamp: "2026-11-26T20:10:05Z", from: { id: "dl_abc", role: "user" } },
    { id: "c|2", type: "message", text: "Here it is", timestamp: "2026-11-26T20:10:09Z", from: { id: "bot1", name: "CONDUCTOR", role: "bot" }, attachments: atts },
  ];
}

let puts, downloads, A, files;
function mockFetch({ putStatus = () => 201, sizes = {} } = {}) {
  puts = [];
  downloads = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.includes("/v3/directline/conversations/") && url.includes("/activities")) {
      return Response.json({ activities: url.includes("watermark=") ? [] : A, watermark: "2" });
    }
    if (url.startsWith("https://directline.botframework.com/attachments/")) {
      downloads.push(url);
      const id = url.split("/")[5];
      if (id === "gone") return new Response("expired", { status: 403 });
      const body = files[id];
      return new Response(body, { status: 200, headers: { "Content-Length": String(body.length) } });
    }
    const m = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(url);
    if (m) {
      assert.equal(init.method, "PUT");
      const body = JSON.parse(init.body);
      const path = decodeURIComponent(m[2]);
      puts.push({ repo: m[1], path, body });
      const st = putStatus(path);
      return new Response(st === 422 ? '{"message":"Invalid request.\\n\\n\\"sha\\" wasn\'t supplied."}' : "{}", { status: st });
    }
    const r = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)$/.exec(url);
    if (r) return Response.json({ size: sizes[r[1]] ?? 1000 });
    throw new Error("unexpected fetch " + url);
  };
}
function req(body) {
  return new Request("https://worker.example/log", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": "open-sesame", "CF-Connecting-IP": "1.2.3.4", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const text = (p) => new TextDecoder().decode(Uint8Array.from(atob(p.body.content), (c) => c.charCodeAt(0)));
const bytesOf = (p) => Uint8Array.from(atob(p.body.content), (c) => c.charCodeAt(0));
async function sha(u8) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", u8)), (b) => b.toString(16).padStart(2, "0")).join("");
}

beforeEach(() => {
  _resetRateLimiter();
  _resetPoolCache();
  files = { f1: DOCX, small: new TextEncoder().encode("# report\n") };
});

test("toBase64 matches Buffer for every remainder and random bytes", () => {
  for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 100, 4097, 65536 + 2]) {
    const u = new Uint8Array(n).map((_, i) => (i * 131 + 7) & 255);
    assert.equal(toBase64(u), Buffer.from(u).toString("base64"), "n=" + n);
  }
});

test("cleanLink drops the token; hostAllowed = https *.botframework.com + AGENT_FILE_HOSTS", () => {
  assert.equal(cleanLink(dlUrl("x")), "https://directline.botframework.com/attachments/Conv-87-in/x/0");
  assert.equal(cleanLink("data:text/plain,hi"), "");
  assert.equal(cleanLink("not a url"), "");
  assert.ok(hostAllowed({}, dlUrl("x")));
  assert.ok(hostAllowed({}, "https://europe.directline.botframework.com/a"));
  assert.ok(!hostAllowed({}, "http://directline.botframework.com/a"), "https only");
  assert.ok(!hostAllowed({}, "https://evil.example/botframework.com"));
  assert.ok(!hostAllowed({}, "https://botframework.com.evil.example/a"));
  assert.ok(hostAllowed({ AGENT_FILE_HOSTS: "files.example, *.blob.core.windows.net" }, "https://x.blob.core.windows.net/c/f"));
  assert.ok(hostAllowed({ AGENT_FILE_HOSTS: "files.example" }, "https://files.example/f"));
});

test("agentFileMaxBytes: default 2 MB, 0 = off, capped at 25 MB, junk = default", () => {
  assert.equal(agentFileMaxBytes({}), 2 * 1048576);
  assert.equal(agentFileMaxBytes({ AGENT_FILE_MAX_MB: "0" }), 0);
  assert.equal(agentFileMaxBytes({ AGENT_FILE_MAX_MB: "5" }), 5 * 1048576);
  assert.equal(agentFileMaxBytes({ AGENT_FILE_MAX_MB: "999" }), 25 * 1048576);
  assert.equal(agentFileMaxBytes({ AGENT_FILE_MAX_MB: "x" }), 2 * 1048576);
  assert.equal(normalizeConfig({ people: {}, repos: { agentFilesMaxMB: 4 } }).repos.agentFilesMaxMB, 4);
  assert.equal((normalizeConfig({ people: {}, repos: { agentFilesMaxMB: 99 } }).repos || {}).agentFilesMaxMB, undefined);
});

test("/log saves an agent's file to the artifacts repo and names it in the message; no token anywhere", async () => {
  A = acts([{ contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", name: "Report for Prof.docx", contentUrl: dlUrl("f1") }]);
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.logged, true);
  assert.equal(j.agentFiles.saved, 1);
  assert.deepEqual(j.agentFiles.notSaved, []);
  const file = puts.find((p) => p.repo === ART);
  assert.equal(file.path, "webchat-received/2026-11-27/0140-deepesh--Conv-87-in/0002-1-Report for Prof.docx");
  // #87 part 2: the reply lists the copy so the page can link to it
  const sf = j.agentFiles.savedFiles;
  assert.equal(sf.length, 1);
  assert.deepEqual({ ...sf[0], bytes: undefined }, { message: 2, name: "Report for Prof.docx", repo: sf[0].repo, path: file.path, bytes: undefined });
  assert.ok(String(sf[0].repo).endsWith(String(ART).split("/").pop()));
  assert.ok(sf[0].bytes > 0);
  assert.deepEqual(bytesOf(file), DOCX, "exact bytes");
  const msg = puts.find((p) => p.path === FOLDER + "/0002-014009-agent.md");
  const t = text(msg);
  assert.ok(t.includes("— saved to `" + ART + "` → `" + file.path + "` (3000 bytes, SHA-256 `" + (await sha(DOCX)) + "`)"), t);
  assert.ok(puts.indexOf(file) < puts.indexOf(msg), "file first, then the message that names it");
  assert.ok(!puts.some((p) => JSON.stringify(p.body).includes("SECRET")), "token never written");
  assert.ok(!t.includes("directline.botframework.com"), "saved file -> no link at all");
});

test("an expired link / a disallowed host / a too-big file -> 'not saved' with reason, still no token", async () => {
  files.big = new Uint8Array(3 * 1048576);
  A = acts([
    { contentType: "application/pdf", name: "old.pdf", contentUrl: dlUrl("gone") },
    { contentType: "application/pdf", name: "elsewhere.pdf", contentUrl: "https://evil.example/f.pdf?sig=SECRET-SAS" },
    { contentType: "application/zip", name: "big.zip", contentUrl: dlUrl("big") },
  ]);
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.agentFiles.saved, 0);
  assert.deepEqual(j.agentFiles.notSaved.map((x) => x.name), ["old.pdf", "elsewhere.pdf", "big.zip"]);
  // #87 part 3: only the over-the-cap file is marked for the page to save, with where to find it in the chat
  assert.deepEqual(j.agentFiles.notSaved.map((x) => [x.tooBig || false, x.id, x.k]), [[false, undefined, undefined], [false, undefined, undefined], [true, "c|2", 2]]);
  const t = text(puts.find((p) => p.path === FOLDER + "/0002-014009-agent.md"));
  assert.match(t, /old\.pdf.*not saved: download failed \(HTTP 403; the link may have expired\) · link \(expires; access token removed\): https:\/\/directline\.botframework\.com\/attachments\/Conv-87-in\/gone\/0\n/);
  assert.match(t, /elsewhere\.pdf.*not saved: link host evil\.example is not on the allowed list/);
  assert.match(t, /big\.zip.*not saved: file is 3\.0 MB, over the 2\.0 MB limit/);
  assert.ok(!downloads.some((u) => u.includes("evil")), "never fetched a disallowed host");
  assert.ok(!puts.some((p) => JSON.stringify(p.body).includes("SECRET")));
  assert.ok(!puts.some((p) => p.repo === ART), "nothing saved");
});

test("inline data: URI is saved without a download; user attachments are never downloaded", async () => {
  A = acts([{ contentType: "text/markdown", name: "notes.md", contentUrl: "data:text/markdown;base64," + btoa("# hi\n") }]);
  A[0].attachments = [{ contentType: "application/pdf", name: "mine.pdf", contentUrl: dlUrl("small") }];
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.agentFiles.saved, 1);
  assert.equal(downloads.length, 0, "data: needs no download, the user's own file is saved by the page (#70)");
  const f = puts.find((p) => p.repo === ART);
  assert.equal(text(f), "# hi\n");
  assert.equal(f.path.endsWith("/0002-1-notes.md"), true);
  assert.match(text(puts.find((p) => p.path === FOLDER + "/0001-014005-user.md")), /mine\.pdf.*access token removed\): https:\/\/directline\.botframework\.com\/attachments\/Conv-87-in\/small\/0\n/);
});

test("agentFilesMaxMB = 0: nothing downloaded, reason logged", async () => {
  A = acts([{ contentType: "application/pdf", name: "r.pdf", contentUrl: dlUrl("f1") }]);
  mockFetch();
  await worker.fetch(req({ conversationId: "Conv-87-in" }), { ...env, AGENT_FILE_MAX_MB: "0" });
  assert.equal(downloads.length, 0);
  assert.match(text(puts.find((p) => p.path === FOLDER + "/0002-014009-agent.md")), /not saved: saving agent files is switched off/);
});

test("GitHub 5xx on the file -> 502 and the message is NOT written (retry later re-saves, create-only)", async () => {
  A = acts([{ contentType: "application/pdf", name: "r.pdf", contentUrl: dlUrl("f1") }]);
  mockFetch({ putStatus: (p) => (p.startsWith("webchat-received/") ? 500 : 201) });
  const r = await worker.fetch(req({ conversationId: "Conv-87-in" }), env);
  assert.equal(r.status, 502);
  assert.ok(!puts.some((p) => p.path === FOLDER + "/0002-014009-agent.md"));
  // retry: the file already exists (422) -> counted as saved, message written
  mockFetch({ putStatus: (p) => (p.startsWith("webchat-received/") ? 422 : 201) });
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in", since: 1 }), env)).json();
  assert.equal(j.agentFiles.saved, 1);
  assert.match(text(puts.find((p) => p.path === FOLDER + "/0002-014009-agent.md")), /saved to `/);
});

test("CPU guard: at most agentFilesMaxMB encoded per /log call; the rest waits for the next call", async () => {
  files.a = new Uint8Array(1.5 * 1048576);
  files.b = new Uint8Array(1.5 * 1048576);
  A = acts([{ contentType: "application/zip", name: "a.zip", contentUrl: dlUrl("a") }]);
  A.push({ id: "c|3", type: "message", text: "and another", timestamp: "2026-11-26T20:10:20Z", from: { id: "bot1", name: "CONDUCTOR", role: "bot" }, attachments: [{ contentType: "application/zip", name: "b.zip", contentUrl: dlUrl("b") }] });
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.total, 2);
  assert.equal(j.more, true);
  assert.equal(puts.filter((p) => p.repo === ART).length, 1);
  mockFetch();
  const j2 = await (await worker.fetch(req({ conversationId: "Conv-87-in", since: 2 }), env)).json();
  assert.equal(j2.total, 3);
  assert.equal(j2.more, false);
  assert.ok(puts.some((p) => p.path.endsWith("/0003-1-b.zip")));
});

test("pool: the agent's file goes to the first pool repo with room", async () => {
  A = acts([{ contentType: "application/pdf", name: "r.pdf", contentUrl: dlUrl("f1") }]);
  mockFetch({ sizes: { [ART]: 4600 * 1024, "silicon-valley-mafia/agent-webchat-artifcats-2": 0 } });
  const pool = ART + ",silicon-valley-mafia/agent-webchat-artifcats-2";
  await worker.fetch(req({ conversationId: "Conv-87-in" }), { ...env, ARTIFACT_POOL: pool });
  assert.equal(puts.find((p) => p.path.startsWith("webchat-received/")).repo, "silicon-valley-mafia/agent-webchat-artifcats-2");
});

test("describeAttachment / /export transcript: token removed, cards unchanged", () => {
  const line = describeAttachment({ name: "x.pdf", contentType: "application/pdf", contentUrl: dlUrl("q") });
  assert.ok(!line.includes("SECRET") && line.includes("/attachments/Conv-87-in/q/0"));
  assert.match(describeAttachment({ contentType: "application/vnd.microsoft.card.hero", content: { title: "t" } }), /hero card/);
  const md = renderTranscript("Conv-87-in", acts([{ name: "x.pdf", contentType: "application/pdf", contentUrl: dlUrl("q") }]), 330, { name: "Deepesh" });
  assert.ok(!md.includes("SECRET"));
  assert.equal(dataUriBytes("data:,a%20b").length, 3);
  assert.equal(dataUriBytes("data:x;base64,@@@"), null);
});

// TODO-6 #89 follow-up: /log marks a routed reply without "answered-by … | routed: yes" and reports the turn once closed.
test("/log route check: line in the agent file, routeCheck only after the user writes again, once", async () => {
  const routed = [
    { id: "c|1", type: "message", text: "[route: coach]\nwhat is your name", timestamp: "2026-11-26T20:10:05Z", from: { id: "dl_abc", role: "user" } },
    { id: "c|2", type: "message", text: "I am SPARK.", timestamp: "2026-11-26T20:10:09Z", from: { id: "bot1", name: "SPARK", role: "bot" } },
  ];
  A = routed;
  mockFetch();
  let j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.logged, true);
  assert.equal(j.routeCheck, undefined, "turn still open");
  const agentFile = puts.find((p) => p.path.endsWith("-agent.md"));
  assert.match(text(agentFile), /⚠ Route check: this reply to a `\[route: coach\]` message has no `answered-by/);
  assert.doesNotMatch(text(puts.find((p) => p.path.endsWith("-user.md"))), /Route check/);

  A = routed.concat([{ id: "c|3", type: "message", text: "hm", timestamp: "2026-11-26T20:11:00Z", from: { id: "dl_abc", role: "user" } }]);
  mockFetch();
  j = await (await worker.fetch(req({ conversationId: "Conv-87-in", since: 2 }), env)).json();
  assert.deepEqual(j.routeCheck, { unconfirmed: [{ message: 1, route: "coach", replies: 1 }] });

  mockFetch();
  j = await (await worker.fetch(req({ conversationId: "Conv-87-in", since: 3 }), env)).json();
  assert.equal(j.routeCheck, undefined, "reported once");
});

test("/log route check: a confirmed relay writes no line and reports nothing", async () => {
  A = [
    { id: "c|1", type: "message", text: "[route: coach]\nq", timestamp: "2026-11-26T20:10:05Z", from: { id: "dl_abc", role: "user" } },
    { id: "c|2", type: "message", text: "Answer.\n\nSkipped: SharePoint (needs a signed-in user)\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes", timestamp: "2026-11-26T20:10:09Z", from: { id: "bot1", name: "SPARK", role: "bot" } },
    { id: "c|3", type: "message", text: "thanks", timestamp: "2026-11-26T20:11:00Z", from: { id: "dl_abc", role: "user" } },
  ];
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.routeCheck, undefined);
  assert.ok(puts.every((p) => !/Route check/.test(text(p))));
});

test("/log route check: own-id route skipped for the chat's agent (LOG_AGENT_ID, set per request by main.js)", async () => {
  A = [
    { id: "c|1", type: "message", text: "[route: spark]\nq", timestamp: "2026-11-26T20:10:05Z", from: { id: "dl_abc", role: "user" } },
    { id: "c|2", type: "message", text: "Sure.", timestamp: "2026-11-26T20:10:09Z", from: { id: "bot1", name: "SPARK", role: "bot" } },
    { id: "c|3", type: "message", text: "ok", timestamp: "2026-11-26T20:11:00Z", from: { id: "dl_abc", role: "user" } },
  ];
  mockFetch();
  let j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), { ...env, LOG_AGENT_ID: "spark" })).json();
  assert.equal(j.routeCheck, undefined);
  assert.ok(puts.every((p) => !/Route check/.test(text(p))));
  mockFetch();
  j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), { ...env, LOG_AGENT_ID: "conductor" })).json();
  assert.deepEqual(j.routeCheck, { unconfirmed: [{ message: 1, route: "spark", replies: 1 }] }, "another agent: checked");
});

test("#87 part 3: an inline data: file over the cap is marked for the page too", async () => {
  const b64 = Buffer.from(new Uint8Array(3 * 1048576)).toString("base64");
  A = acts([{ contentType: "application/zip", name: "inline.zip", contentUrl: "data:application/zip;base64," + b64 }]);
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.deepEqual(j.agentFiles.notSaved.map((x) => [x.name, x.tooBig, x.id, x.k]), [["inline.zip", true, "c|2", 0]]);
});

// Bug hunt 2026-12-13: percent escapes in a data: URI are bytes, not UTF-8 ("%FF" threw -> "could not be read").
test("#87 dataUriBytes: percent escapes are raw bytes; plain text and emoji stay UTF-8", () => {
  assert.deepEqual(Array.from(dataUriBytes("data:text/csv,caf%E9")), [99, 97, 102, 0xe9], "Latin-1 byte kept");
  assert.deepEqual(Array.from(dataUriBytes("data:,%00%ff%41")), [0, 255, 65]);
  assert.deepEqual(Array.from(dataUriBytes("data:,é")), [0xc3, 0xa9], "a literal é is UTF-8");
  assert.equal(new TextDecoder().decode(dataUriBytes("data:,a%20%F0%9F%98%80😀")), "a 😀😀");
  assert.equal(new TextDecoder().decode(dataUriBytes("data:,100%")), "100%", "a lone % stays as text");
});

test("bug hunt 15: an http:// link (even on botframework.com) is logged as 'plain http link', never fetched", async () => {
  A = acts([{ contentType: "application/pdf", name: "plain.pdf", contentUrl: "http://directline.botframework.com/attachments/Conv-87-in/p/0?t=SECRET-DL-TOKEN" }]);
  mockFetch();
  const j = await (await worker.fetch(req({ conversationId: "Conv-87-in" }), env)).json();
  assert.equal(j.agentFiles.saved, 0);
  const t = text(puts.find((p) => p.path === FOLDER + "/0002-014009-agent.md"));
  assert.match(t, /plain\.pdf.*not saved: plain http link \(only https links are downloaded\)/);
  assert.ok(!/plain\.pdf.*not on the allowed list/.test(t));
  assert.ok(!downloads.some((u) => u.startsWith("http://")), "never fetched");
  assert.ok(!puts.some((p) => JSON.stringify(p.body).includes("SECRET")));
});

test("W22 (agent review 2026-12-13): a PERMANENT GitHub error on one agent file marks it not saved; logging goes on", async () => {
  A = acts([{ contentType: "application/pdf", name: "r.pdf", contentUrl: dlUrl("f1") }]);
  mockFetch({ putStatus: (p) => (p.startsWith("webchat-received/") ? 404 : 201) });
  const r = await worker.fetch(req({ conversationId: "Conv-87-in" }), env);
  assert.equal(r.status, 200, "not 502: retrying would never succeed");
  const j = await r.json();
  assert.equal(j.logged, true);
  assert.equal(j.agentFiles.saved, 0);
  assert.equal(j.agentFiles.notSaved.length, 1);
  assert.match(text(puts.find((p) => p.path === FOLDER + "/0002-014009-agent.md")), /not saved: GitHub refused the file \(github_write_404\)/);
});
