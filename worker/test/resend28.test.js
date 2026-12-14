// #28 Resend / Regenerate (web/copyprompt.js) + #33 step 3 recent chats from other devices (web/sessions.js,
// /history {mine: true}). Owner OK 2026-11-29 12:12 IST. Imported from pin.test.js (worker.yml CI list unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";

function load(file, extra = {}) {
  const window = { AGENT_WEBCHAT_CONFIG: {}, ...extra };
  const src = fs.readFileSync(new URL("../../web/" + file, import.meta.url), "utf8");
  vm.runInContext(src, vm.createContext({ window, Object, JSON, Number, String, Array, Promise, Math, Date, setTimeout, clearTimeout }), { filename: file });
  return window;
}

test("#28 lastPair: newest agent reply and the prompt before it", () => {
  const C = load("copyprompt.js").AgentCopyPrompt;
  const r = C.lastPair([{ user: true, text: "a" }, { user: false }, { user: true, text: "b" }, { user: false }, { user: false }]);
  assert.equal(JSON.stringify(r), JSON.stringify({ bot: 4, user: 2 }));
  assert.equal(C.lastPair([{ user: true, text: "a" }]), null, "no reply yet");
  assert.equal(C.lastPair([{ user: false }, { user: true, text: "a" }]), null, "reply before any prompt");
  assert.equal(JSON.stringify(C.lastPair([{ user: true, text: "a" }, { user: true, text: "" }, { user: false }])), JSON.stringify({ bot: 2, user: 0 }), "attachment-only prompt skipped");
  assert.equal(C.lastPair([]), null);
});

test("#28 resend: one SEND_MESSAGE into the open chat's store; nothing without a chat / text / switch", () => {
  const acts = [];
  const w = load("copyprompt.js", { __agentWebchat: { cur: () => ({ store: { dispatch: (a) => acts.push(a) } }) } });
  const C = w.AgentCopyPrompt;
  assert.equal(C.canSend(), true);
  assert.equal(C.resend("  hello  "), true);
  assert.equal(JSON.stringify(acts), JSON.stringify([{ type: "WEB_CHAT/SEND_MESSAGE", payload: { text: "hello", method: "keyboard", channelData: { awResend: true } } }]));
  assert.equal(C.resend("   "), false);
  assert.equal(acts.length, 1);
  assert.equal(load("copyprompt.js").AgentCopyPrompt.resend("x"), false, "group page: no __agentWebchat");
  const off = load("copyprompt.js", { AGENT_WEBCHAT_CONFIG: { resendPrompt: false }, __agentWebchat: { cur: () => null } });
  assert.equal(off.AgentCopyPrompt.canSend(), false, "resendPrompt: false");
  const src = fs.readFileSync(new URL("../../web/copyprompt.js", import.meta.url), "utf8");
  assert.ok(src.includes("api.placeRegen(scope);") && src.includes("\\u21bb Regenerate"));
  assert.equal(C.placeRegen(), false, "no document (vm): nothing, no throw");
});

