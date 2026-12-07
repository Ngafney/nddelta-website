/** API tests: a whole evening through the real router, in memory. `node test/api.test.js` */
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.KV_FORCE_MEMORY = "1";
process.env.KV_DATA_FILE = path.join(os.tmpdir(), `trade-test-${process.pid}.json`);
process.env.TRADE_NO_RATELIMIT = "1";
delete process.env.VERCEL;

const { handle, browserProblem, nodeHandler } = await import("../server/handler.js");
const { proofOf } = await import("../shared/proof.js");

let clock = 1_800_000_000_000;
const tick = (ms = 1000) => (clock += ms);
const BROWSER = { ip: "1.1.1.1", browser: null };
const call = (route, body, meta = BROWSER) => handle("POST", route, body, meta, tick());
async function fails(promise, code, status) {
  try {
    await promise;
  } catch (e) {
    if (code) assert.equal(e.code, code, e.message);
    if (status) assert.equal(e.status, status, e.message);
    return e;
  }
  assert.fail(`expected ${code ?? status} error`);
}

let tapNo = 0;
const tap = () => JSON.stringify({ tr: true, wd: false, vis: "visible", k: "p", d: 1000 + ++tapNo * 37, u: 1090 + tapNo * 37, age: 25, x: 180, y: 600, w: 390, h: 844 });

/** What the page does: read the state, then send the action with the proof of a tap. */
async function act(p, route, body, { gs = tap(), meta = BROWSER, mangle } = {}) {
  const st = await call("state", p);
  const msg = { ...body, ...p, seq: st.me.seq, gs, proof: proofOf(st.me.nonce, route, gs) };
  if (mangle) mangle(msg);
  return call(route, msg, meta);
}

/* ── health, host login ── */
assert.equal((await handle("GET", "health", {}, BROWSER)).ok, true);
await fails(call("admin/auth", { password: "nope" }), "auth", 401);
await fails(call("admin/state", { token: "x" }), "auth", 401);
await fails(call("admin/asset", { name: "X" }), "auth", 401);
const { token } = await call("admin/auth", { password: "123" });
const admin = (route, body = {}) => call(`admin/${route}`, { ...body, token });
let av = await admin("new", { name: "Test Night", startCash: "1000", keepAssets: false });
assert.equal(av.room.name, "Test Night");
assert.equal(av.room.startCashC, 100000);
assert.equal(av.players.length, 0);

/* ── joining ── */
const join = async (name) => {
  const r = await call("join", { name });
  assert.match(r.playerId, /^[a-f0-9]{16}$/);
  return { playerId: r.playerId, token: r.token };
};
const ann = await join("Ann");
const bob = await join("Bob");
const cy = await join("Cy");
await fails(call("join", { name: "ann" }), "name", 409);
await fails(call("join", { name: "" }));
await fails(call("state", { playerId: ann.playerId, token: bob.token }), "auth", 401);
await fails(call("state", { playerId: "zzzz", token: "x" }), "auth", 401);
await fails(call("state", {}), "auth", 401);
let st = await call("state", ann);
assert.equal(st.me.cashC, 100000);
assert.equal(st.players.length, 2);
assert.equal(st.me.nonce.length, 32);

/* ── assets ── */
av = await admin("asset", { name: "ACME", note: "A company", startQty: "5", ref: "20" });
const acme = av.assets[0].id;
assert.equal(av.assets[0].markC, 2000);
st = await call("state", ann);
assert.equal(st.me.pos[acme], 5);
assert.equal(st.me.wealthC, 100000 + 5 * 2000);
assert.equal(st.me.pnlC, 0);
await fails(admin("asset", { name: "acme" }), null, 409);
await fails(admin("asset", { name: "BAD", startQty: "1.5" }));
await fails(admin("asset", { name: "BAD", ref: "abc" }));

