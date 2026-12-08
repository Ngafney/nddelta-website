/** Rules tests: `node test/engine.test.js`. No network, no clock. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import * as E from "../shared/engine.js";
import { LIMITS } from "../shared/engine.js";
import { sha256, proofOf, gestureProblem } from "../shared/proof.js";
import { FERMI, DRAWS } from "../shared/fermi.js";

// the rule tests step time in small amounts; the speed floors get their own test at the end
const FLOORS = { acceptMinAgeMs: LIMITS.acceptMinAgeMs, bidGapMs: LIMITS.bidGapMs };
LIMITS.acceptMinAgeMs = 0;
LIMITS.bidGapMs = 0;

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL ${name}`);
    throw e;
  }
}
const throwsCode = (fn, code, status) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof E.GameError, `expected GameError, got ${e}`);
    if (code) assert.equal(e.code, code, e.message);
    if (status) assert.equal(e.status, status, e.message);
    return e;
  }
  assert.fail("expected a throw");
};

const T0 = 1_800_000_000_000;
function room(settings = {}, names = ["Ann", "Bob", "Cy", "Di"]) {
  const s = E.newRoom({ ...E.DEFAULTS, ...settings }, T0, "r1");
  const ids = names.map((n, i) => {
    const pid = `p${i}`;
    E.addPlayer(s, pid, n, T0);
    return pid;
  });
  return { s, ids };
}
const snap = (s) => JSON.stringify(s);
const totalCash = (s) => Object.values(s.players).reduce((a, p) => a + p.cashC, 0);
const totalPos = (s, id) => Object.values(s.players).reduce((a, p) => a + (p.pos[id] ?? 0), 0);

test("sha256 matches node's", () => {
  for (const m of ["", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(1000), "héllo ✓ 你好", "a|b|{\"tr\":true}"]) {
    assert.equal(sha256(m), crypto.createHash("sha256").update(m).digest("hex"), m.slice(0, 20));
  }
  assert.equal(proofOf("n", "offer", "{}"), sha256("n|offer|{}"));
});

test("money parsing", () => {
  assert.equal(E.toCents("12"), 1200);
  assert.equal(E.toCents(".5"), 50);
  assert.equal(E.toCents("5."), 500);
  assert.equal(E.toCents("."), null);
  assert.equal(E.toCents(""), null);
  assert.equal(E.toCents("+50"), null);
  assert.equal(E.toCents("+50", { signed: true }), 5000);
  assert.equal(E.toCents("-.25", { signed: true }), -25);
  assert.equal(E.toQty("+3", { signed: true }), 3);
  assert.equal(E.toCents("12.5"), 1250);
  assert.equal(E.toCents("12.34"), 1234);
  assert.equal(E.toCents("0.07"), 7);
  assert.equal(E.toCents(3), 300);
  assert.equal(E.toCents("$1,250.00"), 125000);
  assert.equal(E.toCents("1.234"), null);
  assert.equal(E.toCents("-5"), null);
  assert.equal(E.toCents("-5", { signed: true }), -500);
  assert.equal(E.toCents("abc"), null);
  assert.equal(E.toCents(NaN), null);
  assert.equal(E.toCents(1e30), null);
  assert.equal(E.toCents("99999999999999"), null);
  assert.equal(E.toCents(null), null);
  assert.equal(E.toCents({}), null);
  assert.equal(E.toQty("7"), 7);
  assert.equal(E.toQty(7.5), null);
  assert.equal(E.toQty(-1), null);
  assert.equal(E.toQty(true), null);
  assert.equal(E.fmtC(123456), "$1,234.56");
  assert.equal(E.fmtC(-500), "-$5");
});

test("joining: kit, unique names, closed door", () => {
  const { s } = room({ startCashC: 500_00 });
  const a = E.addAsset(s, { name: "ACME", startQty: 3 }, T0);
  E.addPlayer(s, "late", "Eve", T0 + 1);
  assert.equal(s.players.late.cashC, 500_00);
  assert.equal(s.players.late.pos[a.id], 3);
  assert.equal(s.players.p0.pos[a.id], 3);
  throwsCode(() => E.addPlayer(s, "x", " ann ", T0), "name", 409);
  throwsCode(() => E.addPlayer(s, "x", "   ", T0));
  s.settings.joinOpen = false;
  throwsCode(() => E.addPlayer(s, "x", "Zed", T0), "closed", 403);
  assert.equal(E.cleanName("  <b>Hi</b>\n there  ", 24), "bHi/b there");
});

test("a request, accepted: cash and units move, P&L is zero-sum", () => {
  const { s, ids } = room();
  const [a, b] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 5 }, T0);
  const o = E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 2, priceC: 30_00 }, T0 + 1000);
  assert.equal(E.playerView(s, b, T0 + 1500).incoming.length, 1);
  const res = E.acceptOffer(s, b, o.id, T0 + 2000);
  assert.equal(res.ok, true);
  assert.equal(s.players[a].cashC, 10_000_00 - 60_00);
  assert.equal(s.players[b].cashC, 10_000_00 + 60_00);
  assert.equal(s.players[a].pos[x.id], 7);
  assert.equal(s.players[b].pos[x.id], 3);
  assert.equal(s.assets[x.id].lastC, 30_00);
  assert.equal(E.pnlC(s, s.players[a]) + E.pnlC(s, s.players[b]), 0);
  assert.equal(E.pnlC(s, s.players[a]), 0); // bought at the mark
  E.settleAsset(s, x.id, 50_00, T0 + 3000);
  assert.equal(E.pnlC(s, s.players[a]), 2 * 20_00);
  assert.equal(E.pnlC(s, s.players[b]), -2 * 20_00);
  assert.equal(E.pnlC(s, s.players[ids[2]]), 0);
  assert.equal(totalPos(s, x.id), 0);
  throwsCode(() => E.acceptOffer(s, b, o.id, T0 + 4000), "gone");
});

test("no margin: can't spend or sell what you don't have, at send and at accept", () => {
  const { s, ids } = room({ startCashC: 100_00 });
  const [a, b, c] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 1 }, T0);
  throwsCode(() => E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 2, priceC: 60_00 }, T0), "funds");
  throwsCode(() => E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 2, priceC: 1_00 }, T0), "funds");
  // sender is good when sending, then spends the cash elsewhere
  const o1 = E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 1, priceC: 80_00 }, T0 + 400);
  const o2 = E.sendOffer(s, a, { to: c, asset: x.id, side: "buy", qty: 1, priceC: 80_00 }, T0 + 800);
  assert.equal(E.acceptOffer(s, b, o1.id, T0 + 1200).ok, true);
  const before = snap({ p: s.players, t: s.trades });
  const res = E.acceptOffer(s, c, o2.id, T0 + 1600);
  assert.equal(res.ok, false);
  assert.equal(s.offers[o2.id].status, "failed");
  assert.equal(snap({ p: { ...s.players, [a]: { ...s.players[a], notes: JSON.parse(before).p[a].notes, noteSeq: JSON.parse(before).p[a].noteSeq } }, t: s.trades }), before);
  // the accepter is short: the offer stays open
  const o3 = E.sendOffer(s, b, { to: c, asset: x.id, side: "buy", qty: 2, priceC: 1_00 }, T0 + 2000);
  throwsCode(() => E.acceptOffer(s, c, o3.id, T0 + 2400), "funds");
  assert.equal(s.offers[o3.id].status, "pending");
});

test("margin on: shorts and negative cash are allowed", () => {
  const { s, ids } = room({ startCashC: 10_00, margin: true });
  const [a, b] = ids;
  const x = E.addAsset(s, { name: "FERMI" }, T0);
  const o = E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 4, priceC: 100_00 }, T0);
  assert.equal(E.acceptOffer(s, b, o.id, T0 + 500).ok, true);
  assert.equal(s.players[a].pos[x.id], -4);
  assert.equal(s.players[b].cashC, 10_00 - 400_00);
  E.settleAsset(s, x.id, 150_00, T0 + 1000);
  assert.equal(s.players[a].cashC, 10_00 + 400_00 - 600_00);
  assert.equal(s.players[b].cashC, 10_00 - 400_00 + 600_00);
  assert.equal(totalCash(s), 4 * 10_00);
});

test("requests expire, can be cancelled and declined", () => {
  const { s, ids } = room({ offerTtlSec: 60 });
  const [a, b] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 5 }, T0);
  const o1 = E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 5_00 }, T0);
  const o2 = E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 6_00 }, T0 + 500);
  const o3 = E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 7_00 }, T0 + 900);
  throwsCode(() => E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 8_00 }, T0 + 1300), "pair");
  E.cancelOffer(s, a, o2.id, T0 + 2000);
  E.declineOffer(s, b, o3.id, T0 + 2000);
  throwsCode(() => E.cancelOffer(s, b, o1.id, T0 + 2000), "gone");
  throwsCode(() => E.acceptOffer(s, a, o1.id, T0 + 2000), "gone");
  assert.equal(E.isDue(s, T0 + 59_000), false);
  assert.equal(E.isDue(s, T0 + 60_000), true);
  throwsCode(() => E.acceptOffer(s, b, o1.id, T0 + 60_000), "gone");
  assert.equal(E.applyDue(s, T0 + 60_000), true);
  assert.equal(s.offers[o1.id].status, "expired");
  E.applyDue(s, T0 + 60_000 + LIMITS.offerKeepMs + 1);
  assert.equal(Object.keys(s.offers).length, 0);
});

test("bad requests are refused and change nothing", () => {
  const { s, ids } = room();
  const [a, b] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 5 }, T0);
  const before = snap(s);
  const base = { to: b, asset: x.id, side: "buy", qty: 1, priceC: 1_00 };
  for (const patch of [{ to: a }, { to: "nobody" }, { asset: "zz" }, { side: "hold" }, { qty: 0 }, { qty: 1.5 }, { qty: -2 }, { qty: 2_000_000 }, { priceC: -1 }, { priceC: 1.5 }, { priceC: LIMITS.priceC + 1 }, { qty: 1_000_000, priceC: LIMITS.priceC }]) {
    throwsCode(() => E.sendOffer(s, a, { ...base, ...patch }, T0));
    assert.equal(snap(s), before, JSON.stringify(patch));
  }
  throwsCode(() => E.sendOffer(s, "ghost", base, T0), "auth", 401);
  s.settings.tradingOpen = false;
  throwsCode(() => E.sendOffer(s, a, base, T0), "paused");
});

test("rate limit: 10 a minute, report button after 5, two reports ban for 2 minutes, then it resets", () => {
  const { s, ids } = room({}, ["Ann", "Bob", "Cy", "Di", "Ed", "Flo"]);
  const [a, b, c, d, e, f] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 50 }, T0);
  const send = (to, t) => E.sendOffer(s, a, { to, asset: x.id, side: "sell", qty: 1, priceC: 1_00 }, t);
  const targets = [b, c, d, e, b, c, d, e, b, c];
  for (let i = 0; i < 5; i++) send(targets[i], T0 + i * 1000);
  assert.equal(E.playerView(s, b, T0 + 5000).incoming.every((o) => !o.canReport), true, "5 in a minute is still fine");
  send(targets[5], T0 + 5000); // the 6th
  assert.equal(E.playerView(s, a, T0 + 5001).me.flagged, true);
  assert.equal(E.playerView(s, b, T0 + 5001).incoming[0].canReport, true);
  assert.equal(E.playerView(s, c, T0 + 5001).incoming[0].canReport, true);
  for (let i = 6; i < 10; i++) send(targets[i], T0 + i * 1000);
  const err = throwsCode(() => send(d, T0 + 10_000), "rate", 429);
  assert.ok(err.extra.wait > 0 && err.extra.wait <= 60);
  assert.equal(E.playerView(s, a, T0 + 10_000).me.sendsLeft, 0);
  // someone who never got a request from Ann can't report her; nor can she report herself
  throwsCode(() => E.reportSpam(s, f, a, T0 + 11_000));
  throwsCode(() => E.reportSpam(s, a, a, T0 + 11_000));
  assert.deepEqual(E.reportSpam(s, b, a, T0 + 11_000), { banned: false, reports: 1 });
  throwsCode(() => E.reportSpam(s, b, a, T0 + 11_500)); // the same person twice doesn't count
  assert.equal(E.playerView(s, b, T0 + 11_600).incoming[0].reported, true);
  assert.equal(s.players[a].bannedUntil, 0);
  assert.deepEqual(E.reportSpam(s, c, a, T0 + 12_000), { banned: true, reports: 2 });
  assert.equal(s.players[a].bannedUntil, T0 + 12_000 + LIMITS.banMs);
  assert.equal(Object.values(s.offers).filter((o) => o.from === a && o.status === "pending").length, 0, "pending requests cancelled");
  throwsCode(() => send(b, T0 + 13_000), "banned", 403);
  assert.ok(E.playerView(s, a, T0 + 13_000).me.bannedUntil > 0);
  // she can still accept what others send her
  const o = E.sendOffer(s, b, { to: a, asset: x.id, side: "buy", qty: 1, priceC: 2_00 }, T0 + 14_000);
  assert.equal(E.acceptOffer(s, a, o.id, T0 + 15_000).ok, true);
  // two minutes later: clean slate
  const later = T0 + 12_000 + LIMITS.banMs;
  assert.equal(E.playerView(s, a, later).me.bannedUntil, 0);
  assert.equal(E.playerView(s, a, later).me.flagged, false);
  assert.equal(E.playerView(s, a, later).me.sendsLeft, 10);
  for (let i = 0; i < 5; i++) send(targets[i], later + i * 1000);
  assert.equal(E.playerView(s, b, later + 5000).incoming.some((o) => o.canReport), false);
});

test("the report button goes away when the burst is over, and old reports don't carry", () => {
  const { s, ids } = room();
  const [a, b, c] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 50 }, T0);
  const send = (to, t) => E.sendOffer(s, a, { to, asset: x.id, side: "sell", qty: 1, priceC: 1_00 }, t);
  [b, c, b, c, b, c].forEach((to, i) => send(to, T0 + i * 500));
  E.reportSpam(s, b, a, T0 + 4000);
  const quiet = T0 + 2500 + LIMITS.spamHoldMs + 1;
  assert.equal(E.playerView(s, a, quiet).me.flagged, false);
  throwsCode(() => E.reportSpam(s, c, a, quiet));
  E.applyDue(s, quiet + 200_000);
  [b, c, b, c, b, c].forEach((to, i) => send(to, quiet + 300_000 + i * 500));
  assert.deepEqual(E.reportSpam(s, c, a, quiet + 304_000), { banned: false, reports: 1 }, "b's old report is gone");
});

test("options settle off the stock; adding assets mid-game grants everyone", () => {
  const { s, ids } = room({ margin: true });
  const [a, b] = ids;
  const x = E.addAsset(s, { name: "SUM" }, T0);
  const o1 = E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 1, priceC: 40_00 }, T0);
  E.acceptOffer(s, b, o1.id, T0 + 500);
  const call = E.addAsset(s, { kind: "option", underlying: x.id, optType: "call", strikeC: 50_00, startQty: 2 }, T0 + 1000);
  const put = E.addAsset(s, { kind: "option", underlying: x.id, optType: "put", strikeC: 50_00, name: "SUM P50" }, T0 + 1000);
  assert.equal(call.name, "SUM 50 CALL");
  assert.equal(s.players[a].pos[call.id], 2);
  throwsCode(() => E.addAsset(s, { kind: "option", underlying: call.id, optType: "call", strikeC: 1_00 }, T0));
  throwsCode(() => E.addAsset(s, { name: "sum" }, T0), null, 409);
  const o2 = E.sendOffer(s, b, { to: a, asset: put.id, side: "sell", qty: 3, priceC: 2_00 }, T0 + 2000);
  E.acceptOffer(s, a, o2.id, T0 + 2500);
  const pend = E.sendOffer(s, b, { to: a, asset: call.id, side: "sell", qty: 1, priceC: 2_00 }, T0 + 3000);
  const cashBefore = totalCash(s);
  const settled = E.settleAsset(s, x.id, 65_00, T0 + 4000);
  assert.deepEqual(settled.map((z) => z.settleC), [65_00, 15_00, 0]);
  assert.equal(s.offers[pend.id].status, "expired");
  assert.equal(s.assets[put.id].status, "settled");
  // everyone was granted 2 calls worth 15 each: 4 players x 2 x 15 of new money, nothing else created
  assert.equal(totalCash(s) - cashBefore, 4 * 2 * 15_00);
  for (const p of Object.values(s.players)) assert.deepEqual(p.pos, {});
  assert.equal(Object.values(s.players).reduce((t, p) => t + E.pnlC(s, p), 0), 0);
  assert.equal(E.pnlC(s, s.players[a]), 25_00 - 6_00); // long 1 SUM from 40 to 65, paid 6 for worthless puts
  throwsCode(() => E.settleAsset(s, x.id, 1_00, T0 + 5000));
  throwsCode(() => E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 1, priceC: 1_00 }, T0 + 5000));
});

test("host adjustments never count as P&L; removing and editing assets", () => {
  const { s, ids } = room();
  const [a] = ids;
  const x = E.addAsset(s, { name: "ACME", refC: 10_00 }, T0);
  E.adjust(s, { pid: a, cashC: 500_00, asset: x.id, qty: 4 }, T0);
  assert.equal(s.players[a].cashC, 10_500_00);
  assert.equal(E.pnlC(s, s.players[a]), 0);
  assert.equal(E.wealthC(s, s.players[a]), 10_500_00 + 40_00);
  E.adjust(s, { pid: "all", cashC: -100_00 }, T0);
  assert.equal(s.players[ids[1]].cashC, 9_900_00);
  throwsCode(() => E.adjust(s, { pid: "nobody", cashC: 1 }, T0));
  throwsCode(() => E.adjust(s, { pid: a }, T0));
  E.editAsset(s, x.id, { name: "ACME2", note: "hello", refC: null }, T0);
  assert.equal(s.assets[x.id].name, "ACME2");
  E.removeAsset(s, x.id, T0);
  assert.equal(s.assetOrder.length, 0);
  assert.deepEqual(s.players[a].pos, {});
  assert.deepEqual(s.players[a].granted.pos, {});
});

test("the hidden answer never reaches a player", () => {
  const { s, ids } = room();
  const f = FERMI[0];
  E.addAsset(s, { name: f.name, note: f.q, secretC: f.a * 100, secretNote: f.q, source: "fermi" }, T0);
  const view = JSON.stringify(E.playerView(s, ids[0], T0));
  assert.equal(view.includes("secret"), false);
  assert.equal(view.includes(String(f.a * 100)), false);
  assert.equal(E.adminView(s, T0).assets[0].secretC, f.a * 100);
  assert.ok(FERMI.length >= 20);
  assert.equal(new Set(FERMI.map((x) => x.name)).size, FERMI.length);
  for (const q of FERMI) assert.ok(Number.isInteger(q.a) && q.a > 0 && q.name.length <= LIMITS.assetNameLen);
  let i = 0;
  const seq = () => ((i++ * 0.37) % 1);
  for (const d of Object.values(DRAWS)) assert.ok(Number.isInteger(d.roll(seq)) && d.roll(seq) >= 0);
  assert.equal(DRAWS.d6x2.roll(() => 0.999), 12);
  assert.equal(DRAWS.u100.roll(() => 0), 1);
});

test("trade or tighten: the full auction", () => {
  const { s, ids } = room({ startCashC: 100_00 }, ["Ann", "Bob", "Cy", "Di", "Ed"]);
  const [a, b, c, d, e] = ids;
  const x = E.addAsset(s, { name: "FERMI" }, T0);
  const pend = E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 1, priceC: 1_00 }, T0);
  E.totStart(s, { asset: x.id, bidSec: 60, lot: 10, quoteSec: 30, tradeSec: 20 }, T0 + 1000);
  assert.equal(s.offers[pend.id].status, "expired");
  throwsCode(() => E.sendOffer(s, a, { to: b, asset: x.id, side: "buy", qty: 1, priceC: 1_00 }, T0 + 1500), "tot");
  throwsCode(() => E.totStart(s, { asset: x.id }, T0 + 1500));
  E.totBid(s, a, 50_00, T0 + 2000);
  throwsCode(() => E.totBid(s, b, 50_00, T0 + 2100), "outbid");
  throwsCode(() => E.totBid(s, b, 60_00, T0 + 2100), "outbid");
  throwsCode(() => E.totBid(s, b, 0, T0 + 2100));
  E.totBid(s, b, 20_00, T0 + 3000);
  E.totBid(s, a, 10_00, T0 + 4000);
  E.totBid(s, c, 4_00, T0 + 5000);
  const v = E.playerView(s, d, T0 + 5500).tot;
  assert.equal(v.phase, "bidding");
  assert.equal(v.bestC, 4_00);
  assert.deepEqual(v.bids.map((z) => [z.name, z.widthC]), [["Cy", 4_00], ["Ann", 10_00], ["Bob", 20_00], ["Ann", 50_00]]);
  throwsCode(() => E.totQuote(s, c, 1_00, 2_00, T0 + 6000), "phase");
  // the timer runs out
  throwsCode(() => E.totBid(s, d, 1_00, T0 + 61_000), "phase");
  assert.equal(E.isDue(s, T0 + 61_000), true);
  E.applyDue(s, T0 + 61_000);
  assert.equal(s.tot.phase, "quoting");
  assert.equal(s.tot.winner, c);
  assert.equal(s.tot.widthC, 4_00);
  throwsCode(() => E.totQuote(s, a, 100_00, 104_00, T0 + 62_000), null, 403);
  throwsCode(() => E.totQuote(s, c, 100_00, 104_01, T0 + 62_000)); // wider than the bid
  throwsCode(() => E.totQuote(s, c, 100_00, 100_00, T0 + 62_000));
  for (const p of Object.values(s.players)) p.seenAt = T0 + 60_000;
  s.players[e].seenAt = T0 - 600_000; // Ed walked off before the quote
  E.totQuote(s, c, 100_00, 103_00, T0 + 62_000); // tighter than promised is fine
  assert.equal(s.tot.phase, "trading");
  assert.deepEqual(s.tot.eligible.sort(), [a, b, d].sort());
  throwsCode(() => E.totChoose(s, c, "buy", T0 + 63_000));
  throwsCode(() => E.totChoose(s, e, "buy", T0 + 63_000), null, 403);
  E.totChoose(s, a, "buy", T0 + 63_000); // 10 at 103 with only $100: margin lets it through
  assert.equal(s.players[a].cashC, 100_00 - 1030_00);
  assert.equal(s.players[a].pos[x.id], 10);
  throwsCode(() => E.totChoose(s, a, "sell", T0 + 63_500));
  E.totChoose(s, b, "sell", T0 + 64_000);
  assert.equal(s.players[b].pos[x.id], -10);
  assert.equal(E.playerView(s, b, T0 + 64_500).tot.myChoice, "sell");
  // Di never picks: the clock flips a coin for her
  E.applyDue(s, T0 + 62_000 + 20_000, () => 0.1);
  assert.equal(s.tot.phase, "done");
  assert.equal(s.tot.choices[d].side, "buy");
  assert.equal(s.tot.choices[d].forced, true);
  assert.equal(s.players[c].pos[x.id], -10); // sold 20, bought 10
  assert.equal(s.players[c].cashC, 100_00 + 2 * 1030_00 - 1000_00);
  assert.equal(totalPos(s, x.id), 0);
  assert.equal(totalCash(s), 5 * 100_00);
  assert.equal(s.trades.filter((t) => t.via === "tot").length, 3);
  E.totEnd(s, T0 + 90_000);
  assert.equal(s.tot, null);
  E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 1_00 }, T0 + 91_000); // regular trading is back (Ann is long 10)
  E.settleAsset(s, x.id, 101_00, T0 + 95_000);
  assert.equal(E.pnlC(s, s.players[c]), 10 * 2_00 + 10 * 2_00 + 10 * 1_00); // sold 20 at 103 and bought 10 at 100, against 101
});

test("trade or tighten: no bids, a winner who won't quote, the host's buttons", () => {
  const { s, ids } = room({}, ["Ann", "Bob", "Cy"]);
  const [a, b, c] = ids;
  const x = E.addAsset(s, { name: "FERMI" }, T0);
  E.totStart(s, { asset: x.id, bidSec: 0, lot: 1, quoteSec: 10, tradeSec: 0, maxWidthC: 30_00 }, T0);
  assert.equal(E.isDue(s, T0 + 10 * 60_000), false, "no timer: bidding runs until the host stops it");
  E.totStop(s, T0 + 1000);
  assert.equal(s.tot.phase, "done");
  assert.equal(s.tot.result, "nobids");
  E.totEnd(s, T0 + 2000);

  E.totStart(s, { asset: x.id, bidSec: 0, lot: 1, quoteSec: 10, tradeSec: 0, maxWidthC: 30_00 }, T0 + 3000);
  throwsCode(() => E.totBid(s, a, 31_00, T0 + 3500));
  E.totBid(s, a, 30_00, T0 + 3500);
  E.totBid(s, b, 12_00, T0 + 4000);
  E.totBid(s, a, 9_00, T0 + 4500);
  E.totStop(s, T0 + 5000);
  assert.equal(s.tot.winner, a);
  // Ann stalls: the clock passes it to Bob at HIS width
  E.applyDue(s, T0 + 15_000);
  assert.equal(s.tot.winner, b);
  assert.equal(s.tot.widthC, 12_00);
  assert.equal(s.tot.quoteEndsAt, T0 + 25_000);
  E.totPass(s, T0 + 16_000); // host skips Bob too: nobody left
  assert.equal(s.tot.phase, "done");
  assert.equal(s.tot.result, "noquote");
  E.totEnd(s, T0 + 17_000);

  for (const p of Object.values(s.players)) p.seenAt = T0 + 20_000;
  E.totStart(s, { asset: x.id, bidSec: 0, lot: 2, quoteSec: 0, tradeSec: 0 }, T0 + 20_000);
  E.totBid(s, c, 5_00, T0 + 20_500);
  E.totStop(s, T0 + 21_000);
  throwsCode(() => E.settleAsset(s, x.id, 1_00, T0 + 21_500)); // not while it's in play
  throwsCode(() => E.kickPlayer(s, c, T0 + 21_500));
  E.totQuote(s, c, 0, 5_00, T0 + 22_000);
  assert.equal(E.isDue(s, T0 + 999_000), false, "no trading timer either");
  E.totChoose(s, a, "sell", T0 + 23_000);
  E.totClose(s, T0 + 24_000, () => 0.9); // host closes: Bob gets a coin flip
  assert.equal(s.tot.choices[b].side, "sell");
  assert.equal(s.tot.phase, "done");
  assert.equal(s.players[c].pos[x.id], 4);
  assert.equal(s.players[c].cashC, 10_000_00);
  // everyone picking ends it without the host
  E.totEnd(s, T0 + 25_000);
  E.totStart(s, { asset: x.id, bidSec: 0, lot: 1, quoteSec: 0, tradeSec: 0 }, T0 + 26_000);
  E.totBid(s, a, 1_00, T0 + 26_500);
  E.totStop(s, T0 + 27_000);
  for (const p of Object.values(s.players)) p.seenAt = T0 + 27_000;
  E.totQuote(s, a, 7_00, 8_00, T0 + 27_500);
  E.totChoose(s, b, "buy", T0 + 28_000);
  assert.equal(s.tot.phase, "trading");
  E.totChoose(s, c, "sell", T0 + 28_500);
  assert.equal(s.tot.phase, "done");
  assert.equal(s.tot.result, "complete");
});

test("kicking, unbanning and restarting the round", () => {
  const { s, ids } = room();
  const [a, b, c] = ids;
  const x = E.addAsset(s, { name: "ACME", startQty: 5 }, T0);
  const o = E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 1_00 }, T0);
  E.kickPlayer(s, b, T0 + 100);
  assert.equal(s.offers[o.id].status, "cancelled");
  throwsCode(() => E.playerView(s, b, T0 + 200), "kicked", 403);
  throwsCode(() => E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 1_00 }, T0 + 500), null, 404);
  throwsCode(() => E.addPlayer(s, "p9", "Bob", T0 + 600), "name"); // a removed player's name stays taken
  E.addPlayer(s, "p9", "Bob 2", T0 + 600);
  assert.equal(E.playerView(s, a, T0 + 700).players.filter((p) => /^Bob/.test(p.name)).length, 1);
  const o2 = E.sendOffer(s, a, { to: c, asset: x.id, side: "sell", qty: 2, priceC: 9_00 }, T0 + 1000);
  E.acceptOffer(s, c, o2.id, T0 + 1500);
  s.players[a].bannedUntil = T0 + 99_000;
  E.unban(s, a, T0 + 2000);
  assert.equal(s.players[a].bannedUntil, 0);
  E.settleAsset(s, x.id, 3_00, T0 + 2500);
  E.restartRound(s, T0 + 3000);
  assert.equal(s.assets[x.id].status, "live");
  assert.equal(s.trades.length, 0);
  for (const p of Object.values(s.players)) {
    assert.equal(p.cashC, 10_000_00);
    assert.equal(p.pos[x.id], 5);
    assert.equal(E.pnlC(s, p), 0);
  }
});

test("views are JSON-safe and sized", () => {
  const { s, ids } = room({}, Array.from({ length: 40 }, (_, i) => `Player ${i}`));
  const x = E.addAsset(s, { name: "ACME", startQty: 100 }, T0);
  let t = T0;
  for (let i = 0; i < 900; i++) {
    const a = ids[i % 40];
    const b = ids[(i * 7 + 3) % 40];
    if (a === b) continue;
    t += 7000;
    const o = E.sendOffer(s, a, { to: b, asset: x.id, side: "sell", qty: 1, priceC: 100 + (i % 9) }, t);
    E.acceptOffer(s, b, o.id, t + 10);
    E.applyDue(s, t);
  }
  assert.ok(s.trades.length <= LIMITS.tradesKeep);
  assert.equal(totalPos(s, x.id), 40 * 100);
  assert.equal(totalCash(s), 40 * 10_000_00);
  const doc = JSON.stringify(s);
  assert.ok(doc.length < 400_000, `document is ${doc.length} bytes`);
  const v = E.playerView(s, ids[0], t);
  assert.equal(v.board.length, 40);
  assert.ok(JSON.stringify(v).length < 40_000, `player view is ${JSON.stringify(v).length} bytes`);
  assert.ok(E.adminView(s, t).players.length === 40);
});

test("gesture checks", () => {
  const ok = { tr: true, wd: false, vis: "visible", k: "p", d: 1000, u: 1090, age: 40, x: 200, y: 500, w: 390, h: 800 };
  const j = (o) => JSON.stringify(o);
  assert.equal(gestureProblem(j(ok)), null);
  assert.equal(gestureProblem(j({ ...ok, k: "k", u: 0 })), null);
  assert.ok(gestureProblem(j({ ...ok, tr: false })));
  assert.ok(gestureProblem(j({ ...ok, wd: true })));
  assert.ok(gestureProblem(j({ ...ok, vis: "hidden" })));
  assert.ok(gestureProblem(j({ ...ok, age: 60_000 })));
  assert.equal(gestureProblem(j({ ...ok, x: 9999, w: 320 })), null, "a zoomed phone is still a phone");
  assert.ok(gestureProblem(j({ ...ok, d: "1000" })));
  assert.ok(gestureProblem("{}"));
  assert.ok(gestureProblem(undefined));
  assert.ok(gestureProblem("not json at all"));
});

test("speed floors, odd ids and look-alike names", () => {
  Object.assign(LIMITS, FLOORS);
  const s = E.newRoom({ ...E.DEFAULTS, startCashC: 1000_00 }, T0, "r1");
  for (const [id, name] of [["a", "Ann"], ["b", "Bob"], ["c", "Cy"], ["d", "Dee"], ["e", "Eve"], ["f", "Fay"]]) E.addPlayer(s, id, name, T0);
  const x = E.addAsset(s, { name: "X", startQty: 10 }, T0);
  // a request can't be accepted in its first second and a half
  const o = E.sendOffer(s, "a", { to: "b", asset: x.id, side: "sell", qty: 1, priceC: 100 }, T0 + 1000);
  const early = throwsCode(() => E.acceptOffer(s, "b", o.id, T0 + 1400), "early", 429);
  assert.equal(early.extra.waitMs, 1100);
  assert.equal(E.acceptOffer(s, "b", o.id, T0 + 2500).ok, true);
  // ids that are not plain strings naming a real thing are refused, not stored
  const before = JSON.stringify(s).length;
  for (const to of [["b"], [[["b"]]], { toString: () => "b" }, "__proto__", "constructor", "toString", null, 7, ["a"]]) {
    throwsCode(() => E.sendOffer(s, "a", { to, asset: x.id, side: "sell", qty: 1, priceC: 100 }, T0 + 3000));
  }
  for (const asset of [[x.id], "__proto__", "constructor", null]) throwsCode(() => E.sendOffer(s, "a", { to: "b", asset, side: "sell", qty: 1, priceC: 100 }, T0 + 3000));
  for (const id of ["__proto__", "constructor", ["a"], null]) {
    throwsCode(() => E.getPlayer(s, id), "auth");
    throwsCode(() => E.reportSpam(s, "a", id, T0 + 3000));
    throwsCode(() => E.acceptOffer(s, "a", id, T0 + 3000), "gone");
    throwsCode(() => E.cancelOffer(s, "a", id, T0 + 3000), "gone");
  }
  assert.equal(JSON.stringify(s).length, before, "nothing was stored");
  // names: invisible characters and look-alikes don't make a second "Ann"
  for (const name of ["Ann​", "‮Ann", "A n n", "ＡＮＮ", "​", "   ", "...", { toString: () => "Zed" }, ["Zed"]]) throwsCode(() => E.addPlayer(s, "z", name, T0));
  // a removed player's name stays taken, and removed players don't fill the room
  E.kickPlayer(s, "f", T0 + 4000);
  throwsCode(() => E.addPlayer(s, "g", "fay", T0 + 5000), "name");
  // the auction: one bid per player per second and a half
  E.totStart(s, { asset: x.id, lot: 1, bidSec: 0 }, T0 + 10_000);
  E.totBid(s, "a", 50_00, T0 + 11_000);
  E.totBid(s, "b", 40_00, T0 + 11_100);
  throwsCode(() => E.totBid(s, "a", 30_00, T0 + 11_200), "bidgap", 429);
  E.totBid(s, "a", 30_00, T0 + 12_600);
  E.totEnd(s, T0 + 13_000);
  // only people who got a request during the burst can report it
  E.sendOffer(s, "c", { to: "d", asset: x.id, side: "sell", qty: 1, priceC: 100 }, T0 + 20_000);
  const t = T0 + 20_000 + 4 * 60_000;
  for (let i = 0; i < 6; i++) E.sendOffer(s, "c", { to: i % 2 ? "a" : "b", asset: x.id, side: "sell", qty: 1, priceC: 100 + i }, t + i * 1000);
  assert.equal(E.playerView(s, "c", t + 6000).me.flagged, true);
  throwsCode(() => E.reportSpam(s, "d", "c", t + 7000), null, 409); // her one request was four minutes before the burst
  throwsCode(() => E.reportSpam(s, "e", "c", t + 7000), null, 409); // never got one
  assert.equal(E.reportSpam(s, "a", "c", t + 7000).banned, false);
  assert.equal(E.reportSpam(s, "b", "c", t + 8000).banned, true);
  LIMITS.acceptMinAgeMs = 0;
  LIMITS.bidGapMs = 0;
});

test("you get / you give: swaps of any mix of assets and cash", () => {
  const s = E.newRoom({ ...E.DEFAULTS, startCashC: 1000_00 }, T0, "r1");
  for (const [id, name] of [["a", "Ann"], ["b", "Bob"], ["c", "Cy"]]) E.addPlayer(s, id, name, T0);
  const x = E.addAsset(s, { name: "X", startQty: 10 }, T0);
  const y = E.addAsset(s, { name: "Y", startQty: 10 }, T0);
  const z = E.addAsset(s, { name: "Z", startQty: 0 }, T0);
  assert.equal(E.playerView(s, "a", T0).room.tradeUi, "price", "the price screen is the default");
  s.settings = E.readSettings({ tradeUi: "swap" }, s.settings);
  assert.equal(E.playerView(s, "a", T0).room.tradeUi, "swap");
  throwsCode(() => E.readSettings({ tradeUi: "other" }, s.settings));
  const total = () => ({ cash: Object.values(s.players).reduce((t, p) => t + p.cashC, 0), x: Object.values(s.players).reduce((t, p) => t + (p.pos[x.id] ?? 0), 0), y: Object.values(s.players).reduce((t, p) => t + (p.pos[y.id] ?? 0), 0) });
  const before = total();

  // one asset for cash that divides evenly is a normal priced request, with a price
  let o = E.sendOffer(s, "a", { to: "b", get: { pos: { [x.id]: 2 } }, give: { cashC: 50_00 } }, T0 + 1000);
  assert.equal(o.kind, undefined);
  assert.deepEqual([o.asset, o.side, o.qty, o.priceC], [x.id, "buy", 2, 25_00]);
  let inc = E.playerView(s, "b", T0 + 1500).incoming[0];
  assert.deepEqual(inc.get, { cashC: 50_00, pos: {} }, "Bob sees what HE gets");
  assert.deepEqual(inc.give, { cashC: 0, pos: { [x.id]: 2 } });
  E.acceptOffer(s, "b", o.id, T0 + 2000);
  assert.equal(s.assets[x.id].lastC, 25_00);
  assert.deepEqual([s.players.a.cashC, s.players.a.pos[x.id], s.players.b.cashC, s.players.b.pos[x.id]], [950_00, 12, 1050_00, 8]);

  // a real swap: 3 X plus $10 for 2 Y
  o = E.sendOffer(s, "a", { to: "c", get: { pos: { [y.id]: 2 } }, give: { pos: { [x.id]: 3 }, cashC: 10_00 } }, T0 + 3000);
  assert.equal(o.kind, "swap");
  inc = E.playerView(s, "c", T0 + 3500).incoming[0];
  assert.equal(inc.kind, "swap");
  assert.deepEqual(inc.get, { cashC: 10_00, pos: { [x.id]: 3 } });
  assert.deepEqual(inc.give, { cashC: 0, pos: { [y.id]: 2 } });
  assert.deepEqual(E.playerView(s, "a", T0 + 3500).outgoing[0].get, { cashC: 0, pos: { [y.id]: 2 } });
  const yLast = s.assets[y.id].lastC;
  assert.equal(E.acceptOffer(s, "c", o.id, T0 + 4000).ok, true);
  assert.deepEqual([s.players.a.cashC, s.players.a.pos[x.id], s.players.a.pos[y.id]], [940_00, 9, 12]);
  assert.deepEqual([s.players.c.cashC, s.players.c.pos[x.id], s.players.c.pos[y.id]], [1010_00, 13, 8]);
  assert.equal(s.assets[y.id].lastC, yLast, "a barter doesn't print a price");
  assert.deepEqual(total(), before, "nothing made or lost");
  const mine = E.playerView(s, "c", T0 + 5000).trades[0];
  assert.deepEqual([mine.kind, mine.from, mine.to], ["swap", "a", "c"]);
  assert.equal(E.playerView(s, "b", T0 + 5000).tape[0].kind, "swap");
  assert.equal(E.adminView(s, T0 + 5000).assets.find((q) => q.id === y.id).trades, 1);
  throwsCode(() => E.removeAsset(s, y.id, T0 + 5000));

  // cash that doesn't divide stays a swap and prints the rounded price
  o = E.sendOffer(s, "b", { to: "a", get: { cashC: 10_00 }, give: { pos: { [x.id]: 3 } } }, T0 + 6000);
  assert.equal(o.kind, "swap");
  E.acceptOffer(s, "a", o.id, T0 + 6500);
  assert.equal(s.assets[x.id].lastC, 333);
  assert.deepEqual(total(), before);

  // what is refused
  const bad = (spec, code) => throwsCode(() => E.sendOffer(s, "a", { to: "b", ...spec }, T0 + 7000), code);
  bad({ get: { pos: { [x.id]: 1 } }, give: {} });
  bad({ get: {}, give: { cashC: 5_00 } });
  bad({ get: { cashC: 1_00, pos: { [x.id]: 1 } }, give: { cashC: 2_00 } });
  bad({ get: { pos: { [x.id]: 1 } }, give: { pos: { [x.id]: 1 } } });
  bad({ get: { pos: { nope: 1 } }, give: { cashC: 1_00 } });
  bad({ get: { pos: { __proto__: 1, constructor: 1 } }, give: { cashC: 1_00 } });
  bad({ get: { pos: [[x.id, 1]] }, give: { cashC: 1_00 } });
  bad({ get: { pos: { [x.id]: 1.5 } }, give: { cashC: 1_00 } });
  bad({ get: { pos: { [x.id]: -1 } }, give: { cashC: 1_00 } });
  bad({ get: { pos: { [x.id]: 1 } }, give: { cashC: -5 } });
  bad({ get: [1], give: { cashC: 1_00 } });
  bad({ get: { pos: { [y.id]: 1 } }, give: { pos: { [z.id]: 1 } } }, "funds"); // she holds no Z
  bad({ get: { pos: { [y.id]: 1 } }, give: { cashC: 5000_00 } }, "funds");
  bad({ get: { pos: { [y.id]: 1 } }, give: { pos: { [x.id]: 99 } } }, "funds");
  assert.equal(Object.values(s.offers).filter((q) => q.status === "pending").length, 0);

  // the accepter can't cover: the request stays open. The sender can't: it fails.
  o = E.sendOffer(s, "a", { to: "b", get: { pos: { [z.id]: 1 } }, give: { pos: { [y.id]: 1 } } }, T0 + 8000);
  throwsCode(() => E.acceptOffer(s, "b", o.id, T0 + 9000), "funds");
  assert.equal(s.offers[o.id].status, "pending");
  E.cancelOffer(s, "a", o.id, T0 + 9500);
  o = E.sendOffer(s, "a", { to: "b", get: { pos: { [x.id]: 1 } }, give: { pos: { [y.id]: 12 } } }, T0 + 10_000);
  const o2 = E.sendOffer(s, "a", { to: "c", get: { cashC: 1_00 }, give: { pos: { [y.id]: 12 } } }, T0 + 10_100);
  assert.equal(E.acceptOffer(s, "c", o2.id, T0 + 11_000).ok, true);
  assert.equal(E.acceptOffer(s, "b", o.id, T0 + 12_000).ok, false);
  assert.equal(s.offers[o.id].status, "failed");
  assert.deepEqual(total(), before);

  // with margin on you can give what you don't hold
  s.settings.margin = true;
  o = E.sendOffer(s, "a", { to: "b", get: { cashC: 30_00 }, give: { pos: { [z.id]: 4 } } }, T0 + 13_000);
  E.acceptOffer(s, "b", o.id, T0 + 14_000);
  assert.equal(s.players.a.pos[z.id], -4);
  assert.equal(s.players.b.pos[z.id], 4);

  // settling an asset closes swaps that include it, and declines read sensibly
  o = E.sendOffer(s, "a", { to: "b", get: { pos: { [x.id]: 1 } }, give: { pos: { [y.id]: 1 }, cashC: 1_00 } }, T0 + 15_000);
  const o3 = E.sendOffer(s, "a", { to: "c", get: { pos: { [x.id]: 1 } }, give: { pos: { [z.id]: 1 }, cashC: 1_00 } }, T0 + 15_100);
  E.declineOffer(s, "c", o3.id, T0 + 15_500);
  assert.match(s.players.a.notes.at(-1).text, /declined your request \(get 1 X for 1 Z \+ \$1\)/);
  E.settleAsset(s, y.id, 7_00, T0 + 16_000);
  assert.equal(s.offers[o.id].status, "expired");
  const view = JSON.stringify(E.playerView(s, "b", T0 + 17_000));
  assert.equal(view.includes("secret"), false);
});

test("fixes from the rules audit", () => {
  const s = E.newRoom({ ...E.DEFAULTS, startCashC: 1000_00 }, T0, "r1");
  for (const [id, name] of [["a", "Ann"], ["b", "Bob"], ["c", "Cy"], ["d", "Dee"]]) E.addPlayer(s, id, name, T0);
  const x = E.addAsset(s, { name: "X", startQty: 10 }, T0);
  const y = E.addAsset(s, { name: "Y", startQty: 10 }, T0);
  // money typed with commas: thousands only
  assert.equal(E.toCents("1,000"), 100000);
  assert.equal(E.toCents("1,5"), null);
  assert.equal(E.toCents("12,34.5"), null);
  // someone in debt (after making a market) can still sell what they hold, on either screen
  s.players.a.cashC = -500_00;
  let o = E.sendOffer(s, "a", { to: "b", get: { cashC: 100_00 }, give: { pos: { [x.id]: 3 } } }, T0 + 1000);
  E.cancelOffer(s, "a", o.id, T0 + 1100);
  o = E.sendOffer(s, "a", { to: "b", get: { pos: { [y.id]: 2 } }, give: { pos: { [x.id]: 2 } } }, T0 + 1200);
  assert.equal(E.acceptOffer(s, "b", o.id, T0 + 3000).ok, true);
  o = E.sendOffer(s, "b", { to: "a", get: { pos: { [x.id]: 1 } }, give: { cashC: 40_00 } }, T0 + 4000);
  assert.equal(E.acceptOffer(s, "a", o.id, T0 + 6000).ok, true);
  throwsCode(() => E.sendOffer(s, "a", { to: "b", get: { pos: { [y.id]: 1 } }, give: { cashC: 1_00 } }, T0 + 7000), "funds");
  s.players.a.cashC = 1000_00;
  // a swap can't print a price above the cap
  s.settings.margin = true;
  throwsCode(() => E.sendOffer(s, "a", { to: "b", get: { pos: { [x.id]: 1 } }, give: { cashC: LIMITS.priceC + 1 } }, T0 + 8000));
  throwsCode(() => E.sendOffer(s, "a", { to: "b", get: { cashC: 3 * LIMITS.priceC + 3 }, give: { pos: { [x.id]: 3 } } }, T0 + 8000));
  // margin has a floor: 100x the starting cash (at least $1,000,000) below zero
  throwsCode(() => E.sendOffer(s, "a", { to: "b", asset: x.id, side: "buy", qty: 1, priceC: 2_000_000_00 }, T0 + 9000), "funds");
  throwsCode(() => E.sendOffer(s, "a", { to: "b", get: { pos: { [x.id]: 1, [y.id]: 1 } }, give: { cashC: 2_000_000_00 } }, T0 + 9000), "funds");
  o = E.sendOffer(s, "a", { to: "b", asset: x.id, side: "buy", qty: 5, priceC: 9000_00 }, T0 + 9000); // an ordinary Fermi-sized trade on margin is fine
  E.cancelOffer(s, "a", o.id, T0 + 9100);
  s.settings.margin = false;
  // an asset can't be removed while someone holds more or fewer than they were handed, even after the tape forgot the trade
  const w = E.addAsset(s, { name: "W", startQty: 5 }, T0 + 10_000);
  s.players.a.pos[w.id] = 6;
  s.players.b.pos[w.id] = 4;
  throwsCode(() => E.removeAsset(s, w.id, T0 + 11_000));
  s.players.a.pos[w.id] = 5;
  s.players.b.pos[w.id] = 5;
  // settled then removed: nobody's profit moves
  const pnl = () => ["a", "b", "c", "d"].map((id) => E.playerView(s, id, T0 + 12_000).me.pnlC);
  const before = pnl();
  E.settleAsset(s, w.id, 50_00, T0 + 11_500);
  assert.deepEqual(pnl(), before);
  E.removeAsset(s, w.id, T0 + 11_600);
  assert.deepEqual(pnl(), before);
  for (const id of ["__proto__", "constructor", null, ["a"]]) {
    throwsCode(() => E.kickPlayer(s, id, T0));
    throwsCode(() => E.unban(s, id, T0));
    throwsCode(() => E.adjust(s, { pid: id, cashC: 100 }, T0));
    throwsCode(() => E.removeAsset(s, id, T0));
  }
  assert.equal({}.kicked, undefined);
  // a spammer who cancels at once can still be reported: the button doesn't depend on a request still being on screen
  const t = T0 + 20 * 60_000;
  for (let i = 0; i < 6; i++) {
    const q = E.sendOffer(s, "c", { to: i % 2 ? "a" : "b", asset: x.id, side: "sell", qty: 1, priceC: 100 + i }, t + i * 400);
    E.cancelOffer(s, "c", q.id, t + i * 400 + 50);
  }
  const va = E.playerView(s, "a", t + 5000);
  assert.equal(va.incoming.length, 0);
  assert.deepEqual(va.reportable, [{ id: "c", name: "Cy" }]);
  assert.deepEqual(E.playerView(s, "d", t + 5000).reportable, []);
  E.reportSpam(s, "a", "c", t + 6000);
  assert.deepEqual(E.playerView(s, "a", t + 6500).reportable, []);
  assert.equal(E.reportSpam(s, "b", "c", t + 7000).banned, true);
  // trade or tighten: a removed player's bid no longer sets the bar, and nobody waits on them
  const t2 = t + 10 * 60_000;
  E.totStart(s, { asset: x.id, lot: 1, bidSec: 0, quoteSec: 0, tradeSec: 0 }, t2);
  E.totBid(s, "a", 5_00, t2 + 1000);
  E.totBid(s, "d", 5, t2 + 2000);
  throwsCode(() => E.totBid(s, "b", 1_00, t2 + 3000), "outbid");
  E.kickPlayer(s, "d", t2 + 4000);
  E.totBid(s, "b", 1_00, t2 + 5000);
  E.totStop(s, t2 + 6000);
  assert.equal(s.tot.winner, "b");
  s.players.a.seenAt = t2 + 6500;
  s.players.c.seenAt = t2 - 60_000; // Cy's phone has been asleep for a minute: still has to trade
  E.totQuote(s, "b", 10_00, 11_00, t2 + 7000);
  assert.deepEqual([...s.tot.eligible].sort(), ["a", "c"]);
  E.totChoose(s, "a", "buy", t2 + 8000);
  assert.equal(s.tot.phase, "trading");
  E.kickPlayer(s, "c", t2 + 9000);
  assert.equal(s.tot.phase, "done", "the round finishes when the last person it was waiting on is removed");
});

test("the host can strike trades", () => {
  const s = E.newRoom({ ...E.DEFAULTS, startCashC: 0, margin: true }, T0, "r1");
  for (const [id, name] of [["a", "Ann"], ["b", "Bob"], ["g", "Gauss Markov"]]) E.addPlayer(s, id, name, T0);
  const x = E.addAsset(s, { name: "AWS", refC: 2000_00 }, T0);
  const c = E.addAsset(s, { kind: "option", underlying: x.id, optType: "call", strikeC: 2000_00 }, T0);
  const tr = (from, to, spec, t) => E.acceptOffer(s, to, E.sendOffer(s, from, { to, ...spec }, t).id, t + 100).trade;
  const snap = () => JSON.stringify(["a", "b", "g"].map((id) => [s.players[id].cashC, s.players[id].pos]));
  const t1 = tr("a", "b", { asset: x.id, side: "sell", qty: 2, priceC: 1900_00 }, T0 + 1000);
  const fair = snap();
  const t2 = tr("g", "a", { asset: x.id, side: "buy", qty: 5, priceC: 150_000_00 }, T0 + 2000);
  const t3 = tr("g", "b", { get: { pos: { [c.id]: 4 } }, give: { pos: { [x.id]: 1 }, cashC: 7_00 } }, T0 + 3000);
  const t4 = tr("b", "g", { asset: c.id, side: "sell", qty: 1, priceC: 1 }, T0 + 4000);
  assert.equal(s.assets[x.id].lastC, 150_000_00);
  E.strikeTrade(s, t2.id, T0 + 5000);
  assert.equal(s.assets[x.id].lastC, 1900_00, "the mark goes back to the last trade still standing");
  throwsCode(() => E.strikeTrade(s, t2.id, T0 + 5000), null, 409);
  throwsCode(() => E.strikeTrade(s, "nope", T0 + 5000), null, 404);
  assert.equal(E.strikePlayer(s, "g", T0 + 6000), 2);
  assert.equal(snap(), fair, "everything Gauss Markov did is undone and nothing else moved");
  assert.equal(s.assets[c.id].lastC, null);
  assert.equal(E.playerView(s, "a", T0 + 7000).tape.length, 1);
  assert.equal(E.playerView(s, "g", T0 + 7000).trades.length, 0);
  assert.equal(E.adminView(s, T0 + 7000).tape.filter((t) => t.struck).length, 3);
  assert.match(s.players.g.notes.at(-1).text, /host struck a trade/);
  throwsCode(() => E.strikePlayer(s, "g", T0 + 8000), null, 409);
  // striking after settlement hands back what the units paid
  const t5 = tr("g", "a", { asset: x.id, side: "buy", qty: 3, priceC: 50_000_00 }, T0 + 9000);
  E.settleAsset(s, x.id, 2100_00, T0 + 10_000);
  const before = ["a", "b", "g"].map((id) => E.playerView(s, id, T0 + 11_000).me.pnlC);
  assert.equal(before[2], 3 * (2100_00 - 50_000_00));
  E.strikeTrade(s, t5.id, T0 + 12_000);
  const after = ["a", "b", "g"].map((id) => E.playerView(s, id, T0 + 13_000).me.pnlC);
  assert.equal(after[2], 0);
  assert.equal(after[0], 2 * (1900_00 - 2100_00), "Ann is left with only her fair short");
  assert.equal(after.reduce((p, q) => p + q, 0), 0);
});

console.log(`engine: ${passed} tests passed`);
