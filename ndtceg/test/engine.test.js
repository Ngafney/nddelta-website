/** The engine: margin, credit, risk-reducing hedges, negative prices, scores. */
import { topHolders, bookRebate, newsLock, newAccount, newBooks, placeOrder, worstPoint, myOrders, rolePoints, dealRoles, accrue, auditRound, settle, scoreOf, marks } from "../shared/engine.js";
import { buildWorld, producedBbl } from "../shared/market.js";
import { rngFrom } from "../shared/rng.js";

let fails = 0;
const ok = (c, m) => (c ? 0 : (fails++, console.error("  ✗", m)));
const throws = (fn, code, m) => {
  try {
    fn();
    ok(false, `${m} (did not throw)`);
  } catch (e) {
    ok(e.code === code, `${m} (got ${e.code}: ${e.message})`);
  }
};

function world(scenario = "choppy") {
  const w = buildWorld("eng-1", { scenario, T: 300 });
  return w;
}
function mkState(w) {
  const now = 1_000_000;
  const round = { no: 1, id: "r", world: w, K: w.K, liveAt: now, endsAt: now + w.T * 1000, lastAccrueAt: now, negForced: false, books: newBooks(), accounts: {}, settleS: null };
  const state = { status: "live", round, seats: {}, seq: 1, nextOrderId: 1 };
  for (const [id, role] of [["P", "producer"], ["M", "mm"], ["A", "analyst"], ["A2", "analyst"]]) {
    round.accounts[id] = newAccount(id, role, w.s0, 0);
    state.seats[id] = { name: id };
  }
  return { state, round, now };
}

{
  const w = world();
  const { state, round, now } = mkState(w);
  for (const a of Object.values(round.accounts)) if (a.role !== "producer") ok(a.cash + a.pos.phys * w.s0 * 100 === 100_000_000, `${a.role} starts worth $1M`);
  const px0 = Math.round(w.s0 / 100) * 100;
  // Analyst: all-cash, can buy up to its worst case at the floor, no further.
  const A = round.accounts.A;
  const maxLots = Math.floor(A.cash / (w.s0 * 100));
  placeOrder(state, "M", "fut", "A", px0, 50, now);
  placeOrder(state, "M", "fut", "A", px0, 50, now);
  ok(true, "mm can show 100 lots on credit");
  throws(() => placeOrder(state, "A", "fut", "B", px0 + 2000, 50, now) && placeOrder(state, "A", "fut", "B", px0 + 2000, 50, now) && placeOrder(state, "A", "fut", "B", px0 + 2000, 50, now) && placeOrder(state, "A", "fut", "B", px0 + 2000, 50, now), "margin", `analyst capped near ${maxLots} lots resting`);
  // Producer is already hedge-able: selling futures always reduces risk.
  const P = round.accounts.P;
  placeOrder(state, "A2", "fut", "B", px0 - 100, 50, now);
  placeOrder(state, "P", "fut", "A", px0 - 100, 50, now);
  ok(P.pos.fut === -50, "producer hedges half");
  ok(auditRound(state).length === 0, `audit clean: ${auditRound(state).join("; ")}`);
  // Off tick, negative before unlock.
  throws(() => placeOrder(state, "A", "call", "B", 125, 1, now), "tick", "options trade in 50¢ steps");
  throws(() => placeOrder(state, "A", "fut", "B", -100, 1, now), "off-range", "no negative prices before the unlock");
  round.negForced = true;
  placeOrder(state, "A2", "fut", "B", -500, 1, now);
  ok(true, "negative bid accepted after the unlock");
  // After the floor moves, the unhedged producer is under water but may still hedge.
  const wp = worstPoint(round, 10, P.cash, P.pos, myOrders(round, "P"));
  ok(Number.isFinite(wp.min), "worst case computed over the extended range");
  placeOrder(state, "M", "fut", "B", px0 - 300, 20, now);
  placeOrder(state, "P", "fut", "A", px0 - 300, 20, now);
  ok(P.pos.fut === -70, "producer can still hedge after the floor drops");
  // MM rebates accrue on the clock.
  const M = round.accounts.M;
  for (const k of ["fut", "call", "put"]) {
    const base = k === "fut" ? px0 : 300;
    try {
      placeOrder(state, "M", k, "B", base - (k === "fut" ? 100 : 50) * 1, 5, now);
      placeOrder(state, "M", k, "A", base + (k === "fut" ? 100 : 50) * 0 + (k === "fut" ? 0 : 50), 5, now);
    } catch {}
  }
  accrue(state, now + 10_000, 1200);
  ok(M.rebateC > 0, `mm earned rebates (${M.rebateC}¢ in 10s)`);
  ok(P.pos.phys >= 20, "production meter ran");
  settle(state, w.path[w.T], now + w.T * 1000);
  ok(auditRound(state).length === 0, "audit clean after settle");
  const mk = marks(round, w.T, 1200);
  const sp = scoreOf(round, P, mk);
  ok(sp.scoreC === sp.hedge.execC - sp.riskC, "producer score = execution − bell penalty");
}

