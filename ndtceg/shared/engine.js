/**
 * The matching engine, the margin rule, the role bookkeeping and the scores.
 * Pure functions over the plain market document — no I/O, no clock of its
 * own — so the server runs them inside a compare-and-swap transaction and the
 * tests can hammer them directly.
 *
 * Ported from week 6 (price-time priority, self-trade prevention, plan-then-
 * apply so the margin check and the book can never disagree), with these
 * changes:
 *
 *   - ACCOUNTS ARE SEATS. A seat is one person or a team; everyone on it
 *     trades one shared account. Orders, positions and scores are per seat.
 *   - PRICES ARE CENTS on a per-book tick (crude $1, options 50¢), and can be
 *     negative in the crude book once negative prices are enabled.
 *   - A FOURTH POSITION, `phys`: physical barrels (in 100-bbl lots) that settle
 *     at spot like a long future but cannot be traded. The producer holds 100
 *     of them; the market maker 20.
 *
 * ── The margin rule ──────────────────────────────────────────────────────
 * Settlement S lies in [floor, cap]: [$0, $200] until negative prices are on,
 * [−$60, $200] after. A seat's wealth at S is
 *
 *   W(S) = cash + Σ_k pos_k · pay_k(S) · 100 − Σ_resting reserve(o, S)
 *
 * (reserve as in week 6: what a resting order would lose if it filled and S
 * landed there). W is piecewise linear in S with kinks only at K and at each
 * order's break-even, so its minimum over [floor, cap] is found exactly by
 * checking those points and the two ends.
 *
 * An order is accepted if, on the state it would leave behind,
 *     min W ≥ −credit          (the market maker's credit line; 0 for others)
 * OR  min W does not fall      (it reduces risk — a producer whose unhedged
 *                               barrels are under water after the floor moves
 *                               must still be allowed to hedge).
 *
 * Unlike week 6 this is NOT a no-bankruptcy guarantee: when the exchange
 * moves the floor to −$60, everybody's worst case gets worse at once, and a
 * seat holding barrels it never hedged can genuinely end below zero. That is
 * the lesson of April 2020, and it is on purpose.
 */

import { BOOK_ORDER, POS_KEYS, BOOKS, PRICE, ROLES, SCORING, LIMITS, STARTING_VALUE_C, BBL_PER_CONTRACT, PRODUCTION } from "./rules.js";
import { bachelier, remainingSd, negAt, producedBbl, expectedRemainingBbl, twapC } from "./market.js";

export class EngineError extends Error {
  constructor(message, code = "rejected") {
    super(message);
    this.code = code;
    this.status = 400;
  }
}

const MULT = BBL_PER_CONTRACT; // cents of cash per cent of price, per contract
const pos0 = (v) => (v > 0 ? v : 0);
export const zeroPos = () => Object.fromEntries(POS_KEYS.map((k) => [k, 0]));

export function payoff(k, S, K) {
  if (k === "fut" || k === "phys") return S;
  if (k === "call") return pos0(S - K);
  if (k === "put") return pos0(K - S);
  return 0;
}

/* ── the clock of a round ─────────────────────────────────────────────── */

/** Seconds into the live round (0 … T), fractional. */
export function elapsed(round, now) {
  if (!round?.liveAt) return 0;
  return Math.max(0, Math.min(round.world.T, (now - round.liveAt) / 1000));
}

export function spotAt(round, t) {
  const w = round.world;
  return w.path[Math.max(0, Math.min(w.T, Math.floor(t)))];
}

export function negOn(round, t) {
  return negAt(round.world, Math.floor(t), !!round.negForced);
}

export function priceRange(round, t) {
  return { floor: negOn(round, t) ? PRICE.negFloorC : PRICE.floorC, cap: PRICE.capC };
}

/** Where each book may be quoted right now. */
export function orderBounds(round, k, t) {
  const { floor, cap } = priceRange(round, t);
  const K = round.K;
  if (k === "fut") return { min: floor, max: cap };
  if (k === "call") return { min: 0, max: cap - K };
  return { min: 0, max: K - floor };
}

/** Public marks: crude at spot, options at their Bachelier theo. */
export function marks(round, t, impliedSdC) {
  const S = spotAt(round, t);
  const sd = remainingSd(impliedSdC, t, round.world.T);
  const b = bachelier(S, round.K, sd);
  return { fut: S, phys: S, call: b.call, put: b.put, dCall: b.dCall, dPut: b.dPut, sd, t };
}

/* ── accounts ─────────────────────────────────────────────────────────── */

/**
 * A seat's kit for a role, worth STARTING_VALUE at spot `spotC`: barrels
 * first, the rest in cash.
 */