/* ── the browser check ── */
const offer = { to: bob.playerId, asset: acme, side: "sell", qty: 2, price: "25.50" };
// no proof at all (a bare API call)
await fails(call("offer", { ...offer, ...ann }), "stale");
st = await call("state", ann);
await fails(call("offer", { ...offer, ...ann, seq: st.me.seq }), "human", 403);
await fails(call("offer", { ...offer, ...ann, seq: st.me.seq, gs: tap(), proof: "0".repeat(64) }), "human", 403);
// a made-up click
await fails(act(ann, "offer", offer, { gs: JSON.stringify({ tr: false, wd: false, vis: "visible", k: "p", d: 1, u: 90, age: 5, x: 1, y: 1, w: 390, h: 844 }) }), "human", 403);
await fails(act(ann, "offer", offer, { gs: JSON.stringify({ tr: true, wd: true, vis: "visible", k: "p", d: 1, u: 90, age: 5, x: 1, y: 1, w: 390, h: 844 }) }), "human", 403);
// a proof for a different action
await fails(act(ann, "offer", offer, { mangle: (m) => (m.proof = proofOf("whatever", "offer", m.gs)) }), "human", 403);
// not from the page
await fails(act(ann, "offer", offer, { meta: { ip: "1.1.1.1", browser: "client" } }), "browser", 403);
st = await call("state", bob);
assert.equal(st.incoming.length, 0, "none of that got through");

// the real thing
const gs1 = tap();
let res = await act(ann, "offer", offer, { gs: gs1 });
assert.equal(res.ok, true);
assert.equal(res.state.outgoing.length, 1);
assert.equal(res.state.me.seq, 1);
// replaying the same request: the counter has moved on
st = await call("state", ann);
const stale = await fails(call("offer", { ...offer, ...ann, seq: 0, gs: gs1, proof: proofOf("x", "offer", gs1) }), "stale", 409);
assert.equal(stale.extra.seq, 1);
// the same tap can't be spent twice even with the new counter
await fails(act(ann, "offer", offer, { gs: gs1 }), "human", 403);
// two actions inside 300 ms
{
  const s1 = await call("state", ann);
  const g = tap();
  const now = tick();
  await handle("POST", "offer", { ...offer, ...ann, seq: s1.me.seq, gs: g, proof: proofOf(s1.me.nonce, "offer", g) }, BROWSER, now);
  const s2 = await handle("POST", "state", ann, BROWSER, now + 50);
  const g2 = tap();
  await fails(handle("POST", "offer", { ...offer, ...ann, seq: s2.me.seq, gs: g2, proof: proofOf(s2.me.nonce, "offer", g2) }, BROWSER, now + 100), "fast", 429);
}

/* ── accept, decline, cancel ── */
st = await call("state", bob);
assert.equal(st.incoming.length, 2);
assert.equal(st.incoming[0].fromName, "Ann");
assert.equal(st.incoming[0].priceC, 2550);
await fails(call("accept", { ...bob, oid: st.incoming[0].id }), "stale"); // accept needs a tap too
res = await act(bob, "accept", { oid: st.incoming[0].id });
assert.equal(res.ok, true);
assert.equal(res.state.me.cashC, 100000 - 5100);
assert.equal(res.state.me.pos[acme], 7);
assert.equal(res.state.trades.length, 1);
res = await call("decline", { ...bob, oid: st.incoming[1].id });
assert.equal(res.state.incoming.length, 0);
await fails(act(cy, "accept", { oid: st.incoming[1].id }), "gone");
st = await call("state", ann);
assert.equal(st.me.cashC, 100000 + 5100);
assert.equal(st.me.notes.some((n) => /Bob accepted/.test(n.text)), true);
assert.equal(st.tape.length, 1);
res = await act(ann, "offer", { ...offer, to: cy.playerId, qty: 1 });
res = await call("cancel", { ...ann, oid: res.offer });
assert.equal(res.state.outgoing.find((o) => o.status === "cancelled") != null, true);
await fails(act(ann, "offer", { ...offer, qty: 99 }), "funds");
await fails(act(ann, "offer", { ...offer, price: "abc" }));
await fails(act(ann, "offer", { ...offer, qty: "1e3" }));
await fails(act(ann, "offer", { ...offer, to: ann.playerId }));