// Operators: benchmark scoring, production arriving, the bell mandate.
{
  // A falling round: selling forward early beats the average; doing nothing pays the penalty.
  let w;
  for (let i = 0; i < 50; i++) {
    w = buildWorld(`prod-fall-${i}`, { scenario: "pandemic", T: 300 });
    if (w.path[300] < w.s0 - 2000) break;
  }
  const now = 1_000_000;
  const round = { no: 1, id: "r", world: w, K: w.K, liveAt: now, endsAt: now + w.T * 1000, lastAccrueAt: now, negForced: false, impliedSdC: 1200, books: newBooks(), accounts: {}, settleS: null };
  const state = { status: "live", round, seats: { E: { name: "E" }, L: { name: "L" }, N: { name: "N" }, X: { name: "X" } }, seq: 1, nextOrderId: 1 };
  for (const id of ["E", "L", "N"]) round.accounts[id] = newAccount(id, "producer", w.s0, 0, { world: w });
  round.accounts.X = newAccount("X", "mm", w.s0, 0, { bot: true }); // deep-pocketed counterparty
  const E = round.accounts.E;
  ok(E.pos.phys === 20 && E.cash + 10_000 * w.s0 === 100_000_000, `operator opens with 2,000 bbl and is worth $1M against expected production (${E.pos.phys})`);
  const px0 = Math.round(w.s0 / 100) * 100;
  // E pre-hedges the whole expected 10,000 bbl at the open.
  for (let i = 0; i < 2; i++) placeOrder(state, "X", "fut", "B", px0 - 100, 50, now + 500);
  for (let i = 0; i < 2; i++) placeOrder(state, "E", "fut", "A", px0 - 100, 50, now + 500);
  ok(E.pos.fut === -100, "pre-hedging production that hasn't arrived is allowed (margin counts expected barrels)");
  for (let t = 1; t < 290; t++) accrue(state, now + t * 1000, 1200);
  // L hedges at the very end, after the crash.
  const late = Math.round(w.path[289] / 100) * 100;
  for (let i = 0; i < 2; i++) placeOrder(state, "X", "fut", "B", late, 50, now + 289_500);
  for (let i = 0; i < 2; i++) placeOrder(state, "L", "fut", "A", late, 50, now + 289_500);
  for (let t = 290; t <= w.T; t++) accrue(state, now + t * 1000, 1200);
  settle(state, w.path[w.T], now + w.T * 1000);
  const mk = marks(round, w.T, 1200);
  const sE = scoreOf(round, E, mk);
  const sL = scoreOf(round, round.accounts.L, mk);
  const sN = scoreOf(round, round.accounts.N, mk);
  ok(sE.hedge.producedBbl === producedBbl(w, w.T) && sE.hedge.producedBbl > 4000, `production arrived by truck (${sE.hedge.producedBbl} bbl)`);
  ok(sE.hedge.execC > 0, `early seller beats the average in a falling round (${sE.hedge.execC})`);
  ok(sL.hedge.execC < 0, `late seller loses to the average (${sL.hedge.execC})`);
  ok(sN.hedge.execC === 0 && sN.riskC > 0, `no hedge: no execution score, bell penalty ${sN.riskC}`);
  ok(sE.scoreC > sN.scoreC && sE.scoreC > sL.scoreC, "early hedger wins the role");
}

