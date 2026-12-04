/**
 * NDTC Electronic Game — "CRUDE". The rules, written once.
 *
 * One underlying: a barrel of crude oil whose SPOT price walks through a
 * round on a hidden, pre-scripted path of noise and shocks. Three books trade
 * on where spot finishes when the round's clock runs out:
 *
 *   CRUDE   a contract pays S        (S = settlement spot, $ per barrel)
 *   CALL    a contract pays max(S − K, 0)
 *   PUT     a contract pays max(K − S, 0)
 *
 * Every contract is 100 barrels. One strike K for both options, set at the
 * open near spot, so CALL − PUT = CRUDE − K holds exactly at the bell.
 *
 * Spot CAN GO NEGATIVE — as WTI did on 20 April 2020, when the May contract
 * settled at −$37.63 because nobody had anywhere left to put the oil. Until
 * the exchange flips the switch (a scripted event in the crash scenarios, or
 * the host's button), prices are floored at zero and the ladders stop there.
 *
 * Money is INTEGER CENTS on the server. Prices are integer cents too, on a
 * per-book tick. A contract at px cents/bbl costs px × 100 cents.
 */

export const BBL_PER_CONTRACT = 100;

/**
 * Bump on every deploy that changes client behaviour. The server reports its
 * value; a browser still running an older build reloads itself between
 * rounds (or shows a banner mid-round) so nobody plays on stale code.
 */
export const GAME_VERSION = "2026-12-04.7";

/** The tradeable books. `phys` (physical barrels) is a position, not a book. */
export const BOOKS = {
  fut: { key: "fut", name: "CRUDE", short: "CRUDE", pays: "spot at the bell", tickC: 100, color: "#ffb020" },
  call: { key: "call", name: "CALL", short: "CALL", pays: "max(S − K, 0)", tickC: 50, color: "#22e3a1" },
  put: { key: "put", name: "PUT", short: "PUT", pays: "max(K − S, 0)", tickC: 50, color: "#ff4d8d" },
};
export const BOOK_ORDER = ["fut", "call", "put"];
export const POS_KEYS = ["fut", "call", "put", "phys"];

/** Where settlement can land, in cents per barrel. */
export const PRICE = {
  capC: 16_000, // $160
  floorC: 0, // until negative prices are switched on
  negFloorC: -6_000, // −$60 once they are
};

/* ── the roles ────────────────────────────────────────────────────────── */

/**
 * Every role starts a round worth the same — STARTING_VALUE at the opening
 * spot — so the overall table compares like with like. What differs is the
 * shape of that money, the role's information, and what it is scored on.
 */
export const STARTING_VALUE_C = 100_000_000; // $1,000,000