/* ── spam: 10 a minute, report after 5, two reports = 2 minutes ── */
av = await admin("restart");
clock += 10 * 60_000;
const t0 = clock;
for (let i = 0; i < 6; i++) await act(ann, "offer", { ...offer, to: i % 2 ? bob.playerId : cy.playerId, qty: 1, price: String(30 + i) });
st = await call("state", bob);
assert.equal(st.incoming.every((o) => o.canReport), true);
st = await call("state", ann);
assert.equal(st.me.flagged, true);
// she cancels to make room, then keeps going to the cap
for (const o of st.outgoing.filter((x) => x.status === "pending")) await call("cancel", { ...ann, oid: o.id });
for (let i = 0; i < 4; i++) await act(ann, "offer", { ...offer, to: i % 2 ? bob.playerId : cy.playerId, qty: 1, price: String(40 + i) });
assert.ok(clock - t0 < 60_000, "all ten inside one minute");
const capped = await fails(act(ann, "offer", { ...offer, qty: 1 }), "rate", 429);
assert.ok(capped.extra.wait >= 1);
res = await call("report", { ...bob, target: ann.playerId });
assert.equal(res.banned, false);
await fails(call("report", { ...bob, target: ann.playerId }), null, 409);
res = await call("report", { ...cy, target: ann.playerId });
assert.equal(res.banned, true);
st = await call("state", ann);
assert.ok(st.me.bannedUntil > clock);
assert.equal(st.outgoing.filter((o) => o.status === "pending").length, 0);
await fails(act(ann, "offer", { ...offer, qty: 1 }), "banned", 403);
av = await admin("state");
assert.equal(av.players.find((p) => p.name === "Ann").banCount, 1);
clock += 121_000;
st = await call("state", ann);
assert.equal(st.me.bannedUntil, 0);
assert.equal(st.me.sendsLeft, 10);
res = await act(ann, "offer", { ...offer, qty: 1 });
assert.equal(res.ok, true);
await call("cancel", { ...ann, oid: res.offer });

/* ── options, a Fermi question, a random draw, settlement ── */
av = await admin("option", { underlying: acme, optType: "call", strike: "30", startQty: "1" });
const call30 = av.assets.find((a) => a.kind === "option").id;
av = await admin("fermi", {});
const fermi = av.assets.find((a) => a.source === "fermi");
assert.ok(fermi.secretC > 0);
av = await admin("draw", { type: "d6x2" });
const draw = av.assets.find((a) => a.source === "draw");
assert.ok(draw.secretC >= 200 && draw.secretC <= 1200);
await fails(admin("draw", { type: "nope" }));
st = await call("state", cy);
assert.equal(JSON.stringify(st).includes("secret"), false, "players never see hidden answers");
assert.equal(st.assets.length, 4);
assert.equal(st.me.pos[call30], 1);
av = await admin("settings", { margin: true });
res = await act(cy, "offer", { to: bob.playerId, asset: fermi.id, side: "sell", qty: 3, price: "100" });
st = await call("state", bob);
res = await act(bob, "accept", { oid: st.incoming[0].id });
assert.equal(res.ok, true);
av = await admin("settle", { id: fermi.id });
assert.equal(av.settled[0].settleC, fermi.secretC, "blank value settles at the hidden answer");
st = await call("state", cy);
assert.equal(st.me.pos[fermi.id], undefined);
assert.equal(st.me.cashC, 100000 + 3 * 10000 - 3 * fermi.secretC);
av = await admin("settle", { id: acme, value: "42" });
assert.deepEqual(av.settled.map((s) => s.settleC), [4200, 1200]);
st = await call("state", ann);
assert.equal(st.me.cashC, 100000 + 5 * 4200 + 1200);
assert.equal(st.me.pnlC, 0, "everyone was handed the same kit: nobody made anything on it");
await fails(admin("settle", { id: acme, value: "1" }));
await fails(admin("asset/remove", { id: fermi.id }));
av = await admin("asset/remove", { id: draw.id });
assert.equal(av.assets.some((a) => a.id === draw.id), false);

