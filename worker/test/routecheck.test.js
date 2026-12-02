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
