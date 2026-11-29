// TODO #29: paged History (src/historypage.js) instead of one recursive tree read of the whole logs repo.
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { dayFolders, sessionsIn, foldersQuery, historyPaged } from "../src/historypage.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const REPOS = {
  "o/logs": [
    "logs/AGENTS.md",
    "logs/2/AGENT.md",
    "logs/2/2026-11-29/1000-ravi--C2/0000-session.md",
    "logs/2/2026-11-29/1000-ravi--C2/0001-100000-user.md",
    "logs/1/2026-11-20/0900-deepesh--C1/0000-session.md",
    "logs/1/2026-11-20/0900-deepesh--C1/0001-090000-user.md",
    "logs/1/2026-11-20/0900-deepesh--C1/0002-090010-agent.md",
    "logs/1/2026-11-20/0900-deepesh--C1/1_2026-11-20_0900-deepesh--C1.md",
    "logs/1/2026-11-20/0900-deepesh--C1/thinking/090005-ab12.md",
    "logs/2026-11-10/0800-deepesh--C0/0000-session.md",
    "logs/2026-11-10/0800-deepesh--C0/0001-080000-user.md",
    "logs/2026-11-10/0800-deepesh--C0/2026-11-10_0800-deepesh--C0.md",
    "logs/2026-11-05/0700-ravi--C5/0001-070000-user.md",
    "feedback/deepesh/2026-11-29/074507-idea-7df3.md",
  ],
  "o/old": [
    "logs/1/2026-11-20/0900-deepesh--C1/0001-090000-user.md",
    "logs/1/2026-11-20/0900-deepesh--C1/0003-090020-user.md",
    "logs/1/2026-11-20/0930-deepesh--C9/0001-093000-user.md",
  ],
};
/** Two levels of GraphQL tree entries under `prefix` (a folder path without trailing slash). */
function entries(paths, prefix, depth) {
  const names = new Map();
  for (const p of paths) {
    if (!p.startsWith(prefix + "/")) continue;
    const rest = p.slice(prefix.length + 1).split("/");
    if (!names.has(rest[0])) names.set(rest[0], rest.length > 1 ? "tree" : "blob");
  }
  return [...names].map(([name, type]) => {
    const e = { name, type };
    if (type === "tree" && depth > 1) e.object = { entries: entries(paths, prefix + "/" + name, depth - 1) };
    else e.object = {};
    return e;
  });
}
let calls;
function mock() {
  _resetRateLimiter();
  calls = 0;
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url === "https://api.github.com/graphql") {
      calls++;
      const b = JSON.parse(init.body);
      const paths = REPOS[b.variables.o + "/" + b.variables.n] || [];
      if (b.variables.e) return Response.json({ data: { repository: { object: { entries: entries(paths, b.variables.e.split(":")[1], 2) } } } });
      const repo = {};
      for (const m of b.query.matchAll(/(f\d+):object\(expression:"([^"]+)"\)/g)) repo[m[1]] = { entries: entries(paths, m[2].split(":")[1], 2) };
      return Response.json({ data: { repository: repo } });
    }
    if (url.includes("/git/trees/")) throw new Error("the recursive tree must not be read when HISTORY_PAGED is on");
    if (url.startsWith("https://api.github.com/")) return new Response("{}", { status: 404 });
    throw new Error("unexpected fetch " + url);
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }),
  LOG_REPO: "o/logs",
  LOG_REPO_TOKEN: "t",
  LOG_REPOS_OLD: "o/old",
  HISTORY_PAGED: "on",
  HISTORY_DAYS: "1",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
const history = (body, code = "owner-code", e = env) =>
  worker.fetch(new Request("https://w.example/history", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "7.7.7.7", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }), e, {});

test("#29 pure helpers", () => {
  const m = dayFolders(entries(REPOS["o/logs"], "logs", 2));
  assert.deepEqual([...m.keys()].sort(), ["2026-11-05", "2026-11-10", "2026-11-20", "2026-11-29"]);
  assert.deepEqual(m.get("2026-11-20"), ["logs/1/2026-11-20"]);
  assert.deepEqual(m.get("2026-11-10"), ["logs/2026-11-10"], "old flat layout");
  const s = sessionsIn("logs/1/2026-11-20", entries(REPOS["o/logs"], "logs/1/2026-11-20", 2));
  assert.equal(s.length, 1);
  assert.ok(s[0].files.includes("0002-090010-agent.md") && !s[0].files.includes("thinking"));
  assert.ok(foldersQuery("main", ["logs/1/2026-11-20"]).includes('f0:object(expression:"main:logs/1/2026-11-20")'));
  assert.equal(historyPaged({}), false, "off unless wrangler.toml says on (old recursive read stays the default in code)");
  const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.ok(/^HISTORY_PAGED = "on"/m.test(toml));
});

test("#29 page 1 (newest days), page 2 via before; counts, old repo merge, no recursive read", async () => {
  mock();
  const j = await (await history(null)).json();
  assert.equal(j.paged, true);
  assert.deepEqual(j.items.map((i) => i.path), [
    "logs/2/2026-11-29/1000-ravi--C2",
    "logs/1/2026-11-20/0930-deepesh--C9",
    "logs/1/2026-11-20/0900-deepesh--C1",
    "logs/2026-11-10/0800-deepesh--C0",
  ]);
  const by = Object.fromEntries(j.items.map((i) => [i.path, i]));
  assert.equal(by["logs/1/2026-11-20/0900-deepesh--C1"].messages, 3, "2 here + 1 more in the old repo; Save file / thinking not counted");
  assert.equal(by["logs/1/2026-11-20/0900-deepesh--C1"].repo, undefined);
  assert.equal(by["logs/1/2026-11-20/0930-deepesh--C9"].repo, "o/old", "only in the older repo");
  assert.equal(by["logs/2026-11-10/0800-deepesh--C0"].messages, 1, "old flat Save file is not a message");
  assert.equal(by["logs/2/2026-11-29/1000-ravi--C2"].agent, 2);
  assert.equal(j.next, "2026-11-10", "3 batches of 1 day; 2026-11-05 is left");
  const j2 = await (await history({ before: j.next })).json();
  assert.deepEqual(j2.items.map((i) => i.path), ["logs/2026-11-05/0700-ravi--C5"]);
  assert.equal(j2.next, null);
});

test("#29 non-admins see only their own chats; bad before ignored", async () => {
  mock();
  const j = await (await history({ before: "not-a-day" }, "ravi-code")).json();
  assert.deepEqual(j.items.map((i) => i.person), ["ravi"]);
  const all = [...j.items];
  let next = j.next;
  while (next) {
    const p = await (await history({ before: next }, "ravi-code")).json();
    all.push(...p.items);
    next = p.next;
  }
  assert.deepEqual(all.map((i) => i.path), ["logs/2/2026-11-29/1000-ravi--C2", "logs/2026-11-05/0700-ravi--C5"]);
});

test("#29 page: Load older button and the before body", () => {
  const app = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  assert.ok(app.includes('api("/history", code, before ? { before: before } : undefined)'));
  assert.ok(app.includes('"aw-older"') && app.includes("Load older (before "));
});