export function newAccount(seatId, role, spotC, tSec, { bot = false, world = null } = {}) {
  const r = ROLES[role];
  const pos = zeroPos();
  let cash;
  let credit = 0;
  if (bot) {
    cash = 100_000_000_000;
    credit = 1e15;
  } else if (role === "producer") {
    // The field's production so far is in the tank; the rest arrives by truck.
    // Cash is set against EXPECTED production, so the kit is worth $1M at spot.
    pos.phys = world ? Math.round(producedBbl(world, tSec) / MULT) : Math.round(PRODUCTION.startBbl / MULT);
    cash = STARTING_VALUE_C - PRODUCTION.expectedBbl * spotC;
    credit = r.creditC;
  } else {
    pos.phys = Math.round(r.physBbl / MULT);
    cash = STARTING_VALUE_C - pos.phys * spotC * MULT;
    credit = r.creditC;
  }
  return {
    seatId,
    role: bot ? "bot" : role,
    bot,
    cash,
    startCash: cash,
    startC: bot ? cash : STARTING_VALUE_C,
    creditC: credit,
    pos,
    rebateC: 0,
    rebateSec: { one: 0, both: 0 },
    takeLots: 0,
    takeBonusC: 0,
    riskInt: 0,
    riskT: 0,
    luckC: 0,
    // producer hedge book: Σ soldEq·spot, Σ soldEq (bbl), Σ (theo − px)·q·100
    hedge: { a1: 0, a2: 0, a3: 0 },
    joinedT: tSec,
    fills: [],
    volume: 0,
  };
}

/* ── worst case ───────────────────────────────────────────────────────── */

function reserveAt(o, S, K) {
  const pay = payoff(o.mkt, S, K);
  return (o.side === "B" ? pos0(o.px - pay) : pos0(pay - o.px)) * o.qty * MULT;
}

/** The S values where W can bottom out: the ends, K, and each order's break-even. */
function candidates(floor, cap, K, orders) {
  const c = new Set([floor, cap]);
  if (K > floor && K < cap) c.add(K);
  for (const o of orders) {
    const s = o.mkt === "fut" ? o.px : o.mkt === "call" ? K + o.px : K - o.px;
    if (s > floor && s < cap) c.add(s);
  }
  return c;
}

export function worstPoint(round, t, cash, pos, orders) {
  const { floor, cap } = priceRange(round, t);
  const K = round.K;
  let min = Infinity;
  let at = floor;
  for (const S of candidates(floor, cap, K, orders)) {
    let w = cash;
    for (const k of POS_KEYS) if (pos[k]) w += pos[k] * payoff(k, S, K) * MULT;
    for (const o of orders) w -= reserveAt(o, S, K);
    if (w < min) {
      min = w;
      at = S;
    }
  }
  return { min, at };
}

export function myOrders(round, sid) {
  const out = [];
  for (const k of BOOK_ORDER) for (const o of round.books[k].orders) if (o.sid === sid) out.push(o);
  return out;
}

/**
 * The position the margin rule sees. A producer's barrels still to come are
 * counted at their expected size, so pre-hedging next hour's production is a
 * hedge, not a naked short.
 */
export function marginPos(round, t, acct) {
  if (acct.role !== "producer") return acct.pos;
  return { ...acct.pos, phys: acct.pos.phys + expectedRemainingBbl(round.world, t) / MULT };
}

/** Headroom: how far the worst case sits above the seat's limit. */
export function powers(round, t, acct) {
  const w = worstPoint(round, t, acct.cash, marginPos(round, t, acct), myOrders(round, acct.seatId));
  return { worstC: w.min, worstS: w.at, freeC: w.min + acct.creditC };
}

/* ── books ────────────────────────────────────────────────────────────── */

export function newBooks() {
  return Object.fromEntries(BOOK_ORDER.map((k) => [k, { key: k, orders: [], last: null, tape: [], volume: 0 }]));
}

function planMatch(book, sid, side, px, qty) {
  const steps = [];
  const done = new Set();
  const took = new Map();
  const rest = (o) => o.qty - (took.get(o.id) ?? 0);
  let left = qty;
  let fills = 0;
  for (let guard = 0; left > 0 && guard < 5000; guard++) {
    let best = null;
    for (const o of book.orders) {
      if (done.has(o.id)) continue;
      if (side === "B") {
        if (o.side !== "A" || o.px > px) continue;
        if (!best || o.px < best.px || (o.px === best.px && o.seq < best.seq)) best = o;
      } else {
        if (o.side !== "B" || o.px < px) continue;
        if (!best || o.px > best.px || (o.px === best.px && o.seq < best.seq)) best = o;
      }
    }
    if (!best) break;
    if (best.sid === sid) {
      steps.push({ kill: best.id });
      done.add(best.id);
      continue;
    }
    const n = Math.min(left, rest(best));
    steps.push({ id: best.id, px: best.px, qty: n });
    took.set(best.id, (took.get(best.id) ?? 0) + n);
    left -= n;
    fills++;
    if (rest(best) <= 0) done.add(best.id);
  }
  return { steps, left, fills };
}

