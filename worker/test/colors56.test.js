// TODO #56c: agent colours from the config repo ("agents": {"<id>": {"color": "#rrggbb"}}).
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker, { agentRegistry, publicAgent } from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { normalizeConfig } from "../src/config.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  AGENTS: JSON.stringify({
    spark: { name: "SPARK", num: 2, secret: "x", color: "#8250DF" },
    fyp: { name: "FYP", num: 4, secret: "y", color: "red" },
  }),
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
const post = (path, agent) =>
  worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": "owner-code", "CF-Connecting-IP": "8.8.4.4", "Content-Type": "application/json", ...(agent ? { "X-Agent": agent } : {}) },
    body: "{}",
  }), env, {});

test("#56c config: only #rrggbb colours pass, lower-cased", () => {
  const c = normalizeConfig({ agents: { spark: { color: "#8250DF" }, fyp: { color: "red" }, coach: { color: "#12345" }, conductor: { color: " #bc4c00 " } } });
  assert.equal(c.agents.spark.color, "#8250df");
  assert.equal(c.agents.fyp.color, undefined);
  assert.equal(c.agents.coach.color, undefined);
  assert.equal(c.agents.conductor.color, "#bc4c00");
});

test("#56c registry + /agents + /token carry the colour; bad / missing colour = none", async () => {
  const reg = agentRegistry(env);
  assert.equal(reg.find((a) => a.id === "spark").color, "#8250df");
  assert.equal(reg.find((a) => a.id === "fyp").color, undefined);
  assert.equal(publicAgent(reg.find((a) => a.id === "spark")).color, "#8250df");
  assert.equal("color" in publicAgent(reg.find((a) => a.id === "fyp")), false);
  _resetRateLimiter();
  globalThis.fetch = async (url) => {
    if (String(url).includes("/v3/directline/tokens/generate")) return Response.json({ token: "t", conversationId: "C1", expires_in: 3600 });
    return new Response("{}", { status: 404 });
  };
  const a = await (await post("/agents")).json();
  assert.equal(a.agents.find((x) => x.id === "spark").color, "#8250df");
  const t = await (await post("/token", "spark")).json();
  assert.deepEqual(t.agent, { id: "spark", name: "SPARK", initials: "", color: "#8250df" });
  const t2 = await (await post("/token", "fyp")).json();
  assert.equal(t2.agent.color, undefined);
});

test("#56c pages: group columns / tabs use the agent's colour, main page accent, off switch", () => {
  const window = { AGENT_WEBCHAT_CONFIG: {} };
  vm.runInContext(fs.readFileSync(new URL("../../web/group.js", import.meta.url), "utf8"), vm.createContext({ window, Math, String, Date, JSON, Array }), { filename: "group.js" });
  const G = window.AgentGroup;
  assert.equal(G.tint("#8250df", false), "color-mix(in srgb, #8250df 14%, #ffffff)");
  assert.equal(G.tint("#8250df", true), "color-mix(in srgb, #8250df 24%, #0f1420)");
  assert.equal(G.tint("red", false), "");
  const g = fs.readFileSync(new URL("../../web/group.js", import.meta.url), "utf8");
  assert.ok(g.includes('col.style.setProperty("--aw-a", a.color)') && g.includes('b.style.borderBottomColor = m.agent.color'));
  const ag = fs.readFileSync(new URL("../../web/agents.js", import.meta.url), "utf8");
  assert.ok(ag.includes('de.style.setProperty("--aw-agent", col)') && ag.includes("cfg.agentColors !== false"));
  const css = fs.readFileSync(new URL("../../web/gfm.css", import.meta.url), "utf8");
  assert.ok(css.includes("html.aw-agentcolor:not([data-skin=\"contrast\"]) #chatwrap"));
});