/* ── trade or tighten ── */
av = await admin("asset", { name: "TUNERS", note: "Piano tuners in Chicago" });
const tuners = av.assets.find((a) => a.name === "TUNERS").id;
await fails(admin("tot/start", { asset: "zz" }));
av = await admin("tot/start", { asset: tuners, lot: "5", bidSec: "0", quoteSec: "30", tradeSec: "20" });
assert.equal(av.tot.phase, "bidding");
await fails(act(ann, "offer", { ...offer, asset: tuners, qty: 1 }), "tot");
await fails(call("tot/bid", { ...ann, width: "10" }), "stale"); // bidding needs a tap
await act(ann, "tot/bid", { width: "40" });
await fails(act(bob, "tot/bid", { width: "40" }), "outbid");
await act(bob, "tot/bid", { width: "12.50" });
await act(cy, "tot/bid", { width: "6" });
st = await call("state", ann);
assert.equal(st.tot.bestC, 600);
assert.equal(st.tot.bids.length, 3);
assert.equal(st.tot.bids[0].name, "Cy");
av = await admin("tot/stop");
assert.equal(av.tot.phase, "quoting");
assert.equal(av.tot.winnerName, "Cy");
await fails(act(ann, "tot/quote", { bid: "100", ask: "106" }), null, 403);
await fails(act(cy, "tot/quote", { bid: "100", ask: "107" }));
res = await act(cy, "tot/quote", { bid: "100", ask: "106" });
assert.equal(res.state.tot.phase, "trading");
assert.equal(res.state.tot.amWinner, true);
st = await call("state", ann);
assert.equal(st.tot.amEligible, true);
assert.deepEqual(st.tot.quote, { bidC: 10000, askC: 10600 });
res = await act(ann, "tot/choose", { side: "buy" });
assert.equal(res.state.me.pos[tuners], 5);
await fails(act(ann, "tot/choose", { side: "sell" }), null, 409);
// Bob lets the clock run out; any read past the deadline settles it
clock += 25_000;
st = await call("state", bob);
assert.equal(st.tot.phase, "done");
assert.ok(["buy", "sell"].includes(st.tot.myChoice));
assert.equal(Math.abs(st.me.pos[tuners]), 5);
st = await call("state", cy);
assert.equal((st.me.pos[tuners] ?? 0) + 5 + (await call("state", bob)).me.pos[tuners], 0, "the maker took the other side of both");
av = await admin("tot/end");
assert.equal(av.tot, null);
res = await act(ann, "offer", { to: bob.playerId, asset: tuners, side: "sell", qty: 1, price: "104" });
assert.equal(res.ok, true);

/* ── host tools ── */
av = await admin("adjust", { pid: ann.playerId, cash: "-250.50" });
assert.equal(av.players.find((p) => p.name === "Ann").pnlC, (await call("state", ann)).me.pnlC);
av = await admin("adjust", { pid: "all", cash: "100", asset: tuners, qty: "2" });
await fails(admin("adjust", { pid: "all" }));
av = await admin("settings", { tradingOpen: false, showBoard: false });
st = await call("state", ann);
assert.equal(st.board, null);
await fails(act(ann, "offer", { to: bob.playerId, asset: tuners, side: "sell", qty: 1, price: "104" }), "paused");
av = await admin("settings", { tradingOpen: true, showBoard: true });
av = await admin("kick", { pid: bob.playerId });
await fails(call("state", bob), "kicked", 403);
st = await call("state", ann);
assert.equal(st.players.some((p) => p.name === "Bob"), false);