function portfolioAfter(round, t, acct, mkt, side, px, plan, restQty) {
  const dir = side === "B" ? 1 : -1;
  const killed = new Set(plan.steps.filter((s) => s.kill != null).map((s) => s.kill));
  let cash = acct.cash;
  const pos = { ...marginPos(round, t, acct) };
  for (const st of plan.steps) {
    if (st.kill != null) continue;
    cash -= dir * st.px * st.qty * MULT;
    pos[mkt] += dir * st.qty;
  }
  const orders = myOrders(round, acct.seatId).filter((o) => !killed.has(o.id));
  if (restQty > 0) orders.push({ mkt, side, px, qty: restQty });
  return { cash, pos, orders };
}

function wAt(S, K, p) {
  let w = p.cash;
  for (const k of POS_KEYS) if (p.pos[k]) w += p.pos[k] * payoff(k, S, K) * MULT;
  for (const o of p.orders) w -= reserveAt(o, S, K);
  return w;
}

/**
 * The margin rule, checked at every settlement price where W can kink:
 * after the order, W(S) must stay ≥ −credit — or, where the seat was
 * already past its limit at that S, must not get any worse there. (A rule on
 * the global minimum alone let a seat underwater at $0 pile on risk at $160.)
 * Returns null when fine, else the worst breach { S, shortC }.
 */
function marginBreach(round, t, acct, before, after) {
  const { floor, cap } = priceRange(round, t);
  const K = round.K;
  const pts = new Set([...candidates(floor, cap, K, before.orders), ...candidates(floor, cap, K, after.orders)]);
  let worst = null;
  for (const S of pts) {
    const need = Math.min(wAt(S, K, before), -acct.creditC);
    const short = need - wAt(S, K, after);
    if (short > 0 && (!worst || short > worst.shortC)) worst = { S, shortC: short };
  }
  return worst;
}

function removeOrder(book, id) {
  const i = book.orders.findIndex((o) => o.id === id);
  if (i >= 0) book.orders.splice(i, 1);
}

function pushFill(acct, f) {
  acct.fills.push(f);
  if (acct.fills.length > LIMITS.fillsKept) acct.fills.splice(0, acct.fills.length - LIMITS.fillsKept);
}

function execute(state, round, book, takerSid, takerSide, maker, qty, px, now, by) {
  const accts = round.accounts;
  const buyer = takerSide === "B" ? accts[takerSid] : accts[maker.sid];
  const seller = takerSide === "B" ? accts[maker.sid] : accts[takerSid];
  const cashC = px * qty * MULT;
  // How much of this trade OPENS risk for the taker (for the analyst bonus).
  const takerAcct = accts[takerSid];
  const held0 = takerAcct.pos[book.key] ?? 0;
  const dirT = takerSide === "B" ? 1 : -1;
  const opening = Math.max(0, Math.abs(held0 + dirT * qty) - Math.abs(held0));
  buyer.cash -= cashC;
  buyer.pos[book.key] += qty;
  seller.cash += cashC;
  seller.pos[book.key] -= qty;
  buyer.volume += qty;
  seller.volume += qty;

  for (const [a, q] of [
    [buyer, qty],
    [seller, -qty],
  ]) {
    if (a.role !== "producer") continue;
    const mk = marks(round, elapsed(round, now), round.impliedSdC ?? 1200);
    const delta = book.key === "fut" ? 1 : book.key === "call" ? mk.dCall : mk.dPut;
    const theo = book.key === "fut" ? mk.fut : mk[book.key];
    const soldEq = -q * delta * MULT; // barrels of exposure this trade sold forward
    a.hedge ??= { a1: 0, a2: 0, a3: 0 };
    a.hedge.a1 += soldEq * mk.fut;
    a.hedge.a2 += soldEq;
    // Credit per fill is capped so a friend's absurd price can't be farmed.
    const capEdge = book.key === "fut" ? 200 : Math.max(100, Math.round(0.25 * theo));
    const edge = Math.sign(q) * (theo - px);
    a.hedge.a3 += Math.min(capEdge, edge) * Math.abs(q) * MULT;
  }

  const taker = accts[takerSid];
  if (taker.role === "analyst") {
    // Only takes that build a position count, and never more than 3× the
    // biggest book you've actually carried — washing in and out pays nothing.
    taker.takeLots += opening;
    let gross = 0;
    for (const k of BOOK_ORDER) gross += Math.abs(taker.pos[k] ?? 0);
    taker.peakLots = Math.max(taker.peakLots ?? 0, gross);
    const lots = Math.min(taker.takeLots, 3 * taker.peakLots);
    taker.takeBonusC = Math.min(SCORING.analystTakeCapC, lots * SCORING.analystTakeC);
  }

  book.last = px;
  book.volume += qty;
  const s = state.seq++;
  book.tape.unshift({ s, px, qty, ts: now, aggr: takerSide });
  if (book.tape.length > LIMITS.tapeLength) book.tape.length = LIMITS.tapeLength;
  const name = (sid) => state.seats[sid]?.name ?? (sid === "house" ? "HOUSE" : sid);
  pushFill(buyer, { s, mkt: book.key, side: "B", px, qty, ts: now, taker: takerSide === "B", cp: name(seller.seatId), by: takerSide === "B" ? by : maker.by });
  pushFill(seller, { s, mkt: book.key, side: "A", px, qty, ts: now, taker: takerSide === "A", cp: name(buyer.seatId), by: takerSide === "A" ? by : maker.by });
  return { s, px, qty };
}

