// TODO-6 #89 follow-up: "[route: X]" turns whose replies never say "answered-by … | routed: yes".
// Rules reviewed with the VLSI Coach 2026-12-03 (separator drift, last-line rule, own id, unknown target, footer hint).
import { test } from "node:test";
import assert from "node:assert/strict";
import { routeOf, routeNotes, routeLine, unconfirmedTurns } from "../src/routecheck.js";
import { messageFile } from "../src/index.js";
import "../../web/received.js";

const isUser = (a) => !!(a.from && a.from.role === "user");
const U = (text) => ({ type: "message", from: { role: "user", id: "dl_1" }, text, timestamp: "2026-12-03T00:00:00Z" });
const A = (text, extra = {}) => ({ type: "message", from: { role: "bot", id: "b", name: "SPARK" }, text, timestamp: "2026-12-03T00:00:05Z", ...extra });
const BODY = "I am Studio-VLSI Internship Coach.\n\nSkipped: SharePoint, Work IQ (needs a signed-in user)";
const OK = BODY + "\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes";
const note1 = (reply, route = "coach", self) => routeNotes([U("[route: " + route + "]\nq"), A(reply)], isUser, self).notes[1];

test("routeOf reads only a leading tag", () => {
  assert.equal(routeOf("[route: coach]\nwhat is your name"), "coach");
  assert.equal(routeOf("  [route:Coach]"), "coach");
  assert.equal(routeOf("hello [route: coach]"), "");
  assert.equal(routeOf("[route: bad id!]"), "");
  assert.equal(routeOf(undefined), "");
});

