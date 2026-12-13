// TODO-6 #203 (2026-12-13): People tab search + sort (web/people.js api.listPeople).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import "../../web/people.js";

const P = globalThis.AgentPeople;
const people = [
  { name: "ravi", slug: "ravi", role: "user", agents: ["spark"], expires: "2026-12-20" },
  { name: "Asha", slug: "asha", role: "readOnly", agents: ["spark", "coach", "github"] },
  { name: "Kiran", slug: "kiran", role: "user", agents: [], expires: "2026-12-15" },
];
const names = { spark: "Spark Agent", coach: "Code Coach", github: "GitHub Agent" };
const nm = (id) => names[id] || id;
const order = (l) => l.map((p) => p.slug).join(",");

test("#203 listPeople: search by name, slug, role or agent name; every word must match", () => {
  assert.equal(order(P.listPeople(people, "", "name", nm)), "asha,kiran,ravi", "A-Z, case-insensitive");
  assert.equal(order(P.listPeople(people, "coach", "name", nm)), "asha", "agent display name");
  assert.equal(order(P.listPeople(people, "readonly", "name", nm)), "asha", "role");
  assert.equal(order(P.listPeople(people, "spark ravi", "name", nm)), "ravi", "all words");
  assert.equal(order(P.listPeople(people, "nobody", "name", nm)), "");
  assert.equal(people.map((p) => p.slug).join(","), "ravi,asha,kiran", "input list not reordered");
});

test("#203 listPeople: sort by code end day (none last) and by most agents", () => {
  assert.equal(order(P.listPeople(people, "", "ends", nm)), "kiran,ravi,asha");
  assert.equal(order(P.listPeople(people, "", "agents", nm)), "asha,ravi,kiran");
  assert.equal(order(P.listPeople(null, "", "name")), "");
});

test("#203 admin.html has the People search + sort", () => {
  const html = fs.readFileSync(new URL("../../web/admin.html", import.meta.url), "utf8");
  for (const id of ["pfind", "psort", "pcount"]) assert.ok(html.includes('id="' + id + '"'), id);
  for (const v of ["name", "ends", "agents"]) assert.ok(html.includes('<option value="' + v + '"'), v);
});