/**
 * Place a limit order. Crosses at the resting side's prices, rests the rest.
 * `ioc` drops any remainder instead of resting it (the bots' market orders).
 * If only the resting remainder breaks the margin rule, the crossing part
 * trades and the rest is dropped.
 */
export function placeOrder(state, sid, mkt, side, px, qty, now, { ioc = false, by = null } = {}) {
  const round = state.round;
  if (!round || state.status !== "live") throw new EngineError("the market is closed", "closed");
  const acct = round.accounts[sid];
  if (!acct) throw new EngineError("your seat has no account this round — wait for the next deal", "no-account");
  const book = round.books[mkt];
  if (!book) throw new EngineError("no such book", "no-book");
  if (side !== "B" && side !== "A") throw new EngineError("bad side");
  const t = elapsed(round, now);
  const tick = BOOKS[mkt].tickC;
  const lim = orderBounds(round, mkt, t);
  if (!Number.isInteger(px) || px % tick !== 0) throw new EngineError(`${BOOKS[mkt].name} trades in ${tick}¢ steps`, "tick");
  if (px < lim.min || px > lim.max) {
    throw new EngineError(px < 0 && lim.min >= 0 ? "negative prices are not enabled (yet)" : `price must be between ${dollars(lim.min)} and ${dollars(lim.max)}`, "off-range");
  }
  if (!acct.bot) {
    const fair = marks(round, t, round.impliedSdC ?? 1200)[mkt];
    const band = mkt === "fut" ? 500 : Math.max(100, Math.round(0.3 * fair));
    if (side === "B" && px > fair + band) throw new EngineError(`that bid is way over fair value — bids can be at most ${dollars(band)} above ${mkt === "fut" ? "spot" : "theo"}`, "off-band");
    if (side === "A" && px < fair - band) throw new EngineError(`that offer is way under fair value — offers can be at most ${dollars(band)} below ${mkt === "fut" ? "spot" : "theo"}`, "off-band");
  }
  if (!Number.isInteger(qty) || qty < 1 || qty > (acct.bot ? 500 : LIMITS.maxLotsPerOrder)) {
    throw new EngineError(`size must be 1 to ${LIMITS.maxLotsPerOrder} lots`);
  }
  let plan = planMatch(book, sid, side, px, qty);
  let planned = qty;
  let restQty = ioc ? 0 : plan.left;
  let dropped = ioc ? plan.left : 0;
  if (!acct.bot) {
    const before = { cash: acct.cash, pos: marginPos(round, t, acct), orders: myOrders(round, sid) };
    const breach = (pl, rq) => marginBreach(round, t, acct, before, portfolioAfter(round, t, acct, mkt, side, px, pl, rq));
    const b = breach(plan, restQty);
    if (b) {
      // Closing is always allowed: buying back what you're short (or selling
      // what you're long), net of closing orders already resting, at a sane
      // price — so it can't be used to hand cash to a friend.
      const held = acct.pos[mkt] ?? 0;
      const restingSame = before.orders.filter((o) => o.mkt === mkt && o.side === side).reduce((n, o) => n + o.qty, 0);
      const closable = Math.max(0, (side === "B" ? -held : held) - restingSame);
      const fair = marks(round, t, round.impliedSdC ?? 1200)[mkt];
      const tol = mkt === "fut" ? 300 : Math.max(100, Math.round(0.25 * fair));
      const sane = side === "B" ? px <= fair + tol : px >= fair - tol;
      if (restQty > 0 && plan.fills > 0 && !breach(plan, 0)) {
        dropped = restQty;
        restQty = 0;
      } else if (closable > 0 && sane) {
        if (qty > closable) {
          plan = planMatch(book, sid, side, px, closable);
          planned = closable;
          restQty = ioc ? 0 : plan.left;
          dropped = (ioc ? plan.left : 0) + (qty - closable);
        }
      } else {
        throw new EngineError(
          `not enough margin — if oil settled at ${dollars(b.S)}, this order would leave you ${money(b.shortC)} past your limit. Close positions or cancel resting orders first.`,
          "margin"
        );
      }
    }
  }
  // Order-count limits only matter for what would rest; the crossing part still trades.
  if (restQty > 0) {
    let open = 0;
    for (const k of BOOK_ORDER) open += round.books[k].orders.length;
    const full = open >= LIMITS.maxOpenOrders;
    const many = !acct.bot && myOrders(round, sid).length >= LIMITS.maxOrdersPerSeat;
    if (full || many) {
      if (plan.fills === 0) {
        if (full) throw new EngineError("the book is full", "book-full");
        throw new EngineError(`you already have ${LIMITS.maxOrdersPerSeat} resting orders — cancel some first`, "too-many");
      }
      dropped += restQty;
      restQty = 0;
    }
  }

  const trades = [];
  for (const st of plan.steps) {
    if (st.kill != null) {
      removeOrder(book, st.kill);
      continue;
    }
    const maker = book.orders.find((o) => o.id === st.id);
    trades.push(execute(state, round, book, sid, side, maker, st.qty, st.px, now, by));
    maker.qty -= st.qty;
    if (maker.qty <= 0) removeOrder(book, maker.id);
  }
  let resting = null;
  if (restQty > 0) {
    resting = { id: state.nextOrderId++, sid, mkt, side, px, qty: restQty, ts: now, seq: state.seq++, by };
    book.orders.push(resting);
  }
  return { trades, resting, filled: planned - plan.left, canceled: dropped, selfCanceled: plan.steps.filter((st) => st.kill != null).length };
}