export const ROLES = {
  producer: {
    key: "producer",
    name: "OILFIELD OPERATOR",
    title: "Permian-style producer",
    tagline: "You pump it. You can't stop pumping it.",
    color: "#ffb020",
    accent: "#ff6a00",
    physBbl: 10_000, // expected production over the round
    creditC: 0,
    goal: "Your wells pump ~10,000 barrels over the round — trucks roll in at random. Keep the oil in your tank 90–110% hedged the whole round, and get good prices doing it.",
    edge: "Dispatch board: you see the next trucks coming before they arrive, so you can hedge ahead of them.",
    score: "Execution (every fill vs fair value at that moment) minus a penalty for every second your hedge sits outside 90–110% of the oil in your tank ($8 per barrel, averaged over the round).",
    tips: ["Sell CRUDE (or buy PUTs) as the trucks come in", "Stay inside the green band — every second outside costs", "Post offers above spot instead of dumping at the bid", "Don't over-hedge: oil you haven't got yet doesn't count"],
  },
  mm: {
    key: "mm",
    name: "MARKET MAKER",
    title: "Quant trading firm",
    tagline: "Make the market. Get paid for being there.",
    color: "#22d3ee",
    accent: "#7c5cff",
    physBbl: 2_000,
    creditC: 50_000_000, // $500k credit line on top of the $1M
    goal: "Quote both sides, tight, all round. The exchange pays rebates for every second you are best bid or best offer — pro-rata to your share of the size there.",
    edge: "A $500k credit line, so you can show size without posting every dollar.",
    score: "P&L plus quoting rebates: your share of the lots at the best bid/offer, much more for both sides at a tight spread.",
    tips: ["Min 5 lots at the best price; you earn your share of the size there", "Both sides inside the max width = big rebate", "When news hits your desk is locked for a few seconds — you can get run over"],
  },
  analyst: {
    key: "analyst",
    name: "HEDGE FUND ANALYST",
    title: "Global macro fund",
    tagline: "Your model has an edge. Sometimes.",
    color: "#c084fc",
    accent: "#f472b6",
    physBbl: 0,
    creditC: 0,
    goal: "Use the in-house model to pick off mispriced quotes. The PM pays you for conviction: every lot you TAKE earns a bonus.",
    edge: "A private model that calls where spot is heading over the next minute and a half or so, plus whispers before headlines. When news is coming it is right about direction roughly two times in three.",
    score: "P&L plus a conviction bonus per contract you take (lift offers / hit bids), capped per round.",
    tips: ["Take, don't make — the bonus is on aggressive fills", "Limit orders are fine — they just don't earn the bonus", "The model is 65% right when news is coming. Size accordingly", "A whisper comes ~15s before the headline"],
  },
};
export const ROLE_ORDER = ["producer", "mm", "analyst"];

export const SCORING = {
  /** Producer: hedge band (±10% of the oil in the tank) and the penalty per barrel outside it, time-averaged. */
  producerBand: 0.1,
  producerPenaltyC: 800, // $8 / bbl
  /** MM rebates, cents per second per book. */
  mmOneSideC: 2_000, // $20 / s
  mmBothSideC: 6_000, // $60 / s
  mmMinLots: 5,
  /** Extra seconds a market maker's desk stays locked after a headline lands. */
  mmNewsLagSec: 2,
  /** Max spread (cents) for the both-sides rebate, per book. */
  mmMaxWidthC: { fut: 200, call: 100, put: 100 },
  /** Analyst conviction bonus, cents per contract taken, and the cap. */
  // Kept below half a 50¢ option tick on 100 bbl ($25): churning a round trip
  // across the tightest spread costs more than the bonus it earns.
  analystTakeC: 2_000, // $20 / contract
  analystTakeCapC: 4_000_000, // $40k / round
  /** Points per round go 0 … 100 by percentile within role. */
  maxPoints: 100,
};

/**
 * Production: a compound Poisson process. P0 barrels are in the tank at the
 * open; trucks then arrive as a Poisson process of rate λ, each carrying 100,
 * 200 or 300 bbl. λ is set so expected production over the round is
 * expectedBbl. Every producer in a round shares one field (one seeded path).
 */
export const PRODUCTION = {
  startBbl: 2_000,
  expectedBbl: 10_000,
  trucks: [
    [100, 0.5],
    [200, 0.3],
    [300, 0.2],
  ],
};

/* ── limits ───────────────────────────────────────────────────────────── */

export const LIMITS = {
  maxLotsPerOrder: 50,
  defaultOrderSize: 5,
  maxOrdersPerSeat: 60,
  maxOpenOrders: 6000,
  tapeLength: 60,
  fillsKept: 50,
  nameMin: 2,
  nameMax: 18,
  seatNameMax: 20,
  codeLength: 4,
  maxSeats: 120,
  maxSeatSize: 4,
  maxMakers: 6,
  maxTakers: 6,
};

/* ── the session the host builds ──────────────────────────────────────── */