/* ── many people at once: nothing is lost, nothing is doubled ── */
av = await admin("new", { name: "Crowd", startCash: "5000", margin: false });
av = await admin("asset", { name: "WIDGET", startQty: "50" });
const widget = av.assets[0].id;
const crowd = [];
for (let i = 0; i < 12; i++) crowd.push(await join(`P${i}`));
const sent = await Promise.all(crowd.map((p, i) => act(p, "offer", { to: crowd[(i + 1) % 12].playerId, asset: widget, side: "sell", qty: 3, price: "10" })));
assert.equal(sent.every((r) => r.ok), true);
const accepted = await Promise.all(
  crowd.map(async (p) => {
    const s = await call("state", p);
    return act(p, "accept", { oid: s.incoming[0].id });
  })
);
assert.equal(accepted.every((r) => r.ok), true);
av = await admin("state");
assert.equal(av.tradeCount, 12);
assert.equal(av.players.reduce((t, p) => t + p.cashC, 0), 12 * 500000);
assert.equal(av.players.reduce((t, p) => t + (p.pos[widget] ?? 0), 0), 12 * 50);
assert.equal(av.players.every((p) => p.cashC === 500000 && p.pos[widget] === 50), true, "everyone sold 3 and bought 3 at the same price");
// the same request accepted twice at the same instant trades once
res = await act(crowd[0], "offer", { to: crowd[1].playerId, asset: widget, side: "buy", qty: 1, price: "7" });
st = await call("state", crowd[1]);
const g = tap();
const body = { ...crowd[1], oid: st.incoming[0].id, seq: st.me.seq, gs: g, proof: proofOf(st.me.nonce, "accept", g) };
const both = await Promise.allSettled([handle("POST", "accept", body, BROWSER, tick()), handle("POST", "accept", body, BROWSER, tick())]);
assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
av = await admin("state");
assert.equal(av.tradeCount, 13);

/* ── what counts as a browser ── */
const chrome = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15", host: "www.nddelta.com", origin: "https://www.nddelta.com", "sec-fetch-site": "same-origin" };
assert.equal(browserProblem(chrome), null);
assert.equal(browserProblem({ ...chrome, "sec-fetch-site": undefined }), null, "older Safari sends no fetch metadata");
assert.equal(browserProblem({ ...chrome, host: "abc.vercel.app", "x-forwarded-host": "www.nddelta.com" }), null);
assert.ok(browserProblem({ ...chrome, "user-agent": "python-requests/2.31" }));
assert.ok(browserProblem({ ...chrome, "user-agent": "curl/8.0" }));
assert.ok(browserProblem({ ...chrome, "user-agent": "Mozilla/5.0 HeadlessChrome/120" }));
assert.ok(browserProblem({ ...chrome, "sec-fetch-site": undefined, origin: "https://evil.example" }));
assert.equal(browserProblem({ ...chrome, origin: "null" }), null, "a privacy mode that hides the origin still says same-origin");
assert.ok(browserProblem({ ...chrome, "sec-fetch-site": "cross-site" }));
assert.ok(browserProblem({ "user-agent": chrome["user-agent"], host: "www.nddelta.com" }), "no origin and no fetch metadata");

/* ── the http wrapper: errors are JSON, bad JSON is a 400 ── */
function fakeRes() {
  const r = { headers: {}, statusCode: 0, body: "" };
  r.setHeader = (k, v) => (r.headers[k] = v);
  r.end = (b) => (r.body = b);
  return r;
}
let r = fakeRes();
await nodeHandler({ method: "POST", url: "/api/trade/state", headers: chrome, body: "{not json" }, r, "state");
assert.equal(r.statusCode, 400);
r = fakeRes();
await nodeHandler({ method: "POST", url: "/api/trade/nope", headers: chrome, body: {} }, r, "nope");
assert.equal(r.statusCode, 404);
r = fakeRes();
await nodeHandler({ method: "GET", url: "/api/trade/health", headers: chrome }, r, "health");
assert.equal(r.statusCode, 200);
assert.equal(JSON.parse(r.body).game, "trade");
// a scripted client is refused at the door even with valid credentials and a valid-looking proof
r = fakeRes();
st = await call("state", crowd[2]);
const g3 = tap();
await nodeHandler(
  { method: "POST", url: "/api/trade/offer", headers: { "user-agent": "python-requests/2.31", host: "www.nddelta.com" }, body: { ...crowd[2], to: crowd[3].playerId, asset: widget, side: "sell", qty: 1, price: "5", seq: st.me.seq, gs: g3, proof: proofOf(st.me.nonce, "offer", g3) } },
  r,
  "offer"
);
assert.equal(r.statusCode, 403);
assert.equal(JSON.parse(r.body).code, "browser");