export function cancelOrder(round, sid, id) {
  for (const k of BOOK_ORDER) {
    const book = round.books[k];
    const o = book.orders.find((x) => x.id === id);
    if (!o) continue;
    if (o.sid !== sid) throw new EngineError("not your order", "not-yours");
    removeOrder(book, id);
    return { canceled: 1, qty: o.qty };
  }
  throw new EngineError("that order is already gone", "gone");
}

export function cancelLevel(round, sid, mkt, side, px) {
  const book = round.books[mkt];
  if (!book) throw new EngineError("no such book", "no-book");
  let n = 0;
  let qty = 0;
  book.orders = book.orders.filter((o) => {
    if (o.sid === sid && o.side === side && o.px === px) {
      n++;
      qty += o.qty;
      return false;
    }
    return true;
  });
  if (!n) throw new EngineError("nothing of yours resting there", "gone");
  return { canceled: n, qty };
}

export function cancelAll(round, sid, mkt = null) {
  let canceled = 0;
  let qty = 0;
  for (const k of BOOK_ORDER) {
    if (mkt && k !== mkt) continue;
    const book = round.books[k];
    book.orders = book.orders.filter((o) => {
      if (o.sid !== sid) return true;
      canceled++;
      qty += o.qty;
      return false;
    });
  }
  return { canceled, qty };
}

/* ── book views ───────────────────────────────────────────────────────── */

export function bestBid(round, k) {
  let b = null;
  for (const o of round.books[k].orders) if (o.side === "B" && (b === null || o.px > b)) b = o.px;
  return b;
}
export function bestAsk(round, k) {
  let a = null;
  for (const o of round.books[k].orders) if (o.side === "A" && (a === null || o.px < a)) a = o.px;
  return a;
}

export function bookLevels(round, k, sid) {
  const bids = new Map();
  const asks = new Map();
  for (const o of round.books[k].orders) {
    const m = o.side === "B" ? bids : asks;
    const cur = m.get(o.px) ?? { px: o.px, qty: 0, mine: 0 };
    cur.qty += o.qty;
    if (o.sid === sid) cur.mine += o.qty;
    m.set(o.px, cur);
  }
  return { bids: [...bids.values()].sort((a, b) => b.px - a.px), asks: [...asks.values()].sort((a, b) => a.px - b.px) };
}

/* ── the meters that run on the clock ─────────────────────────────────── */

/**
 * Who is at the top of each book, and how much of it they are. For each side:
 * every seat's lots at the best price, the total at that price (house bots
 * included), and which seats qualify (≥ mmMinLots).
 */