test("#33 step 3 pure helpers: pickOther / convOfPath / idsOf / agentIdOf", () => {
  const S = load("sessions.js").AgentSessions;
  assert.equal(S.convOfPath("logs/4/2026-11-29/1205-deepesh--C1-in"), "C1-in");
  assert.equal(S.convOfPath("x"), "");
  const items = [
    { path: "logs/4/2026-11-29/1205-deepesh--C1" },
    { path: "logs/1/2026-11-29/1100-deepesh--C2" },
    { path: "logs/1/2026-11-20/0930-deepesh--C9", repo: "o/old" },
    { path: "logs/4/2026-11-28/0900-deepesh--C1" },
    { path: "logs/4/2026-11-28/0800-deepesh--C3" },
    { path: "logs/4/2026-11-28/0700-deepesh--C4" },
  ];
  assert.equal(S.pickOther(items, ["C2"], 8).map((i) => i.path).join(), "logs/4/2026-11-29/1205-deepesh--C1,logs/4/2026-11-28/0800-deepesh--C3,logs/4/2026-11-28/0700-deepesh--C4");
  assert.equal(S.pickOther(items, [], 2).length, 2, "max");
  assert.equal(S.pickOther(null, [], 8).length, 0);
  const md = "| Field | Value |\n|---|---|\n| Conversation ID | `C1-in` |\n| User ID | `dl_abc` |\n";
  assert.equal(JSON.stringify(S.idsOf(md)), JSON.stringify({ conversationId: "C1-in", userId: "dl_abc" }));
  assert.equal(JSON.stringify(S.idsOf("nothing")), JSON.stringify({ conversationId: null, userId: null }));
  assert.equal(S.agentIdOf({ github: 1, fyp: 4 }, 4), "fyp");
  assert.equal(S.agentIdOf({ github: 1, fyp: 4 }, "4"), "fyp");
  assert.equal(S.agentIdOf({ github: 1 }, 9), "");
  assert.equal(S.agentIdOf({ github: 1 }, undefined), "", "old flat logs: no number -> agents.js default");
  const cfg = fs.readFileSync(new URL("../../web/config.js", import.meta.url), "utf8");
  assert.ok(cfg.includes("otherDevices: true") && cfg.includes("resendPrompt: true"));
  const ss = fs.readFileSync(new URL("../../web/sessions.js", import.meta.url), "utf8");
  assert.ok(ss.includes('post("/history", code, { mine: true })') && ss.includes('"agentOtherDevices"'));
});

// ---- Worker: /history {mine: true} limits an admin to their own chats ----
const ORIGIN = "https://silicon-valley-mafia.github.io";
const PATHS = [
  "logs/2/2026-11-29/1000-ravi--C2/0001-100000-user.md",
  "logs/1/2026-11-29/0900-deepesh--C1/0001-090000-user.md",
  "logs/4/2026-11-29/0800-deepesh--C3/0001-080000-user.md",
];
function entries(paths, prefix, depth) {
  const names = new Map();
  for (const p of paths) {
    if (!p.startsWith(prefix + "/")) continue;
    const rest = p.slice(prefix.length + 1).split("/");
    if (!names.has(rest[0])) names.set(rest[0], rest.length > 1 ? "tree" : "blob");
  }
  return [...names].map(([name, type]) => {
    const e = { name, type };
    e.object = type === "tree" && depth > 1 ? { entries: entries(paths, prefix + "/" + name, depth - 1) } : {};
    return e;
  });
}
function mock() {
  _resetRateLimiter();
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url !== "https://api.github.com/graphql") return new Response("{}", { status: 404 });
    const b = JSON.parse(init.body);
    if (b.variables.e) return Response.json({ data: { repository: { object: { entries: entries(PATHS, b.variables.e.split(":")[1], 2) } } } });
    const repo = {};
    for (const m of b.query.matchAll(/(f\d+):object\(expression:"([^"]+)"\)/g)) repo[m[1]] = { entries: entries(PATHS, m[2].split(":")[1], 2) };
    return Response.json({ data: { repository: repo } });
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }),
  LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t", HISTORY_PAGED: "on", HISTORY_DAYS: "7",
  RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100",
};
const history = (body, code = "owner-code") =>
  worker.fetch(new Request("https://w.example/history", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "7.7.7.8", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});

test("#33 step 3 /history {mine: true}: admin gets only their own chats; without it everyone (unchanged)", async () => {
  mock();
  const all = await (await history(null)).json();
  assert.equal(all.items.map((i) => i.person).sort().join(), "deepesh,deepesh,ravi");
  const mine = await (await history({ mine: true })).json();
  assert.equal(mine.paged, true);
  assert.equal(mine.items.map((i) => i.person).join(), "deepesh,deepesh");
  const ravi = await (await history({ mine: true }, "ravi-code")).json();
  assert.equal(ravi.items.map((i) => i.path).join(), "logs/2/2026-11-29/1000-ravi--C2");
  const notBool = await (await history({ mine: "yes" })).json();
  assert.equal(notBool.items.length, 3, "only mine === true counts");
});