// Puts count through their delta.
{
  const w = buildWorld("prod-put", { scenario: "choppy", T: 300 });
  const { state, round, now } = mkState(w);
  round.impliedSdC = 1200;
  round.accounts.P = newAccount("P", "producer", w.s0, 0, { world: w });
  placeOrder(state, "M", "put", "A", 600, 20, now);
  placeOrder(state, "P", "put", "B", 600, 20, now);
  const h = round.accounts.P.hedge;
  ok(h.a2 > 600 && h.a2 < 1400, `20 near-the-money puts ≈ ${Math.round(h.a2)} bbl sold forward (by delta)`);
}

// Pro-rata rebates and the news lock.
{
  const w = buildWorld("prorata", { scenario: "choppy", T: 300 });
  const { state, round, now } = mkState(w);
  const px0 = Math.round(w.s0 / 100) * 100;
  placeOrder(state, "M", "fut", "B", px0 - 100, 10, now);
  placeOrder(state, "A", "fut", "B", px0 - 100, 10, now);
  placeOrder(state, "M", "fut", "A", px0, 10, now);
  const r = bookRebate(topHolders(round, "fut"), "fut", "M");
  ok(r.both && Math.abs(r.shareBid - 0.5) < 1e-9 && r.shareAsk === 1, `shares 50% bid / 100% ask (${r.shareBid}, ${r.shareAsk})`);
  ok(r.rateC === Math.round(3000 * 1.5), `rate = $30 × (0.5 + 1) = $45/s (got ${r.rateC})`);
  placeOrder(state, "M", "call", "B", 300, 3, now);
  ok(bookRebate(topHolders(round, "call"), "call", "M").rateC === 0, "under 5 lots earns nothing");
  const s1 = w.shocks[0];
  ok(newsLock(round, s1.t + 0.5) && !newsLock(round, s1.t + 6) && !newsLock(round, Math.max(0, s1.t - 1)) === !newsLock(round, Math.max(0, s1.t - 1)), "lock opens at the headline and clears after");
}

// Percentile points with ties.
{
  const p = rolePoints([
    { seatId: "a", role: "mm", scoreC: 10 },
    { seatId: "b", role: "mm", scoreC: 5 },
    { seatId: "c", role: "mm", scoreC: 5 },
    { seatId: "d", role: "mm", scoreC: 1 },
    { seatId: "e", role: "producer", scoreC: 1 },
  ]);
  ok(p.a.points === 100 && p.d.points === 0 && p.b.points === 50 && p.c.points === 50 && p.e.points === 100, `points ${JSON.stringify(p)}`);
}

// Dealing: balanced, and rotates over rounds.
{
  const seats = Array.from({ length: 31 }, (_, i) => `s${i}`);
  const hist = {};
  const mix = { producer: 1, mm: 1, analyst: 1 };
  for (let r = 0; r < 3; r++) {
    const d = dealRoles(seats, hist, mix, rngFrom(`deal${r}`));
    const c = { producer: 0, mm: 0, analyst: 0 };
    for (const s of seats) {
      c[d[s]]++;
      (hist[s] ??= {})[d[s]] = (hist[s][d[s]] ?? 0) + 1;
    }
    ok(Math.max(...Object.values(c)) - Math.min(...Object.values(c)) <= 1, `round ${r} balanced ${JSON.stringify(c)}`);
  }
  const allThree = seats.filter((s) => Object.keys(hist[s]).length === 3).length;
  ok(allThree === 30, `after 3 rounds every seat but one played all three roles (${allThree}/31)`);
}

console.log(fails ? `\n${fails} FAILURE(S)` : "engine: all good");
process.exit(fails ? 1 : 0);