export function topHolders(round, k) {
  const out = { bid: bestBid(round, k), ask: bestAsk(round, k), B: { lots: new Map(), total: 0 }, A: { lots: new Map(), total: 0 } };
  for (const side of ["B", "A"]) {
    const best = side === "B" ? out.bid : out.ask;
    if (best == null) continue;
    // A $0 option bid can never lose: it doesn't count as making a market.
    if (side === "B" && k !== "fut" && best <= 0) continue;
    for (const o of round.books[k].orders) {
      if (o.side !== side || o.px !== best) continue;
      out[side].lots.set(o.sid, (out[side].lots.get(o.sid) ?? 0) + o.qty);
      out[side].total += o.qty;
    }
  }
  return out;
}

/**
 * Pro-rata quoting rebate for one seat in one book, per second: on each side
 * where it has ≥ mmMinLots at the best price, it earns its SHARE of the lots
 * resting there. Both sides inside the max width pays bothC/2 per side, one
 * side pays oneC. Show 50 of the 100 lots on the bid and you get half.
 */
export function bookRebate(h, k, sid) {
  const share = (side) => {
    const n = h[side].lots.get(sid) ?? 0;
    return n >= SCORING.mmMinLots && h[side].total > 0 ? n / h[side].total : 0;
  };
  const sb = share("B");
  const sa = share("A");
  const tight = h.bid != null && h.ask != null && h.ask - h.bid <= SCORING.mmMaxWidthC[k];
  const both = sb > 0 && sa > 0 && tight;
  const perSide = both ? SCORING.mmBothSideC / 2 : SCORING.mmOneSideC;
  return { bid: sb > 0, ask: sa > 0, shareBid: sb, shareAsk: sa, both, tight, rateC: Math.round(perSide * (sb + sa)) };
}

/** What one seat is earning per second from quoting, book by book. */
export function quoteStatus(round, sid) {
  const out = {};
  let rate = 0;
  for (const k of BOOK_ORDER) {
    out[k] = bookRebate(topHolders(round, k), k, sid);
    rate += out[k].rateC;
  }
  return { books: out, rateC: rate };
}

/** Net barrels of exposure: physical + futures + option deltas. */
export function deltaBbl(acct, mk) {
  return Math.round((acct.pos.phys + acct.pos.fut + acct.pos.call * mk.dCall + acct.pos.put * mk.dPut) * MULT);
}

/**
 * Bring the meters up to `now`: MM rebates for the quotes that were resting
 * since the last write, and the producer's integral of |delta|. The book is
 * constant between writes, so this is exact for the rebates; the producer's
 * option deltas are sampled at the start of the interval.
 */
export function accrue(state, now, impliedSdC) {
  const round = state.round;
  if (!round || state.status !== "live") return;
  const last = round.lastAccrueAt ?? round.liveAt;
  const until = Math.min(now, round.endsAt);
  const dt = (until - last) / 1000;
  if (dt <= 0) return;
  const mk = marks(round, elapsed(round, last), impliedSdC);
  const dS = spotAt(round, elapsed(round, until)) - spotAt(round, elapsed(round, last));
  const holders = Object.fromEntries(BOOK_ORDER.map((k) => [k, topHolders(round, k)]));
  for (const acct of Object.values(round.accounts)) {
    if (acct.role === "mm") {
      for (const k of BOOK_ORDER) {
        const r = bookRebate(holders[k], k, acct.seatId);
        if (!r.rateC) continue;
        acct.rebateC += Math.round(r.rateC * dt);
        acct.rebateSec[r.both ? "both" : "one"] += dt;
      }
    } else if (acct.role === "producer") {
      // How far outside the hedge band this seat sat over the interval
      // (measured against the oil in its tank at the start of it) …
      const out = bandOutside(acct, mk);
      acct.bandInt = (acct.bandInt ?? 0) + out * dt;
      acct.bandT = (acct.bandT ?? 0) + dt;
      if (out === 0) acct.inBandT = (acct.inBandT ?? 0) + dt;
      // … then the trucks that rolled in since the last write.
      if (round.world.prod) acct.pos.phys = Math.round(producedBbl(round.world, elapsed(round, until)) / MULT);
    }
  }
  round.lastAccrueAt = until;
}

/**
 * Barrels of exposure outside the hedge band: net delta (tank + futures +
 * option deltas) beyond ±producerBand of the oil actually in the tank.
 */
export function bandOutside(acct, mk) {
  const produced = acct.pos.phys * MULT;
  const net = deltaBbl(acct, mk);
  return Math.max(0, Math.abs(net) - SCORING.producerBand * produced);
}

/* ── the news lock ────────────────────────────────────────────────────── */