test("the 2026-12-01 failure: agent answered itself → flagged, turn reported once the user writes again", () => {
  const msgs = [U("[route: coach]\nwhat is your name"), A("I am SPARK."), U("hm")];
  const r = routeNotes(msgs, isUser, "spark");
  assert.equal(r.notes[0], undefined);
  assert.equal(r.notes[1].ok, false);
  assert.equal(r.notes[1].turnOk, false);
  assert.match(routeLine(r.notes[1]), /⚠ Route check: this reply to a `\[route: coach\]` message has no `answered-by/);
  assert.deepEqual(unconfirmedTurns(r.turns, 0, 3), [{ message: 1, route: "coach", replies: 1 }]);
  assert.deepEqual(unconfirmedTurns(routeNotes(msgs.slice(0, 2), isUser).turns, 0, 2), [], "turn still open");
  assert.deepEqual(unconfirmedTurns(r.turns, 3, 3), [], "closing message written earlier: not again");
});

test("confirmed relay: no line; a progress note before it is marked interim, not ⚠", () => {
  const msgs = [U("[route: coach]\nq"), A("Passing this to the Coach…"), A(OK), U("next")];
  const r = routeNotes(msgs, isUser);
  assert.equal(r.notes[2].ok, true);
  assert.equal(routeLine(r.notes[2]), "");
  assert.match(routeLine(r.notes[1]), /↪ Route check: interim reply/);
  assert.deepEqual(unconfirmedTurns(r.turns, 0, 4), []);
});

test("separator drift: | — – ; , or a line break, markdown around it", () => {
  for (const sep of [" | ", " — ", " – ", "; ", ", ", "\n"]) {
    assert.equal(note1(BODY + "\n\nanswered-by: Studio-VLSI Internship Coach" + sep + "routed: yes").ok, true, JSON.stringify(sep));
  }
  assert.equal(note1(BODY + "\n\n*answered-by: **Studio-VLSI Internship Coach** | routed: yes*").ok, true);
  assert.equal(note1(BODY + "\n\n`answered-by: Studio-VLSI Internship Coach | routed: yes`").ok, true);
  assert.equal(note1(BODY + "\n\nAnswered by: Studio-VLSI Internship Coach | routed: yes").ok, true, "space instead of hyphen");
  assert.equal(note1(BODY + "\n\nanswered-by: Studio-VLSI Internship Coach\nrouted: yes\n\nFor page-cited answers open the Coach directly.\n\n(citation missing)").ok, true, "two-line trailer + two note lines after it");
});

test("last-line rule: quoted strings in the body neither confirm nor fail", () => {
  const quoting = "Your check looks for `answered-by: <agent> | routed: yes` and \"routing failed\".\n\nThat is all.\n\nMore text.\n\nSkipped: SharePoint";
  const n = note1(quoting);
  assert.equal(n.ok, false);
  assert.equal(n.failed, false);
  assert.match(routeLine(n), /⚠ Route check/);
  assert.equal(note1(quoting + "\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes").ok, true);
  // a quoted trailer on its own line far above the end doesn't count either
  assert.equal(note1("answered-by: X | routed: yes\n\na\n\nb\n\nc\n\nd\n\nSkipped: x").ok, false);
  assert.equal(note1("Earlier I said routing failed: no.\n\nStill my own answer.").failed, false);
});

test("honest failures: 'routing failed: …' + `routed: failed`, or 'Unknown route target'", () => {
  const msgs = [U("[route: coach]\nq"), A("routing failed: the Coach did not answer\n\n`routed: failed`"), U("n")];
  const r = routeNotes(msgs, isUser);
  assert.equal(r.notes[1].failed, true);
  assert.match(routeLine(r.notes[1]), /↪ Route check: the agent reported that passing this on to `coach` failed/);
  assert.deepEqual(unconfirmedTurns(r.turns, 0, 3), []);
  assert.equal(note1("Unknown route target", "nobody").failed, true);
});

test("own id: [route: spark] sent to SPARK means 'answer yourself' → not checked", () => {
  const r = routeNotes([U("[route: spark]\nq"), A("Sure."), U("n")], isUser, "spark");
  assert.equal(r.notes[1], undefined);
  assert.deepEqual(r.turns, []);
  assert.ok(routeNotes([U("[route: spark]\nq"), A("Sure.")], isUser, "conductor").notes[1], "other agent: checked");
});

test("'routed: no' or a bare answered-by does not count", () => {
  assert.equal(note1("answered-by: SPARK | routed: no").ok, false);
  assert.equal(note1("answered-by: Coach").ok, false);
  assert.equal(note1("answered-by: Coach | routed: yesterday").ok, false);
});

test("Coach footer hint: confirmed coach turn without 'Skipped:' gets ℹ; other routes don't", () => {
  const n = note1("I am the Coach.\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes");
  assert.equal(n.ok, true);
  assert.match(routeLine(n), /ℹ Route check: confirmed, but the Coach's "Skipped:" footer is missing/);
  assert.equal(routeLine(note1(OK)), "");
  assert.equal(routeLine(note1("Done.\n\nanswered-by: VX-06-CONDUCTOR | routed: yes", "conductor")), "");
});

test("adaptive card: its last visible text is the tail", () => {
  const card = A("", { attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { body: [{ type: "TextBlock", text: BODY }, { type: "TextBlock", text: "answered-by: Studio-VLSI Internship Coach | routed: yes" }] } }] });
  assert.equal(routeNotes([U("[route: coach]\nq"), card], isUser).notes[1].ok, true);
  const buttons = { type: "Action.ShowCard", title: "x", card: { body: [{ type: "TextBlock", text: "more detail" }] } };
  const withButtons = A("", { attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { body: [{ type: "TextBlock", text: OK }], actions: [buttons, buttons, buttons, buttons, buttons] } }] });
  assert.equal(routeNotes([U("[route: coach]\nq"), withButtons], isUser).notes[1].ok, true, "button titles don't push the trailer out");
});

test("untagged turns are ignored; a tagged turn with no reply yet is not reported", () => {
  const r = routeNotes([U("hello"), A("hi"), U("[route: coach]\nq"), U("anyone?")], isUser);
  assert.equal(r.notes[1], undefined);
  assert.deepEqual(unconfirmedTurns(r.turns, 0, 4), []);
});

test("messageFile writes the route line only into agent files", () => {
  const msgs = [U("[route: coach]\nq"), A("I am SPARK.")];
  const r = routeNotes(msgs, isUser);
  assert.match(messageFile(msgs[1], 2, 330, null, undefined, r.notes[1]).content, /⚠ Route check/);
  assert.doesNotMatch(messageFile(msgs[0], 1, 330, null, undefined, { route: "coach", ok: false }).content, /Route check/);
  assert.doesNotMatch(messageFile(msgs[1], 2, 330).content, /Route check/);
});

test("page banner: agent name, page-cite note for the Coach, once per turn, combined with files", () => {
  const R = globalThis.AgentReceived;
  const seen = {};
  const rc = { unconfirmed: [{ message: 1, route: "coach", replies: 1 }] };
  const m = R.routeMessage(rc, "c1", seen, []);
  assert.equal(m.warn, true);
  assert.equal(m.text, "⚠ This reply to [route: coach] has no \"answered-by … | routed: yes\" line, so another agent may have answered instead of the VLSI Coach. For a sure answer, open the VLSI Coach directly (needed for page-cited answers).");
  assert.equal(R.routeMessage(rc, "c1", seen, []), null);
  const named = R.routeMessage({ unconfirmed: [{ message: 2, route: "conductor" }] }, "c1", {}, [{ id: "conductor", name: "VX-06-CONDUCTOR" }]);
  assert.match(named.text, /instead of VX-06-CONDUCTOR\. For a sure answer, open VX-06-CONDUCTOR directly\.$/);
  const two = R.routeMessage({ unconfirmed: [{ message: 3, route: "coach" }, { message: 5, route: "coach" }] }, "c1", {}, []);
  assert.match(two.text, /^⚠ 2 replies to \[route: …\] messages/);
  assert.equal(R.routeMessage({ unconfirmed: [{ message: 1, route: "<img>" }] }, "c9", {}, []).text.includes("<"), false);
  assert.equal(R.routeMessage(undefined, "c1", {}), null);
  const both = R.combine([{ text: "📎 a", links: [{ label: "Open a", href: "h" }], warn: false }, m, null]);
  assert.equal(both.warn, true);
  assert.equal(both.links.length, 1);
  assert.match(both.text, /^📎 a ⚠ This reply/);
  assert.equal(R.combine([null]), null);
});

// 2026-12-11: CONDUCTOR put the trailer FIRST, or before 5 lines of its own notes -> false "⚠ Route check".
// Wider windows (first 3 / last 10 lines) reviewed with the Coach, with 4 guards: name must match the route,
// fenced blocks ignored, failure wins, "> " / "- " / "* " copies never count.
test("live 15:42:55: trailer as the FIRST line (CONDUCTOR) confirms", () => {
  const t = "answered-by: Studio-VLSI Internship Coach | routed: yes\n\nHi! I am your VLSI Internship Coach. I can help with:\n\n- a\n- b\n- c\n- d\n\nWhat would you like to work on today?\n\n**Suggested next step:** try modules.\n\nNote: SharePoint knowledge and book page lookups need a signed-in user, so they were skipped.";
  assert.equal(note1(t).ok, true);
});

test("live 15:37:34: trailer followed by CONDUCTOR's own 5-line section confirms", () => {
  const t = "Here is the Coach's reply, unchanged:\n\n" + "body\n".repeat(30) + "\nSkipped: SharePoint knowledge search.\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes\n\n**What I verified myself**\n- The folder exists.\n- /app/created/ is still empty.\n- The upload note names another repo.\n- I passed on a claim without checking it first.";
  assert.equal(note1(t).ok, true);
});

test("guard 1: in the wider windows the named agent must match the route", () => {
  const far = "\n- x\n- y\n- z\n- w\n- v";
  assert.equal(note1("intro\n\nanswered-by: VX-06-CONDUCTOR | routed: yes" + far).ok, false, "conductor trailer for a coach route");
  assert.equal(note1("intro\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes" + far).ok, true);
  assert.equal(note1("answered-by: SPARK | routed: yes\n\nbody\n\nmore\n\nlast\n\nend\n\nreally end").ok, false, "head, wrong name");
});

test("guard 2: fenced code blocks never confirm or fail", () => {
  assert.equal(note1("Example log:\n```\nanswered-by: Studio-VLSI Internship Coach | routed: yes\n```\nThat is how it looks.").ok, false);
  assert.equal(note1("```\nrouting failed: x\n```\nall fine").failed, false);
});

test("guard 3: failure wins over a success line in the windows", () => {
  const n = note1("routing failed: blocked by threat detection\n\n`routed: failed`\n\nanswered-by: Studio-VLSI Internship Coach | routed: yes");
  assert.equal(n.failed, true);
  assert.equal(n.ok, false);
});

test("guard 4: quoted or bulleted copies in the wider windows do not count", () => {
  const far = "\n- x\n- y\n- z\n- w\n- v";
  assert.equal(note1("intro\n\n> answered-by: Studio-VLSI Internship Coach | routed: yes" + far).ok, false);
  assert.equal(note1("intro\n\n- answered-by: Studio-VLSI Internship Coach | routed: yes" + far).ok, false);
  assert.equal(note1("intro\n\n* answered-by: Studio-VLSI Internship Coach | routed: yes" + far).ok, false);
  assert.equal(note1("intro\n\n**answered-by:** Studio-VLSI Internship Coach | routed: yes" + far).ok, true, "bold still fine");
});

test("guard 1b: whole words only - RFAST does not confirm [route: fast]", () => {
  const far = "\n- x\n- y\n- z\n- w\n- v";
  assert.equal(note1("intro\n\nanswered-by: VX-03-RFAST | routed: yes" + far, "fast").ok, false);
  assert.equal(note1("intro\n\nanswered-by: VX-03-FAST | routed: yes" + far, "fast").ok, true);
  assert.equal(note1("intro\n\nanswered-by: VX-11 Page Finder | routed: yes" + far, "vx-11").ok, true, "multi-word id");
  assert.equal(note1("intro\n\nanswered-by: GPT Helper | routed: yes" + far, "gp").ok, false);
});
