process.env.KV_FORCE_MEMORY = "1";
process.env.KV_DATA_FILE = new URL("../.data/test-kv.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
import assert from "node:assert/strict";
import fs from "node:fs";
try { fs.rmSync(process.env.KV_DATA_FILE); } catch {}
const { handle } = await import("../server/handler.js");
const { QUESTIONS, REAL, toNumber } = await import("../server/questions.js");

const T0 = 1_797_000_000_000; // December 11, 2026: before applications close
const PW = { password: "123" };
const fails = async (fn, status, code) => {
  try { await fn(); } catch (e) { assert.equal(e.status, status); if (code) assert.equal(e.code, code); return; }
  assert.fail("expected an error");
};
const post = (route, body, now, meta = {}) => handle("POST", route, body, meta, now);

assert.equal(toNumber("$3.50"), 3.5);
assert.equal(toNumber("7/2"), 3.5);
assert.equal(toNumber("abc"), null);
assert.equal(REAL.length, 13);
const info = await handle("GET", "info", null, {}, T0);
assert.equal(info.questions, 13);
assert.equal(info.seconds, 369);

// start: validation, one attempt per email
await fails(() => post("start", { name: "A", email: "a@nd.edu", role: "vp" }, T0), 400, "name");
await fails(() => post("start", { name: "Ann Lee", email: "nope", role: "vp" }, T0), 400, "email");
await fails(() => post("start", { name: "Ann Lee", email: "ann@nd.edu", role: "boss" }, T0), 400, "role");
await fails(() => post("start", { name: "Ann Lee", email: "ann@gmail.com", role: "vp" }, T0), 400, "school");
await fails(() => post("start", { name: "Too Late", email: "late@nd.edu", role: "vp" }, Date.parse("2026-12-19T05:00:00Z")), 403, "closed");
assert.equal((await handle("GET", "info", null, {}, Date.parse("2026-12-19T04:59:59Z"))).closed, false);
assert.equal((await handle("GET", "info", null, {}, Date.parse("2026-12-19T05:00:00Z"))).closed, true);
await fails(() => post("start", { name: "Ann Lee", email: "ann@fake-nd.edu", role: "vp" }, T0), 400, "school");
for (const e of ["x@hcc-nd.edu", "x@saintmarys.edu"]) assert.equal((await post("start", { name: "Other School", email: e, role: "vp" }, T0 - 1)).gap, 5000);
await fails(() => post("start", { name: "Ann Lee", email: "ann+2@nd.edu", role: "vp" }, T0), 400, "email");
const N1 = "a".repeat(32), N2 = "b".repeat(32);
const s = await post("start", { name: "Ann Lee", email: "Ann@ND.edu ", role: "trading", device: "d1", nonce: N1 }, T0, { ip: "1.1.1.1" });
// the reply got lost and the same browser asks again: it gets the same attempt, with its clock still running
const again = await post("start", { name: "Ann Lee", email: "ann@nd.edu", role: "trading", nonce: N1 }, T0 + 2000);
assert.equal(again.id, s.id);
assert.equal(again.tok, s.tok);
assert.equal(again.gap, 3000);
// another browser, or no secret at all, is still refused
await fails(() => post("start", { name: "Ann Again", email: "ann@nd.edu", role: "vp", nonce: N2 }, T0), 409, "used");
await fails(() => post("start", { name: "Ann Again", email: "ann@nd.edu", role: "vp", nonce: "" }, T0), 409, "used");
assert.equal((await post("admin/list", PW, T0)).applicants.filter((a) => a.email === "ann@nd.edu").length, 1);
{
  // an email claimed with no attempt behind it (a write failed part-way) is freed by the next start
  const kv = await import("../server/kv.js");
  const crypto = await import("node:crypto");
  const k = `lead:email:${crypto.createHash("sha256").update("orphan@nd.edu").digest("hex").slice(0, 32)}`;
  await kv.casSet(k, `${k}:v`, "", "deadbeefdeadbeefdead", "1");
  const o = await post("start", { name: "Or Phan", email: "orphan@nd.edu", role: "vp", nonce: N2 }, T0);
  assert.equal(o.gap, 5000);
  await fails(() => post("start", { name: "Or Phan", email: "orphan@nd.edu", role: "vp" }, T0), 409, "used");
}
assert.equal(s.gap, 5000);
assert.equal(s.no, 1);
assert.ok(!s.question, "the first question is not handed over before the gap ends");
await fails(() => post("start", { name: "Ann Again", email: "ann@nd.edu", role: "vp" }, T0), 409, "used");
await fails(() => post("answer", { id: s.id, tok: "wrong", i: 0, value: "1" }, T0), 401);
const cred = { id: s.id, tok: s.tok };

// asking early gives the rest of the gap; an answer before the question exists changes nothing
assert.equal((await post("next", cred, T0 + 2000)).gap, 3000);
assert.equal((await post("answer", { ...cred, i: 0, value: "5" }, T0 + 2500)).gap, 2500);

const right = (q) => {
  if (q.type === "payoff") return String(Math.abs(q.spot - q.strike));
  if (q.id === "die") return `$${3.5 * q.pay}`;
  if (q.id === "snack") return 0;
  if (q.id === "book") return q.options.indexOf("Above the midprice");
  if (q.id === "solved") {
    assert.equal(q.options.length, 4);
    assert.ok(!q.options.some((o) => o == null || o.includes("Navier") || o.includes("Yang")));
    assert.ok(q.options.includes("P versus NP"));
    return q.options.findIndex((o) => o.includes("Riemann"));
  }
  if (q.id === "markov") return q.options.findIndex((o) => o.includes("random process"));
  if (q.type === "scale") return 5;
  if (q.type === "count") return 7;
  return "Because I like it.";
};

// Ann: everything right, leaves the page on question 2, uses overtime on question 3
let t = T0 + 5000;
let r = await post("next", cred, t);
let seen = 0;
while (!r.done) {
  if (r.gap != null) {
    t += r.gap;
    r = await post("next", cred, t);
    continue;
  }
  const q = r.question;
  assert.equal(q.id, QUESTIONS[q.i].id);
  assert.equal(q.leftMs, q.limitMs);
  assert.ok(!JSON.stringify(q).includes('"key"'));
  seen += 1;
  if (q.type === "review") {
    assert.deepEqual(q.wrong, []);
    assert.equal(q.overMs, 0);
  }
  t += q.id === "book" ? q.limitMs + 3000 : 4000;
  const monitor = q.id === "put" ? { events: [{ t: 500, k: "hide" }, { t: 500, k: "blur" }, { t: 2500, k: "show" }, { t: 2600, k: "paste", n: 4 }, { t: 1, k: "evil" }], mouse: [1, 2, 3, 4, 5], clicks: [9, 9, 9], vals: [[100, "1"], [200, "15"]], keys: 3, vw: 1280, vh: 800 } : null;
  r = await post("answer", { ...cred, i: q.i, value: right(q), monitor }, t);
  // a repeat of the same answer changes nothing
  assert.deepEqual(await post("answer", { ...cred, i: q.i, value: "999" }, t), r);
  if (q.id === "put") await post("explain", { ...cred, text: " My roommate   walked in. ", awayMs: 2000, times: 1, no: 2 }, t);
}
assert.equal(seen, QUESTIONS.length - 1, "seven meetings: no follow-up");
assert.deepEqual(await post("next", cred, t), { done: true });

// Bob: wrong, far too late, then gone for ten minutes
const b = await post("start", { name: "Bob Ray", email: "bob@nd.edu", role: "vp", device: "d1" }, T0);
const bc = { id: b.id, tok: b.tok };
r = await post("next", bc, T0 + 5000);
assert.equal(r.question.id, "snack");
r = await post("answer", { ...bc, i: 0, value: 0 }, T0 + 6000);
r = await post("next", bc, T0 + 11_000);
assert.equal(r.question.id, "call");
r = await post("answer", { ...bc, i: 1, value: "1" }, T0 + 15_000); // wrong
assert.equal(r.gap, 5000);
r = await post("next", { ...bc, resume: true }, T0 + 20_000);
const put = String(Math.abs(r.question.spot - r.question.strike));
r = await post("answer", { ...bc, i: 2, value: put, clock: true }, T0 + 20_000 + 60_000); // right, but long after the overtime
assert.equal(r.gap, 5000);
r = await post("next", bc, T0 + 20 * 60_000); // came back much later: the question he missed is gone
assert.equal(r.gap, 5000);
assert.equal(r.no, 5);

// a page that stalls in the gap still gets its clock started
const c = await post("start", { name: "Cy Doe", email: "cy@nd.edu", role: "tech" }, T0);
r = await post("next", { id: c.id, tok: c.tok }, T0 + 5000 + 50_000);
assert.equal(r.question.i, 0);
assert.equal(r.question.leftMs, 15_000 - 5000);

// host
await fails(() => post("admin/list", { password: "nope" }, t), 401);
const list = await post("admin/list", PW, T0 + 21 * 60_000);
assert.equal(list.applicants.length, 6); // Ann, two other schools, the freed email, Bob, Cy
const ann = list.applicants.find((a) => a.email === "ann@nd.edu");
const bob = list.applicants.find((a) => a.email === "bob@nd.edu");
assert.equal(ann.score, 6);
assert.equal(ann.graded, 6);
assert.equal(ann.role, "Head of Trading");
assert.equal(ann.left, 1);
assert.equal(ann.awayMs, 2000);
assert.equal(ann.pastes, 1);
assert.equal(ann.over, 1);
assert.equal(ann.missed, 0);
assert.equal(ann.sharedDevice, true);
assert.equal(ann.by.meetings, "7");
assert.equal(ann.explains[0].text, "My roommate walked in.");
assert.equal(ann.answered, 13);
assert.equal(bob.score, 0);
assert.equal(bob.missed, 2);
assert.equal(bob.answered, 4);
assert.equal(bob.reloads, 1);
const det = await post("admin/detail", { ...PW, id: ann.id }, t);
assert.equal(det.rows.length, QUESTIONS.length);
assert.equal(det.rows[2].mon.events.length, 4);
assert.deepEqual(det.rows[2].mon.mouse, [1, 2, 3]);
assert.deepEqual(det.rows[2].mon.vals, [[100, "1"], [200, "15"]]);
assert.equal(det.rows[2].mon.vw, 1280);
assert.equal(det.rows[2].view.type, "payoff");
assert.ok(det.rows[1].key.includes("strike"));
assert.equal(det.rows[0].shown, "Crumbl cookies");
assert.equal(QUESTIONS[0].grade({}, QUESTIONS[0].clean("  Trail   mix ")).shown, "Other: Trail mix");
assert.equal(QUESTIONS[0].clean(""), null);
assert.equal(QUESTIONS[0].clean(9), null);
assert.equal(det.rows[3].over, true);
const bd = await post("admin/detail", { ...PW, id: bob.id }, t);
assert.equal(bd.rows[2].late, true);
assert.equal(bd.rows[2].shown, null);
assert.ok(bd.rows[2].typed);
assert.equal(bd.rows[3].how, "gone");

// the review lists what was wrong, without the right answers
const d = await post("start", { name: "Di Poe", email: "di@nd.edu", role: "recruiting" }, T0);
const dc = { id: d.id, tok: d.tok };
let td = T0;
let sawFollow = false;
r = await post("next", dc, td);
for (;;) {
  if (r.gap != null) { td += r.gap; r = await post("next", dc, td); continue; }
  if (r.question.type === "review") break;
  td += 1000;
  const dq = r.question;
  if (dq.id === "fewmeet") {
    assert.equal(dq.follow, true);
    assert.equal(dq.no, 9);
    sawFollow = true;
  }
  r = await post("answer", { ...dc, i: dq.i, value: dq.id === "die" ? right(dq) : dq.id === "meetings" ? 2 : dq.id === "fewmeet" ? "Class conflict." : null }, td);
  if (dq.id === "meetings") assert.equal(r.question.id, "fewmeet", "the follow-up comes straight after, with no gap");
}
assert.equal(r.question.wrong.length, 5);
assert.ok(sawFollow);
const dl = (await post("admin/list", PW, td)).applicants.find((a) => a.email === "di@nd.edu");
assert.equal(dl.by.fewmeet, "Class conflict.");
assert.equal(dl.answered, 12);
assert.ok(!JSON.stringify(r.question).includes("Riemann"));
r = await post("answer", { ...dc, i: r.question.i, value: null }, td + 3000);
assert.equal(r.gap, 5000);

// reset lets the email start again
await post("admin/reset", { ...PW, id: bob.id }, t);
assert.equal((await post("admin/list", PW, t)).applicants.length, 6);
assert.equal((await post("admin/detail", { ...PW, id: ann.id }, t)).rows.find((x) => x.id === "fewmeet").how, "skipped");
await post("start", { name: "Bob Ray", email: "bob@nd.edu", role: "vp" }, t);
// a tester can start again, which replaces their earlier attempt; nobody else can
process.env.LEADERSHIP_TESTERS = "tess@nd.edu";
const t1 = await post("start", { name: "Tess Ter", email: "tess@nd.edu", role: "vp" }, t);
const t2 = await post("start", { name: "Tess Ter", email: "tess@nd.edu", role: "vp" }, t);
assert.notEqual(t1.id, t2.id);
await fails(() => post("next", { id: t1.id, tok: t1.tok }, t), 401);
assert.equal((await post("admin/list", PW, t)).applicants.filter((a) => a.email === "tess@nd.edu").length, 1);
await fails(() => post("start", { name: "Ann Again", email: "ann@nd.edu", role: "vp" }, t), 409, "used");

// page visits: counted per browser, and only the steps we know
for (const [device, stage] of [["devaaa111", "open"], ["devaaa111", "open"], ["devaaa111", "ready"], ["devbbb222", "open"], ["devbbb222", "hack"], ["x", "open"]]) assert.equal((await post("visit", { device, stage }, t)).ok, true);
const fun = (await post("admin/list", PW, t)).funnel;
assert.deepEqual([fun.views, fun.opened, fun.ready, fun.named], [3, 2, 1, 0]);
assert.ok(fun.started >= fun.finished && fun.finished >= 1 && fun.lastOpen === t);

// the activity log: refused starts, visits and what the page reports, behind the password or the key
await fails(() => post("admin/log", { password: "nope" }, t), 401);
await fails(() => post("watch/log", { key: "nope" }, t), 401, "auth");
await fails(() => post("start", { name: "Ann Again", email: "ann@nd.edu", role: "vp", device: "devretake1" }, t), 409, "used");
assert.equal((await post("log", { kind: "leave", device: "devaaa111", id: cred.id, stage: "quiz", no: 2, msg: "" }, t)).ok, true);
assert.equal((await post("log", { kind: "made-up", device: "devaaa111", msg: "x" }, t)).ok, true);
const lg = (await post("admin/log", { ...PW, limit: 2000 }, t)).log;
const kinds = new Set(lg.map((x) => x.k));
for (const k of ["start", "start-again", "start-refused", "open", "ready", "leave", "finished"]) assert.ok(kinds.has(k), `the log has ${k}`);
assert.ok(!kinds.has("made-up"));
assert.ok(lg.every((x) => !("tok" in x)));
const refused = lg.find((x) => x.k === "start-refused" && x.d === "devretake1");
assert.deepEqual([refused.code, refused.email], ["used", "ann@nd.edu"]);
const left = lg.find((x) => x.k === "leave");
assert.deepEqual([left.email, left.stage, left.no], ["ann@nd.edu", "quiz", 2]);
assert.equal((await post("admin/log", { ...PW, limit: 3 }, t)).log.length, 3);

// the confirmation feed: needs its key, lists finished applications once, and forgets them when acknowledged
await fails(() => post("watch", { key: "nope" }, t), 401, "auth");
if (process.env.WATCH_KEY) {
  const key = { key: process.env.WATCH_KEY };
  const w = await post("watch", key, t);
  assert.ok(w.waiting.length >= 1 && w.waiting.every((x) => x.email && x.id && !("tok" in x)));
  const one = w.waiting[0];
  assert.ok(w.roster.length >= w.waiting.length && w.roster.every((x) => x.email && x.name && !("tok" in x) && !("by" in x) && !("ip" in x)));
  assert.ok(one.name.length > 1 && one.role.length > 1, "the feed carries the name and role for the notification email");
  assert.equal((await post("watch/ack", { ...key, id: one.id }, t)).ok, true);
  assert.ok(!(await post("watch", key, t)).waiting.some((x) => x.id === one.id));
  assert.ok((await post("admin/list", PW, t)).applicants.find((a) => a.id === one.id).confirmedAt);
}
console.log("leadership api: all passed");
process.exit(0);