/**
 * When a headline lands, market makers are the last to react: their desk is
 * locked for the headline's on-screen time plus mmNewsLagSec. Orders and
 * cancels from a market maker are refused until then, so whoever reads the
 * news first can trade against the quotes they left resting. That is the
 * adverse-selection risk every real market maker prices into its spread.
 */
export function newsLock(round, t) {
  let until = 0;
  let head = null;
  for (const s of [...round.world.shocks, ...(round.world.manual ?? [])]) {
    if (s.t > t) continue;
    const end = s.t + (s.unlockNeg ? 3.6 : s.sev >= 3 ? 3 : 2.2) + SCORING.mmNewsLagSec;
    if (end > until) {
      until = end;
      head = s.head;
    }
  }
  return t < until ? { until, left: until - t, head } : null;
}

/* ── settlement and scores ────────────────────────────────────────────── */

export function settle(state, S, now) {
  const round = state.round;
  for (const k of BOOK_ORDER) round.books[k].orders = [];
  for (const acct of Object.values(round.accounts)) {
    // Net exposure at the bell, options at intrinsic delta (ITM put −1, ITM call +1).
    acct.bellDelta = (acct.pos.phys + acct.pos.fut + acct.pos.call * (S > round.K ? 1 : 0) - acct.pos.put * (S < round.K ? 1 : 0)) * MULT;
    acct.settledPos = { ...acct.pos };
    for (const k of POS_KEYS) acct.cash += acct.pos[k] * payoff(k, S, round.K) * MULT;
    acct.pos = zeroPos();
  }
  round.settleS = S;
  round.settledAt = now;
  state.status = "settled";
}

/** Value at marks (cash once settled). */
export function valueC(round, acct, mk) {
  if (round.settleS != null) return acct.cash;
  let v = acct.cash;
  for (const k of POS_KEYS) v += acct.pos[k] * mk[k] * MULT;
  return Math.round(v);
}

/** One seat's score for the round so far, broken down. */
export function scoreOf(round, acct, mk) {
  const value = valueC(round, acct, mk);
  const pnl = value - acct.startC;
  let bonus = 0;
  let risk = 0;
  let avgDelta = 0;
  let luck = 0;
  if (acct.role === "mm") bonus = acct.rebateC;
  if (acct.role === "analyst") bonus = acct.takeBonusC;
  let hedge = null;
  if (acct.role === "producer") {
    // Two parts, neither of which depends on which way oil went:
    //  1. EXECUTION — every fill scored against fair value at the moment it
    //     traded (spot for crude, theo for options): sell above fair, gain;
    //     dump into the bid, pay the spread.
    //  2. HEDGE BAND — every second, the barrels sitting outside 90–110%
    //     hedged against the oil in the tank cost a penalty; averaged over
    //     the round, × producerPenaltyC per barrel. Trucks keep arriving, so
    //     staying in the band means hedging as the oil comes in.
    const h = acct.hedge ?? { a1: 0, a2: 0, a3: 0 };
    const exec = Math.round(h.a3);
    const span = Math.max(1, (round.world.T ?? 1) - (acct.joinedT ?? 0));
    const avgOutside = (acct.bandInt ?? 0) / span;
    risk = Math.round(avgOutside * SCORING.producerPenaltyC);
    const settled = round.settleS != null;
    const produced = ((settled ? acct.settledPos?.phys : acct.pos.phys) ?? 0) * MULT;
    const net = settled ? acct.bellDelta ?? 0 : deltaBbl(acct, mk);
    const outsideNow = Math.max(0, Math.abs(net) - SCORING.producerBand * produced);
    hedge = {
      soldBbl: Math.round(h.a2),
      execC: exec,
      edgePerBblC: h.a2 ? Math.round((h.a3 / h.a2) * 100) / 100 : null,
      producedBbl: produced,
      netBbl: Math.round(net),
      hedgedPct: produced ? Math.round((1 - net / produced) * 100) : 0,
      outsideBbl: Math.round(outsideNow),
      avgOutsideBbl: Math.round(avgOutside),
      inBandPct: acct.bandT ? Math.round(((acct.inBandT ?? 0) / acct.bandT) * 100) : 0,
    };
    return { valueC: value, pnlC: pnl, bonusC: 0, riskC: risk, luckC: 0, avgDelta: Math.round(avgOutside), hedge, scoreC: exec - risk };
  }
  return { valueC: value, pnlC: pnl, bonusC: bonus, riskC: risk, luckC: luck, avgDelta: Math.round(avgDelta), scoreC: pnl - luck + bonus - risk };
}

/**
 * Points by percentile within each role: the best seat in a role gets 100,
 * the worst 0, evenly between; ties share the average. A role with one seat
 * gives it 100 — it beat everybody it was compared with.
 */