export const DEFAULTS = {
  sessionName: "NDTC 2026",
  rounds: 5,
  seatSize: 1, // 1 = individuals; 2–4 = teams sharing one account
  roundSeconds: 420,
  spinSeconds: 7,
  /** After the wheel lands, the role card stays up this long so people can read it. */
  revealSeconds: 15,
  /** Round 1 of a session opens with this long of tutorial for everyone (0 = off). */
  tutorialSeconds: 180,
  /** After every headline, option theos are hidden from everyone for this long. */
  theoBlackoutSec: 8,
  scenario: "random",
  showTheo: true,
  lateEntry: true,
  /** Role mix, as weights. */
  mix: { producer: 1, mm: 1, analyst: 1 },
  /** Implied 1-sd move over a whole round, cents — drives the option theo. */
  impliedSdC: 1_200,
  bots: { makers: 3, makerEverySec: 4, makerLagSec: 6, takers: 3, takerEverySec: 3, takerMaxLots: 6 },
  analyst: { accuracy: 0.65, forecastEverySec: 40, whisperLeadSec: 15 },
};

export const BOUNDS = {
  rounds: [1, 12],
  seatSize: [1, LIMITS.maxSeatSize],
  roundSeconds: [60, 1800],
  spinSeconds: [3, 20],
  revealSeconds: [0, 120],
  tutorialSeconds: [0, 600],
  makers: [0, LIMITS.maxMakers],
  takers: [0, LIMITS.maxTakers],
  makerEverySec: [1, 60],
  takerEverySec: [1, 60],
  takerMaxLots: [1, 25],
  makerLagSec: [0, 60],
};

export const PHASES = {
  idle: { key: "idle", name: "WAITING", blurb: "No session yet." },
  lobby: { key: "lobby", name: "LOBBY", blurb: "Join up. The next round starts soon." },
  spin: { key: "spin", name: "ROLE DRAW", blurb: "The wheel is spinning." },
  live: { key: "live", name: "LIVE", blurb: "The pit is open." },
  settled: { key: "settled", name: "SETTLED", blurb: "Round over. Count the money." },
  final: { key: "final", name: "FINAL", blurb: "Session complete." },
};

/* ── bots ─────────────────────────────────────────────────────────────── */

export const BOTS = {
  seatId: "house",
  makers: Array.from({ length: LIMITS.maxMakers }, (_, i) => ({ id: `bot-maker-${i + 1}`, name: `HOUSE MAKER ${String.fromCharCode(65 + i)}` })),
  takers: Array.from({ length: LIMITS.maxTakers }, (_, i) => ({ id: `bot-taker-${i + 1}`, name: `FLOW DESK ${String.fromCharCode(65 + i)}` })),
  cashC: 100_000_000_000, // they never run dry
};

/* ── copy ─────────────────────────────────────────────────────────────── */

export const RULES_TEXT = `**The asset.** Crude oil. Spot moves all round: noise, plus **shocks** — headlines that hit without warning. Three books expire at the bell and settle on **spot at the bell (S)**. **CRUDE** pays **S**. **CALL** pays **max(S − K, 0)**. **PUT** pays **max(K − S, 0)**. One contract = **100 barrels**.

**Theo blackout.** For **8 seconds** after every headline, nobody sees the options' theo — read the news and decide which way to trade yourself.

**Roles.** Each round the wheel deals every seat a role. Everyone starts worth **$1,000,000** at opening spot.
• **Oilfield Operator** — your wells pump ~10,000 barrels over the round (trucks arrive at random). Keep your tank 90–110% hedged all round; scored on execution vs fair value minus time spent outside the band.
• **Market Maker** — $500k credit line. Paid rebates for every second at the top of the book, pro-rata to your share of the size there, more for both sides tight. When a headline lands your desk is locked for a few seconds: everyone else sees the news first.
• **Hedge Fund Analyst** — all cash and a private short-horizon model that is right about two times in three when news is coming. Paid a bonus for every lot taken.

**Trading.** Click the **left (bid) side** of a ladder to buy there, the **right (offer) side** to sell. Cross the spread and you trade at once. Click your own size to cancel it. House bots quote wide and trade a little at random — the students are the market.

**Fair prices only.** Bids can't be more than $5 over spot (options: 30% of theo, min $1) and offers can't be that far under — no passing money to a friend.

**Scoring.** Each round you earn **0–100 points**: your percentile among seats with the same role. A seat that never trades gets **0**. The session winner has the most points across all rounds. Join late and you simply start from zero.`;