/* ── the "you get / you give" screen: same route, two legs ── */
{
  av = await admin("settings", { tradeUi: "swap" });
  assert.equal(av.room.tradeUi, "swap");
  assert.equal((await call("state", crowd[7])).room.tradeUi, "swap");
  av = await admin("asset", { name: "GADGET", startQty: "4" });
  const gadget = av.assets.find((a) => a.name === "GADGET").id;
  let r1 = await act(crowd[7], "offer", { to: crowd[8].playerId, get: { pos: { [gadget]: 2 } }, give: { cash: "12.50", pos: { [widget]: 3 } } });
  assert.equal(r1.ok, true);
  let s8 = await call("state", crowd[8]);
  assert.deepEqual(s8.incoming[0].get, { cashC: 1250, pos: { [widget]: 3 } });
  assert.deepEqual(s8.incoming[0].give, { cashC: 0, pos: { [gadget]: 2 } });
  r1 = await act(crowd[8], "accept", { oid: s8.incoming[0].id });
  assert.equal(r1.ok, true);
  assert.equal(r1.state.me.pos[gadget], 2);
  assert.equal(r1.state.trades[0].kind, "swap");
  // cash for one asset from this screen is a priced request
  r1 = await act(crowd[7], "offer", { to: crowd[8].playerId, get: { cash: ".5" }, give: { pos: { [widget]: 1 } } });
  s8 = await call("state", crowd[8]);
  assert.deepEqual([s8.incoming[0].kind, s8.incoming[0].side, s8.incoming[0].priceC], ["price", "sell", 50]);
  await call("decline", { ...crowd[8], oid: s8.incoming[0].id });
  for (const junk of [{ get: "x", give: { cash: "1" } }, { get: { pos: "x" }, give: { cash: "1" } }, { get: { cash: "abc" }, give: { pos: { [widget]: 1 } } }, { get: { pos: { [widget]: "1e3" } }, give: { cash: "1" } }, { get: null, give: null }, { get: { pos: { [widget]: [1] } }, give: { cash: "1" } }]) {
    const e = await fails(act(crowd[7], "offer", { to: crowd[8].playerId, ...junk }));
    assert.ok(e.status < 500, `${JSON.stringify(junk)} -> ${e.status}`);
  }
  av = await admin("settings", { tradeUi: "price" });
  assert.equal(av.room.tradeUi, "price");
}

for (const junk of [{ toString: 1 }, ["x"], null, 5, {}]) {
  await fails(call("state", { playerId: crowd[0].playerId, token: junk }), "auth", 401);
  await fails(call("admin/state", { token: junk }), "auth", 401);
  await fails(call("admin/auth", { password: junk }), "auth", 401);
  await fails(call("report", { ...crowd[0], target: junk }));
}
for (let i = 0; i < 40; i++) await fails(call("admin/auth", { password: `guess${i}` }), null);
assert.ok((await call("admin/auth", { password: "123" })).token, "wrong guesses never lock the host out");
{
  const sent1 = await act(crowd[4], "offer", { to: crowd[5].playerId, asset: widget, side: "sell", qty: 1, price: "5" });
  await call("cancel", { ...crowd[4], oid: sent1.offer });
  const rev = (await call("admin/state", { token })).rev;
  clock += 2000;
  for (let i = 0; i < 5; i++) await call("cancel", { ...crowd[4], oid: sent1.offer });
  for (let i = 0; i < 5; i++) await call("decline", { ...crowd[5], oid: sent1.offer });
  await fails(call("cancel", { ...crowd[6], oid: sent1.offer }), "gone");
  // (old closed requests being cleared out may account for a write or two; ten repeats must not be ten writes)
  assert.ok((await call("admin/state", { token })).rev - rev <= 2, "repeating a cancel does not rewrite the room");
}

try {
  fs.unlinkSync(process.env.KV_DATA_FILE);
} catch {}
console.log("api: all passed");
process.exit(0);