export function rolePoints(rows) {
  const byRole = {};
  for (const r of rows) (byRole[r.role] ??= []).push(r);
  const out = {};
  for (const list of Object.values(byRole)) {
    // Seats that never traded get 0 and rank last: sitting out is not a strategy.
    const idle = list.filter((r) => r.volume === 0);
    const active = list.filter((r) => r.volume !== 0);
    const sorted = [...active].sort((a, b) => b.scoreC - a.scoreC);
    const n = sorted.length;
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && sorted[j + 1].scoreC === sorted[i].scoreC) j++;
      const avgRank = (i + j) / 2;
      const pts = n === 1 ? SCORING.maxPoints : Math.round((SCORING.maxPoints * (n - 1 - avgRank)) / (n - 1));
      for (let k = i; k <= j; k++) out[sorted[k].seatId] = { points: pts, rank: i + 1, of: list.length };
      i = j + 1;
    }
    for (const r of idle) out[r.seatId] = { points: 0, rank: list.length, of: list.length, idle: true };
  }
  return out;
}

/* ── dealing roles ────────────────────────────────────────────────────── */

/**
 * Deal roles to seats. Targets come from the mix weights (largest remainder),
 * then each role in turn — scarcest first — goes to the seats that have
 * played it least, ties broken at random. Over a session everyone gets a
 * spread of roles, but no one can predict theirs.
 */
export function dealRoles(seatIds, history, mix, rand) {
  const roles = Object.keys(mix).filter((r) => mix[r] > 0 && ROLES[r]);
  const n = seatIds.length;
  const total = roles.reduce((s, r) => s + mix[r], 0) || 1;
  const raw = roles.map((r) => ({ r, q: (mix[r] / total) * n }));
  const target = Object.fromEntries(raw.map(({ r, q }) => [r, Math.floor(q)]));
  let left = n - Object.values(target).reduce((a, b) => a + b, 0);
  for (const { r } of [...raw].sort((a, b) => (b.q % 1) - (a.q % 1) || rand() - 0.5)) {
    if (left <= 0) break;
    target[r]++;
    left--;
  }
  // Random deal to the targets, then swap pairs while a swap lowers the total
  // number of repeats (cost = times the seat has already played that role).
  const slots = [];
  for (const r of roles) for (let i = 0; i < target[r]; i++) slots.push(r);
  const order = seatIds.map((s) => [s, rand()]).sort((a, b) => a[1] - b[1]).map(([s]) => s);
  const out = {};
  order.forEach((s, i) => (out[s] = slots[i] ?? roles[0]));
  const cost = (s, r) => (history[s]?.[r] ?? 0) * 10 + (history[s]?.last === r ? 5 : 0);
  for (let pass = 0; pass < 30; pass++) {
    let improved = false;
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const a = order[i];
        const b = order[j];
        if (out[a] === out[b]) continue;
        if (cost(a, out[b]) + cost(b, out[a]) < cost(a, out[a]) + cost(b, out[b])) {
          [out[a], out[b]] = [out[b], out[a]];
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return out;
}

/* ── formatting and audit ─────────────────────────────────────────────── */

export function dollars(c) {
  const neg = c < 0;
  return `${neg ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;
}
export function money(c) {
  const neg = c < 0;
  return `${neg ? "−" : ""}$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
}

export function auditRound(state) {
  const round = state.round;
  const problems = [];
  if (!round) return problems;
  for (const k of [...BOOK_ORDER, "phys"]) {
    if (k === "phys") continue;
    let n = 0;
    for (const a of Object.values(round.accounts)) n += (round.settleS != null ? a.settledPos?.[k] : a.pos[k]) ?? 0;
    if (n !== 0) problems.push(`${k}: open interest nets to ${n}, not zero`);
  }
  if (round.settleS == null) {
    let cash = 0;
    let start = 0;
    for (const a of Object.values(round.accounts)) {
      cash += a.cash;
      start += a.startCash;
    }
    if (cash !== start) problems.push(`cash does not reconcile: ${cash} vs ${start}`);
  }
  for (const k of BOOK_ORDER) {
    const b = bestBid(round, k);
    const a = bestAsk(round, k);
    if (b != null && a != null && b >= a) problems.push(`${k} book is crossed: ${b} / ${a}`);
    for (const o of round.books[k].orders) {
      if (!round.accounts[o.sid]) problems.push(`order ${o.id} belongs to no account`);
      if (o.qty <= 0) problems.push(`order ${o.id} has size ${o.qty}`);
      if (o.px % BOOKS[k].tickC !== 0) problems.push(`order ${o.id} is off tick`);
    }
  }
  for (const a of Object.values(round.accounts)) {
    if (!Number.isInteger(a.cash)) problems.push(`${a.seatId}: cash not integer`);
  }
  return problems;
}
