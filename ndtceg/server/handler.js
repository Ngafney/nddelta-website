/**
 * The whole NDTC electronic-game API in one router, mounted three ways:
 *   - api/ndtceg/router.mjs   (Vercel serverless, production)
 *   - ndtceg/dev-server.js    (plain node http, local dev)
 *   - ndtceg/serve.js         (one process serving app + API, for event day)
 *
 * ── The session ──────────────────────────────────────────────────────────
 * The host opens a SESSION (name, number of rounds, seat size). People join
 * whenever they like; a seat is one person (seat size 1) or a team sharing
 * one account. Each round runs
 *
 *   lobby ──(host: DEAL)──▶ spin ──(spin clock)──▶ live ──(round clock)──▶ settled
 *
 * and after the last one the host closes the session (final). A round's
 * points (0–100, percentile within role) are banked at settlement; a seat
 * that joins late simply has nothing banked for the rounds it missed.
 *
 * ── What is secret ───────────────────────────────────────────────────────
 * The round's world — the future of the spot path, the shocks still to come,
 * the settlement price, the scenario's name — lives in `state.round.world`
 * and leaves the server only through /admin/inspect. publicRound, meView and
 * the signals are the only shapes that reach a player, and they read the
 * world strictly up to `now`. The analyst's model and the producer's storage
 * gauge are derived from the future, deliberately noisily, for that seat only.
 *
 * ── The clock ────────────────────────────────────────────────────────────
 * Like week 6, nothing runs on a timer. Whoever reads next brings the state
 * up to date (applyDue): spin → live, the bots, live → settled. Spot itself
 * is a pure function of the clock, so a quiet poll costs no write at all.
 */

import crypto from "node:crypto";
import * as kv from "./kv.js";
import {
  EngineError,
  newAccount,
  newBooks,
  placeOrder,
  cancelOrder,
  cancelLevel,
  cancelAll,
  bookLevels,
  bestBid,
  bestAsk,
  elapsed,
  spotAt,
  negOn,
  orderBounds,
  marks,
  powers,
  myOrders,
  accrue,
  settle,
  scoreOf,
  rolePoints,
  dealRoles,
  quoteStatus,
  deltaBbl,
  auditRound,
  zeroPos,
  newsLock,
  scoreOf as scoreOfAcct,
} from "../shared/engine.js";
import { buildWorld, computePath, analystForecasts, analystWhispers, storageAt, SCENARIOS, SCENARIO_ORDER, remainingSd, producedBbl, expectedRemainingBbl } from "../shared/market.js";
import { BOOKS, BOOK_ORDER, ROLES, ROLE_ORDER, LIMITS, DEFAULTS, BOUNDS, PHASES, BOTS, SCORING, RULES_TEXT, PRICE, STARTING_VALUE_C, GAME_VERSION } from "../shared/rules.js";
import { rngFrom } from "../shared/rng.js";

/* ── secrets ──────────────────────────────────────────────────────────── */

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const DEFAULT_SECRET = "ndtceg-dev-secret";
const IS_PROD = process.env.VERCEL === "1" || process.env.NODE_ENV === "production";

function resolveSecret() {
  if (process.env.SESSION_SECRET) return { secret: process.env.SESSION_SECRET, from: "SESSION_SECRET" };
  const store = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (store) return { secret: sha(`ndtceg|session|${store}`), from: "the Upstash token in the environment" };
  return { secret: DEFAULT_SECRET, from: "nothing" };
}
const { secret: SECRET, from: SECRET_FROM } = resolveSecret();
if (SECRET === DEFAULT_SECRET) {
  const msg = "No SESSION_SECRET — player and admin tokens are forgeable.";
  if (IS_PROD && !process.env.UPSTASH_REDIS_REST_TOKEN && !process.env.KV_REST_API_TOKEN) console.warn(`[ndtceg] ⚠ ${msg}`);
  else if (!IS_PROD) console.warn(`[ndtceg] ⚠ ${msg} (fine in dev)`);
}

const rid = (n = 6) => crypto.randomBytes(n).toString("hex");
const playerToken = (pid) => sha(`${SECRET}|player|${pid}`);
const adminTokenFor = (hash) => sha(`${SECRET}|admin|${hash}`);
const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function numOr(value, fallback) {
  if (value == null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}

/* ── storage: one document, compare-and-swap (as weeks 2–6) ──────────── */

const MKT = "ndtc:mkt";
const MKTV = "ndtc:mkt:v";
const ADMIN_HASH = "ndtc:admin:hash";
const ARCHIVE = "ndtc:archive";

let writeQueue = Promise.resolve();
function tx(fn, opts) {
  const run = writeQueue.then(
    () => txInner(fn, opts),
    () => txInner(fn, opts)
  );
  writeQueue = run.then(
    () => {},
    () => {}
  );
  return run;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const READ_CACHE_MS = 250;
let cached = { value: null, version: "", at: 0 };
const cacheStore = (value, version) => (cached = { value, version, at: Date.now() });

async function txInner(fn, { attempts = 24 } = {}) {
  let cur = cached.value && Date.now() - cached.at < READ_CACHE_MS ? { value: cached.value, version: cached.version } : await kv.casGet(MKT, MKTV);
  for (let i = 0; i < attempts; i++) {
    if (!cur.value) throw httpError(409, "no session yet — the host hasn't opened one", "no-session");
    const state = JSON.parse(cur.value);
    const out = {};
    const result = fn(state, out);
    if (out.readOnly) return result;
    const next = String((Number(cur.version) || 0) + 1);
    const res = await kv.casSet(MKT, MKTV, cur.version, JSON.stringify(state), next);
    if (res.ok) {
      cacheStore(res.value, res.version);
      return result;
    }
    cur = { value: res.value, version: res.version };
    if (i > 0) await sleep(Math.min(60, 4 + Math.floor(Math.random() * 12) * i));
  }
  throw httpError(503, "the market is busy — try that again", "busy");
}

async function readMarket({ fresh = false } = {}) {
  if (!fresh && cached.value && Date.now() - cached.at < READ_CACHE_MS) return { state: JSON.parse(cached.value), version: cached.version };
  const cur = await kv.casGet(MKT, MKTV);
  if (cur.value) cacheStore(cur.value, cur.version);
  return { state: cur.value ? JSON.parse(cur.value) : null, version: cur.version };
}

async function replaceMarket(state) {
  const run = writeQueue.then(
    () => replaceInner(state),
    () => replaceInner(state)
  );
  writeQueue = run.then(
    () => {},
    () => {}
  );
  return run;
}
async function replaceInner(state) {
  for (let i = 0; i < 10; i++) {
    const cur = await kv.casGet(MKT, MKTV);
    const next = String((Number(cur.version) || 0) + 1);
    const res = await kv.casSet(MKT, MKTV, cur.version, JSON.stringify(state), next);
    if (res.ok) {
      cacheStore(res.value, res.version);
      return true;
    }
    await sleep(15 + i * 15);
  }
  throw httpError(503, "could not install the new session — try again");
}

/* ── the session document ─────────────────────────────────────────────── */

function readSessionParams(body, base = {}) {
  const b = { ...DEFAULTS, ...base };
  const mixIn = body.mix ?? b.mix;
  const mix = Object.fromEntries(ROLE_ORDER.map((r) => [r, clamp(numOr(mixIn?.[r], b.mix[r] ?? 1), 0, 10)]));
  if (!ROLE_ORDER.some((r) => mix[r] > 0)) throw httpError(400, "the role mix needs at least one role");
  return {
    name: String(body.name ?? b.name ?? b.sessionName ?? DEFAULTS.sessionName).trim().slice(0, 40) || DEFAULTS.sessionName,
    rounds: Math.round(clamp(numOr(body.rounds, b.rounds), ...BOUNDS.rounds)),
    seatSize: Math.round(clamp(numOr(body.seatSize, b.seatSize), ...BOUNDS.seatSize)),
    roundSeconds: Math.round(clamp(numOr(body.roundSeconds, b.roundSeconds), ...BOUNDS.roundSeconds)),
    spinSeconds: Math.round(clamp(numOr(body.spinSeconds, b.spinSeconds), ...BOUNDS.spinSeconds)),
    revealSeconds: Math.round(clamp(numOr(body.revealSeconds, b.revealSeconds ?? DEFAULTS.revealSeconds), ...BOUNDS.revealSeconds)),
    tutorialSeconds: Math.round(clamp(numOr(body.tutorialSeconds, b.tutorialSeconds ?? DEFAULTS.tutorialSeconds), ...BOUNDS.tutorialSeconds)),
    scenario: body.scenario && (SCENARIOS[body.scenario] || body.scenario === "random") ? body.scenario : b.scenario,
    showTheo: body.showTheo != null ? !!body.showTheo : b.showTheo,
    lateEntry: body.lateEntry != null ? !!body.lateEntry : b.lateEntry,
    mix,
    impliedSdC: Math.round(clamp(numOr(body.impliedSd, (b.impliedSdC ?? DEFAULTS.impliedSdC) / 100), 1, 100) * 100),
    analyst: { ...DEFAULTS.analyst, ...(b.analyst ?? {}) },
    bots: readBots(body.bots ?? {}, b.bots ?? DEFAULTS.bots),
  };
}

function readBots(inp, base) {
  const n = (k, bounds) => Math.round(clamp(numOr(inp[k], base[k]), ...bounds));
  return {
    makers: n("makers", BOUNDS.makers),
    makerEverySec: n("makerEverySec", BOUNDS.makerEverySec),
    makerLagSec: n("makerLagSec", BOUNDS.makerLagSec),
    takers: n("takers", BOUNDS.takers),
    takerEverySec: n("takerEverySec", BOUNDS.takerEverySec),
    takerMaxLots: n("takerMaxLots", BOUNDS.takerMaxLots),
  };
}

function newSessionDoc(params, now) {
  return {
    v: 1,
    session: { id: rid(4), ...params, createdAt: now, roundNo: 0, history: [] },
    status: "lobby",
    players: {},
    devices: {},
    seats: {},
    codes: {},
    round: null,
    nextOrderId: 1,
    seq: 1,
  };
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeCode(state) {
  for (let i = 0; i < 300; i++) {
    let c = "";
    for (let j = 0; j < LIMITS.codeLength; j++) c += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    if (!state.codes[c]) return c;
  }
  throw httpError(409, "could not allocate a seat code");
}

function createSeat(state, name, ownerPid, now) {
  const clean = String(name ?? "").trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > LIMITS.seatNameMax) throw httpError(400, `seat name must be 2–${LIMITS.seatNameMax} characters`);
  if (!slug(clean)) throw httpError(400, "seat name needs letters or numbers");
  for (const s of Object.values(state.seats)) if (slug(s.name) === slug(clean)) throw httpError(409, "a seat already has that name", "name-taken");
  if (Object.keys(state.seats).length >= LIMITS.maxSeats) throw httpError(409, "the session is full");
  const id = rid(5);
  const code = makeCode(state);
  const seat = { id, name: clean, code, members: [ownerPid], createdAt: now, joinedRound: state.session.roundNo + (state.status === "lobby" ? 1 : state.status === "settled" || state.status === "final" ? 1 : 0), points: {}, roles: {}, scores: {} };
  state.seats[id] = seat;
  state.codes[code] = id;
  state.players[ownerPid].seatId = id;
  return seat;
}

/* ── rounds ───────────────────────────────────────────────────────────── */

const activeSeats = (state) => Object.values(state.seats).filter((s) => s.members.length > 0);
const roleHistory = (state) =>
  Object.fromEntries(
    Object.values(state.seats).map((s) => {
      const h = Object.values(s.roles).reduce((m, r) => ((m[r] = (m[r] ?? 0) + 1), m), {});
      const nos = Object.keys(s.roles).map(Number);
      if (nos.length) h.last = s.roles[Math.max(...nos)];
      return [s.id, h];
    })
  );

/**
 * "random" deals from a deck: every scenario once before any repeats, in a
 * random order. Five rounds = all five scenarios, guaranteed.
 */
function pickScenario(ss, asked, seed) {
  const want = asked || ss.scenario;
  if (want && want !== "random" && SCENARIOS[want]) return want;
  const counts = Object.fromEntries(SCENARIO_ORDER.map((k) => [k, 0]));
  for (const h of ss.history ?? []) if (h.scenario in counts) counts[h.scenario]++;
  const least = Math.min(...Object.values(counts));
  const deck = SCENARIO_ORDER.filter((k) => counts[k] === least);
  return deck[Math.floor(rngFrom(`scn|${seed}`)() * deck.length)];
}

/** Deal and open: roles for every seat with someone in it, a fresh world, the spin clock. */
function dealRound(state, now, scenario) {
  const ss = state.session;
  const seats = activeSeats(state);
  if (!seats.length) throw httpError(409, "nobody has joined yet");
  const no = ss.roundNo + 1;
  const seed = `${ss.id}-${no}-${rid(4)}`;
  const world = buildWorld(seed, { scenario: pickScenario(ss, scenario, seed), T: ss.roundSeconds });
  const rand = rngFrom(`deal|${seed}`);
  const roles = dealRoles(
    seats.map((s) => s.id),
    roleHistory(state),
    ss.mix,
    rand
  );
  // The wheel spins for spinSeconds, then the role card stays up for
  // revealSeconds so everyone can read their role before the pit opens.
  // Round 1 of a session opens with the tutorial for everyone, then the wheel.
  const tutorialEndsAt = now + (no === 1 ? ss.tutorialSeconds ?? DEFAULTS.tutorialSeconds : 0) * 1000;
  const spinEndsAt = tutorialEndsAt + ss.spinSeconds * 1000;
  const liveAt = spinEndsAt + (ss.revealSeconds ?? DEFAULTS.revealSeconds) * 1000;
  const round = {
    no,
    id: rid(5),
    world,
    K: world.K,
    impliedSdC: ss.impliedSdC,
    dealtAt: now,
    tutorialEndsAt,
    spinEndsAt,
    liveAt,
    endsAt: liveAt + world.T * 1000,
    lastAccrueAt: liveAt,
    impliedSdC: ss.impliedSdC,
    negForced: false,
    books: newBooks(),
    accounts: {},
    bots: { cfg: { ...ss.bots }, makers: BOTS.makers.map((b) => ({ id: b.id, nextAt: null, n: 0 })), takers: BOTS.takers.map((b) => ({ id: b.id, nextAt: null, n: 0 })) },
    settleS: null,
    results: null,
  };
  for (const s of seats) {
    round.accounts[s.id] = newAccount(s.id, roles[s.id], world.s0, 0, { world });
    s.roles[no] = roles[s.id];
  }
  for (const b of [...BOTS.makers, ...BOTS.takers]) round.accounts[b.id] = newAccount(b.id, "mm", world.s0, 0, { bot: true });
  scheduleBots(round, liveAt);
  state.round = round;
  state.status = "spin";
}

function scheduleBots(round, from) {
  const cfg = round.bots.cfg;
  round.bots.makers.forEach((m, i) => (m.nextAt = i < cfg.makers ? from + 300 + i * 700 : null));
  round.bots.takers.forEach((m, i) => (m.nextAt = i < cfg.takers ? from + 2_500 + i * 1_100 : null));
}

/**
 * A seat that arrives mid-round gets dealt in on the spot: the role the room
 * is shortest of against the mix, a kit at current spot.
 */
function dealLate(state, seat, now) {
  const round = state.round;
  if (!round || round.accounts[seat.id] || !(state.status === "spin" || state.status === "live")) return null;
  if (state.status === "live" && !state.session.lateEntry) return null;
  const mix = state.session.mix;
  const counts = Object.fromEntries(ROLE_ORDER.map((r) => [r, 0]));
  for (const a of Object.values(round.accounts)) if (!a.bot) counts[a.role]++;
  const total = ROLE_ORDER.reduce((s, r) => s + mix[r], 0);
  const n = Object.values(counts).reduce((a, b) => a + b, 0) + 1;
  const hist = roleHistory(state)[seat.id] ?? {};
  // Joining a live round as an operator would hand you every barrel pumped so
  // far, unhedged — so late joiners get the other roles when there are any.
  const tNow = state.status === "live" ? elapsed(round, now) : 0;
  let pool = ROLE_ORDER.filter((r) => mix[r] > 0);
  if (tNow > 5 && pool.some((r) => r !== "producer")) pool = pool.filter((r) => r !== "producer");
  const role = pool.sort((a, b) => counts[a] - (mix[a] / total) * n - (counts[b] - (mix[b] / total) * n) || (hist[a] ?? 0) - (hist[b] ?? 0))[0];
  const t = elapsed(round, now);
  accrue(state, now, state.session.impliedSdC);
  round.accounts[seat.id] = newAccount(seat.id, role, spotAt(round, t), t, { world: round.world });
  seat.roles[round.no] = role;
  seat.lateDealt = round.no;
  return role;
}

function finishRound(state, now) {
  const round = state.round;
  accrue(state, round.endsAt, state.session.impliedSdC);
  const S = round.world.path[round.world.T];
  settle(state, S, round.endsAt);
  const mk = marks(round, round.world.T, state.session.impliedSdC);
  const rows = Object.values(round.accounts)
    .filter((a) => !a.bot && state.seats[a.seatId])
    .map((a) => ({ seatId: a.seatId, role: a.role, volume: a.volume, ...scoreOf(round, a, mk) }));
  const pts = rolePoints(rows);
  for (const r of rows) {
    r.points = pts[r.seatId].points;
    r.rank = pts[r.seatId].rank;
    r.of = pts[r.seatId].of;
    const seat = state.seats[r.seatId];
    seat.points[round.no] = r.points;
    seat.scores[round.no] = r.scoreC;
  }
  round.results = rows;
  state.session.roundNo = round.no;
  state.session.history.push({
    no: round.no,
    scenario: round.world.scenario,
    scenarioName: SCENARIOS[round.world.scenario]?.name,
    s0: round.world.s0,
    S,
    K: round.K,
    at: now,
    min: Math.min(...round.world.path),
    max: Math.max(...round.world.path),
  });
}

/* ── the house bots ───────────────────────────────────────────────────── */

const isBotId = (id) => typeof id === "string" && id.startsWith("bot-");

/**
 * HOUSE MAKERS quote both sides of every book around a STALE price — spot
 * from `makerLagSec` seconds ago — a few dollars wide, a few lots deep. They
 * are there so a book is never empty, and they are slow on purpose: after a
 * shock their quotes are free money for whoever is paying attention.
 */
function runMaker(state, m, now) {
  const round = state.round;
  const cfg = round.bots.cfg;
  const t = elapsed(round, now);
  const tLag = Math.max(0, t - cfg.makerLagSec);
  const ref = spotAt(round, tLag);
  const sd = remainingSd(state.session.impliedSdC, t, round.world.T);
  const mk = marks({ ...round, world: { ...round.world, path: round.world.path } }, tLag, state.session.impliedSdC);
  const rand = rngFrom(`mk|${round.id}|${m.id}|${m.n++}`);
  cancelAll(round, m.id);
  const theo = { fut: ref, call: mk.call, put: mk.put };
  for (const k of BOOK_ORDER) {
    const tick = BOOKS[k].tickC;
    const lim = orderBounds(round, k, t);
    const half = k === "fut" ? 100 + rand() * 100 : Math.max(50, theo[k] * (0.04 + rand() * 0.04), sd * 0.03);
    let bid = Math.floor((theo[k] - half) / tick) * tick;
    let ask = Math.ceil((theo[k] + half) / tick) * tick;
    if (ask <= bid) ask = bid + tick;
    const lots = () => 2 + Math.floor(rand() * 5);
    if (bid >= lim.min && bid <= lim.max && !(k !== "fut" && bid <= 0)) quiet(() => placeOrder(state, m.id, k, "B", bid, lots(), now, { by: "bot" }));
    if (ask >= lim.min && ask <= lim.max) quiet(() => placeOrder(state, m.id, k, "A", ask, lots(), now, { by: "bot" }));
  }
}

/** FLOW DESKS: random market orders, a few lots, into a random book. Pure noise. */
function runTaker(state, m, now) {
  const round = state.round;
  const rand = rngFrom(`tk|${round.id}|${m.id}|${m.n++}`);
  const r = rand();
  const k = r < 0.5 ? "fut" : r < 0.75 ? "call" : "put";
  // For a few seconds after a headline the flow is informed: it leans the way
  // the news points (puts the other way), and trades bigger — straight into
  // whatever stale quotes are still resting.
  const t = elapsed(round, now);
  const recent = [...round.world.shocks, ...(round.world.manual ?? [])].filter((s) => s.t <= t && t - s.t < 6).sort((a, b) => b.t - a.t)[0];
  let side = rand() < 0.5 ? "B" : "A";
  let boost = 1;
  if (recent) {
    const w = round.world;
    const dir = Math.sign(w.path[Math.min(w.T, recent.t + (recent.glide ?? 1))] - w.path[Math.max(0, recent.t - 1)]);
    const want = (k === "put" ? -dir : dir) > 0 ? "B" : "A";
    if (dir && rand() < 0.8) side = want;
    boost = 2;
  }
  const px = protectedTakePx(state, k, side, t);
  if (px == null) return;
  const qty = Math.min(25, (1 + Math.floor(rand() * round.bots.cfg.takerMaxLots)) * boost);
  quiet(() => placeOrder(state, m.id, k, side, px, qty, now, { ioc: true, by: "bot" }));
}

/**
 * Price protection for every bot / sim that crosses the spread: never pay more
 * than fair + tol (or sell below fair − tol). tol = $2 crude, max(50¢, 15%
 * of theo) options. Without it, noise flow lifts any absurd resting offer.
 * Returns the IOC limit price, or null when the touch is already outside it.
 */
function protectedTakePx(state, k, side, t) {
  const round = state.round;
  const touch = side === "B" ? bestAsk(round, k) : bestBid(round, k);
  if (touch == null) return null;
  const tick = BOOKS[k].tickC;
  const fair = marks(round, t, state.session.impliedSdC)[k];
  const tol = k === "fut" ? 200 : Math.max(50, Math.round(0.15 * fair));
  const cap = side === "B" ? Math.floor((fair + tol) / tick) * tick : Math.ceil((fair - tol) / tick) * tick;
  if (side === "B" ? touch > cap : touch < cap) return null;
  const lim = orderBounds(round, k, t);
  const px = side === "B" ? Math.min(touch + tick * 2, cap) : Math.max(touch - tick * 2, cap);
  return clamp(px, lim.min, lim.max);
}

function quiet(fn) {
  try {
    return fn();
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    return null;
  }
}

function runBots(state, now) {
  const round = state.round;
  const cfg = round.bots.cfg;
  let fired = false;
  round.bots.makers.forEach((m, i) => {
    if (i >= cfg.makers || m.nextAt == null || now < m.nextAt) return;
    m.nextAt = now + Math.round(cfg.makerEverySec * 1000 * (0.75 + ((m.n * 7919) % 50) / 100));
    runMaker(state, m, now);
    fired = true;
  });
  round.bots.takers.forEach((m, i) => {
    if (i >= cfg.takers || m.nextAt == null || now < m.nextAt) return;
    m.nextAt = now + Math.round(cfg.takerEverySec * 1000 * (0.6 + ((m.n * 104729) % 80) / 100));
    runTaker(state, m, now);
    fired = true;
  });
  return fired;
}


/* ── test teams ("sims") ─────────────────────────────────────────────── */

/**
 * Practice opponents that join as real seats: dealt roles like everyone,
 * scored and ranked like everyone, and playing their role the way a decent
 * team would — using only what that role can see on its own screen.
 *
 *   OPERATOR  sells production forward on a schedule that finishes ~85% of
 *             the way through the round, leans in when the storage gauge is
 *             filling and holds back when it drains, then squares to ~100% of
 *             production before the bell (futures only).
 *   MAKER     quotes all three books around spot / theo, $1–2 wide on crude
 *             and $1 on options, 5–10 lots, skewed against its inventory;
 *             it can't touch its quotes during the news lock, like anyone.
 *   ANALYST   builds a crude position in the direction of the whisper (just
 *             before a headline) or the model's strong call, sized to the
 *             call, by taking liquidity; with no signal it drifts to flat.
 */
const SIM_NAMES = ["Golden Domers", "Rockne Quant", "Dillon Delta", "Stepan Spreads", "Hesburgh Hedgers", "Lyons Liquidity", "Keough Gamma", "Basilica Beta", "Fisher Fills", "Morrissey Macro", "Zahm Arb", "Alumni Alpha"];

function addSims(state, n, now) {
  const have = Object.values(state.players).filter((p) => p.sim).length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const idx = (have + i) % SIM_NAMES.length;
    const name = `🤖 ${SIM_NAMES[idx]}${have + i >= SIM_NAMES.length ? ` ${Math.floor((have + i) / SIM_NAMES.length) + 1}` : ""}`;
    const pid = `sim-${rid(4)}`;
    state.players[pid] = { id: pid, name, device: null, seatId: null, joinedAt: now, sim: true };
    const seat = createSeat(state, name, pid, now);
    seat.sim = true;
    dealLate(state, seat, now);
    out.push(name);
  }
  return out;
}

function removeSims(state) {
  let n = 0;
  for (const p of Object.values(state.players)) {
    if (!p.sim) continue;
    const seat = p.seatId ? state.seats[p.seatId] : null;
    if (seat) {
      seat.members = seat.members.filter((m) => m !== p.id);
      if (state.round?.accounts[seat.id]) cancelAll(state.round, seat.id);
    }
    delete state.players[p.id];
    n++;
  }
  return n;
}

const simSeats = (state) => Object.values(state.seats).filter((s) => s.sim && s.members.length && state.round?.accounts[s.id]);

function simAct(state, seat, now) {
  const round = state.round;
  const acct = round.accounts[seat.id];
  const t = elapsed(round, now);
  const tt = Math.floor(t);
  const T = round.world.T;
  const rand = rngFrom(`sim|${round.id}|${seat.id}|${tt}|${state.seq}`);
  const mk = marks(round, t, state.session.impliedSdC);
  const spot = mk.fut;
  const tick = (k) => BOOKS[k].tickC;
  const snap = (k, v, dir) => (dir > 0 ? Math.ceil(v / tick(k)) : Math.floor(v / tick(k))) * tick(k);
  const lim = (k) => orderBounds(round, k, t);
  const take = (k, side, qty) => {
    if (qty <= 0) return;
    const px = protectedTakePx(state, k, side, t);
    if (px == null) return;
    quiet(() => placeOrder(state, seat.id, k, side, px, Math.min(50, Math.round(qty)), now, { ioc: true, by: "sim" }));
  };

  if (acct.role === "mm") {
    if (newsLock(round, t)) return;
    cancelAll(round, seat.id);
    for (const k of BOOK_ORDER) {
      const theo = k === "fut" ? spot : mk[k];
      const delta = k === "fut" ? 1 : k === "call" ? mk.dCall : mk.dPut;
      const inv = acct.pos[k] + (k === "fut" ? acct.pos.phys : 0);
      const skew = -inv * Math.abs(delta) * (k === "fut" ? 4 : 2); // cents per lot held
      const half = k === "fut" ? (rand() < 0.5 ? 50 : 100) : 50;
      const L = lim(k);
      const bid = snap(k, theo + skew - half, -1);
      let ask = snap(k, theo + skew + half, 1);
      if (ask <= bid) ask = bid + tick(k);
      const size = 5 + Math.floor(rand() * 6);
      const heavy = Math.abs(inv) > 40;
      if (bid >= L.min && bid <= L.max && !(k !== "fut" && bid <= 0) && !(heavy && inv > 0)) quiet(() => placeOrder(state, seat.id, k, "B", bid, size, now, { by: "sim" }));
      if (ask >= L.min && ask <= L.max && !(heavy && inv < 0)) quiet(() => placeOrder(state, seat.id, k, "A", ask, size, now, { by: "sim" }));
    }
    return;
  }

  if (acct.role === "analyst") {
    const cfg = state.session.analyst;
    const fc = analystForecasts(round.world, seat.id, tt, { accuracy: cfg.accuracy, every: cfg.forecastEverySec }).at(-1);
    const wh = analystWhispers(round.world, seat.id, tt, { accuracy: cfg.accuracy, lead: cfg.whisperLeadSec }).filter((w) => !w.landed).at(-1);
    let target = 0;
    if (wh) target = wh.up ? 30 : -30;
    else if (fc?.strong) target = Math.sign(fc.targetC - fc.spotC) * Math.min(40, Math.round(Math.abs(fc.targetC - fc.spotC) / 100) * 4 + 6);
    if (t > T - 10) target = acct.pos.fut; // hold into the bell
    const gap = target - acct.pos.fut;
    if (Math.abs(gap) >= 3) take("fut", gap > 0 ? "B" : "A", Math.min(15, Math.abs(gap)));
    // now and then express the view in options too
    if (Math.abs(target) >= 20 && rand() < 0.2) take(target > 0 ? "call" : "put", "B", 5);
    return;
  }

  if (acct.role === "producer") {
    // Keep the tank 90–110% hedged: target short = the oil in the tank, plus
    // any truck landing in the next few seconds (the dispatch board). Inside
    // the band, work an offer a dollar over spot; outside it, take.
    const produced = acct.pos.phys * 100;
    const soon = (round.world.prod?.arrivals ?? []).filter((a) => a.t > t && a.t <= t + 4).reduce((n, a) => n + a.bbl, 0);
    const targetShortLots = Math.round((produced + soon) / 100);
    const net = produced + acct.pos.fut * 100;
    const outside = Math.abs(net) > 0.1 * produced;
    const gap = targetShortLots + acct.pos.fut; // lots still to sell (negative: over-hedged)
    cancelAll(round, seat.id, "fut");
    if (gap >= 1) {
      if (outside || t > T - 15) take("fut", "A", Math.min(20, gap));
      else {
        const L = lim("fut");
        const px = clamp(snap("fut", spot + 100, 1), L.min, L.max);
        quiet(() => placeOrder(state, seat.id, "fut", "A", px, Math.min(15, gap), now, { by: "sim" }));
      }
    } else if (gap <= -1 && outside) take("fut", "B", Math.min(15, -gap));
  }
}

function runSims(state, now) {
  const round = state.round;
  round.simNext ??= {};
  let fired = false;
  for (const seat of simSeats(state)) {
    const next = round.simNext[seat.id] ?? round.liveAt + 800 + Math.floor(Math.random() * 1500);
    if (now < next) {
      round.simNext[seat.id] = next;
      continue;
    }
    round.simNext[seat.id] = now + 1200 + Math.floor(Math.random() * 1400);
    simAct(state, seat, now);
    fired = true;
  }
  return fired;
}

/* ── the clock ────────────────────────────────────────────────────────── */

function applyDue(state, now) {
  let changed = false;
  if (state.status === "spin" && now >= state.round.liveAt) {
    state.status = "live";
    changed = true;
  }
  if (state.status === "live") {
    const r = state.round;
    const until = Math.min(now, r.endsAt);
    accrue(state, until, state.session.impliedSdC);
    if (runBots(state, until)) changed = true;
    if (runSims(state, until)) changed = true;
    if (now >= r.endsAt) {
      finishRound(state, now);
      changed = true;
    }
  }
  return changed;
}

function isDue(state, now) {
  if (state.status === "spin") return now >= state.round.liveAt;
  if (state.status !== "live") return false;
  const r = state.round;
  if (now >= r.endsAt) return true;
  const cfg = r.bots.cfg;
  const simDue = simSeats(state).some((s) => (r.simNext?.[s.id] ?? 0) <= now);
  return simDue || r.bots.makers.some((m, i) => i < cfg.makers && m.nextAt != null && now >= m.nextAt) || r.bots.takers.some((m, i) => i < cfg.takers && m.nextAt != null && now >= m.nextAt);
}

async function readAdvanced(now) {
  const r = await readMarket();
  if (!r.state || !isDue(r.state, now)) return r.state;
  return tx((st, out) => {
    if (!applyDue(st, now)) out.readOnly = true;
    return st;
  });
}

/* ── admin auth, rate limits ──────────────────────────────────────────── */

async function adminHash() {
  // An ADMIN_PASSWORD in the environment always wins over a stored hash.
  if (process.env.ADMIN_PASSWORD) return sha(process.env.ADMIN_PASSWORD);
  let h = await kv.get(ADMIN_HASH);
  if (!h) {
    h = sha(process.env.ADMIN_PASSWORD || "123");
    await kv.set(ADMIN_HASH, h);
  }
  return h;
}
async function requireAdmin(body) {
  const expect = adminTokenFor(await adminHash());
  if (!body || body.token !== expect) throw httpError(401, "bad admin token", "auth");
}

const buckets = new Map();
function rateLimit(key, max, windowMs, message = "slow down a moment") {
  if (process.env.NDTC_NO_RATELIMIT === "1") return;
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) throw httpError(429, message, "rate");
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 8000) buckets.clear();
}

function requirePlayer(state, body) {
  const pid = body.playerId ?? body.pid;
  if (!pid || isBotId(pid) || body.token !== playerToken(pid)) throw httpError(401, "bad player credentials", "auth");
  const p = state.players?.[pid];
  if (!p) throw httpError(401, "you are not in this session — join again", "auth");
  return p;
}

/* ── views ────────────────────────────────────────────────────────────── */

function headlinesUpTo(round, t) {
  const all = [...round.world.shocks, ...round.world.manual].filter((s) => s.t <= t).sort((a, b) => a.t - b.t);
  return all.map((s) => ({
    id: s.id,
    t: s.t,
    head: s.head,
    sub: s.sub,
    sev: s.sev,
    cat: s.cat,
    unlockNeg: !!s.unlockNeg,
    // The size is never announced — only which way spot went over the glide.
    dir: Math.sign(round.world.path[Math.min(t, s.t + (s.glide ?? 1))] - round.world.path[Math.max(0, s.t - 1)]),
  }));
}

function publicSession(state) {
  const ss = state.session;
  return {
    id: ss.id,
    name: ss.name,
    rounds: ss.rounds,
    roundNo: ss.roundNo,
    seatSize: ss.seatSize,
    roundSeconds: ss.roundSeconds,
    showTheo: ss.showTheo,
    lateEntry: ss.lateEntry,
    mix: ss.mix,
    history: ss.history,
    seats: activeSeats(state).length,
    players: Object.keys(state.players).length,
  };
}

function publicRound(state, now) {
  const round = state.round;
  const base = { status: state.status, phase: PHASES[state.status]?.name, serverNow: now, version: GAME_VERSION };
  if (!round) return base;
  const settled = round.settleS != null;
  const t = state.status === "spin" ? 0 : elapsed(round, now);
  const tt = Math.floor(t);
  const mk = marks(round, t, state.session.impliedSdC);
  const neg = negOn(round, t);
  const books = {};
  for (const k of BOOK_ORDER) {
    const lim = orderBounds(round, k, t);
    books[k] = { key: k, name: BOOKS[k].name, pays: BOOKS[k].pays, tickC: BOOKS[k].tickC, min: lim.min, max: lim.max };
  }
  // Spot history: every second so far, thinned to ≤ 600 points.
  const hist = round.world.path.slice(0, tt + 1);
  const step = Math.max(1, Math.ceil(hist.length / 600));
  // Theo blackout: for a few seconds after each headline nobody sees fair
  // value — read the news and decide. (The analyst's model is separate.)
  const lastNews = Math.max(-Infinity, ...[...round.world.shocks, ...round.world.manual].filter((s) => s.t <= t).map((s) => s.t));
  const blackout = !settled && t - lastNews < DEFAULTS.theoBlackoutSec ? Math.round((DEFAULTS.theoBlackoutSec - (t - lastNews)) * 10) / 10 : 0;
  const spotHist = hist.filter((_, i) => i % step === 0 || i === hist.length - 1);
  return {
    ...base,
    no: round.no,
    id: round.id,
    K: round.K,
    T: round.world.T,
    t: Math.round(t * 10) / 10,
    dealtAt: round.dealtAt,
    tutorialEndsAt: round.tutorialEndsAt ?? round.dealtAt,
    spinEndsAt: round.spinEndsAt ?? round.liveAt,
    liveAt: round.liveAt,
    endsAt: round.endsAt,
    s0: round.world.s0,
    spotC: mk.fut,
    spotHist,
    spotStep: step,
    neg,
    floorC: neg ? PRICE.negFloorC : PRICE.floorC,
    theoBlackout: blackout,
    theo: (state.session.showTheo || settled) && !blackout ? { call: Math.round(mk.call), put: Math.round(mk.put), sd: Math.round(mk.sd), dCall: mk.dCall, dPut: mk.dPut } : null,
    books,
    headlines: headlinesUpTo(round, tt),
    settleS: settled ? round.settleS : null,
    scenario: settled ? { key: round.world.scenario, name: SCENARIOS[round.world.scenario]?.name, blurb: SCENARIOS[round.world.scenario]?.blurb } : null,
    bots: { makers: round.bots.cfg.makers, takers: round.bots.cfg.takers },
  };
}

function marketView(state, sid) {
  const round = state.round;
  if (!round) return null;
  const out = {};
  for (const k of BOOK_ORDER) {
    const b = round.books[k];
    out[k] = {
      ...bookLevels(round, k, sid),
      last: b.last,
      bestBid: bestBid(round, k),
      bestAsk: bestAsk(round, k),
      volume: b.volume,
      tape: b.tape.slice(0, 14).map((x) => ({ s: x.s, px: x.px, qty: x.qty, ts: x.ts, aggr: x.aggr })),
    };
  }
  return out;
}

function acctView(state, acct, now) {
  const round = state.round;
  const t = elapsed(round, now);
  const mk = marks(round, t, state.session.impliedSdC);
  const settled = round.settleS != null;
  const pw = settled ? null : powers(round, t, acct);
  const sc = scoreOf(round, acct, mk);
  const pos = settled ? acct.settledPos ?? zeroPos() : acct.pos;
  const out = {
    role: acct.role,
    cashC: acct.cash,
    pos: { ...pos },
    startC: acct.startC,
    creditC: acct.creditC,
    freeC: pw?.freeC ?? null,
    worstS: pw?.worstS ?? null,
    deltaBbl: settled ? 0 : deltaBbl(acct, mk),
    joinedT: acct.joinedT,
    ...sc,
    orders: myOrders(round, acct.seatId)
      .map((o) => ({ id: o.id, mkt: o.mkt, side: o.side, px: o.px, qty: o.qty, by: o.by }))
      .sort((a, b) => BOOK_ORDER.indexOf(a.mkt) - BOOK_ORDER.indexOf(b.mkt) || b.px - a.px),
    volume: acct.volume,
  };
  if (acct.role === "mm") {
    const lk = state.status === "live" ? newsLock(round, t) : null;
    out.mm = { lock: lk ? { left: Math.round(lk.left * 10) / 10, until: round.liveAt + lk.until * 1000 } : null, ...quoteStatus(round, acct.seatId), rebateC: acct.rebateC, sec: acct.rebateSec, minLots: SCORING.mmMinLots, maxWidthC: SCORING.mmMaxWidthC, oneC: SCORING.mmOneSideC, bothC: SCORING.mmBothSideC };
  }
  if (acct.role === "analyst") {
    const cfg = state.session.analyst;
    const key = acct.seatId;
    const tt = Math.floor(t);
    out.analyst = {
      takeLots: acct.takeLots,
      bonusC: acct.takeBonusC,
      capC: SCORING.analystTakeCapC,
      perLotC: SCORING.analystTakeC,
      accuracy: cfg.accuracy,
      forecasts: state.status === "live" || settled ? analystForecasts(round.world, key, settled ? round.world.T : tt, { accuracy: cfg.accuracy, every: cfg.forecastEverySec }).slice(-6) : [],
      whispers: state.status === "live" ? analystWhispers(round.world, key, tt, { accuracy: cfg.accuracy, lead: cfg.whisperLeadSec }).slice(-6) : [],
    };
  }
  if (acct.role === "producer") {
    const tt = Math.floor(t);
    const w = round.world;
    const arrivals = (w.prod?.arrivals ?? []).filter((a) => a.t <= tt && a.t > (acct.joinedT ?? 0) - 1).slice(-6).reverse();
    out.producer = {
      ...sc.hedge,
      arrivals,
      upcoming: (w.prod?.arrivals ?? []).filter((a) => a.t > t && a.t <= t + 45).slice(0, 4).map((a) => ({ in: Math.round((a.t - t) * 10) / 10, bbl: a.bbl })),
      trucks: (w.prod?.arrivals ?? []).filter((a) => a.t <= tt).length,
      lambda: w.prod?.lambda ?? 0,
      meanBbl: w.prod?.meanBbl ?? 0,
      bandPct: SCORING.producerBand * 100,
      penaltyC: SCORING.producerPenaltyC,
    };
  }
  return out;
}

/** Live role tables for the current round, and the session table. */
function boards(state, now) {
  const round = state.round;
  const seats = state.seats;
  let roleRows = [];
  let livePts = {};
  if (round) {
    const t = elapsed(round, now);
    const mk = marks(round, t, state.session.impliedSdC);
    roleRows = Object.values(round.accounts)
      .filter((a) => !a.bot && seats[a.seatId])
      .map((a) => ({ seatId: a.seatId, name: seats[a.seatId].name, role: a.role, volume: a.volume, ...scoreOf(round, a, mk) }));
    livePts = round.results ? {} : rolePoints(roleRows);
    for (const r of roleRows) {
      const p = round.results?.find((x) => x.seatId === r.seatId) ?? livePts[r.seatId];
      r.points = p?.points ?? null;
      r.rank = p?.rank ?? null;
      r.of = p?.of ?? null;
    }
  }
  const byRole = Object.fromEntries(ROLE_ORDER.map((r) => [r, roleRows.filter((x) => x.role === r).sort((a, b) => (b.points ?? 0) - (a.points ?? 0) || b.scoreC - a.scoreC)]));
  const settledThis = !!round?.results;
  const overall = Object.values(seats)
    .map((s) => {
      const banked = Object.values(s.points).reduce((a, b) => a + b, 0);
      const live = !settledThis && livePts[s.id] ? livePts[s.id].points : null;
      return {
        seatId: s.id,
        name: s.name,
        members: s.members.length,
        points: banked,
        livePoints: live,
        rounds: Object.keys(s.points).length,
        byRound: s.points,
        roles: s.roles,
        role: round?.accounts[s.id]?.role ?? null,
      };
    })
    .filter((r) => r.members > 0 || r.rounds > 0)
    .sort((a, b) => b.points + (b.livePoints ?? 0) - (a.points + (a.livePoints ?? 0)) || a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, place: i + 1 }));
  return { byRole, overall };
}

function seatView(state, seat) {
  if (!seat) return null;
  return {
    id: seat.id,
    name: seat.name,
    code: seat.code,
    members: seat.members.map((pid) => state.players[pid]?.name).filter(Boolean),
    max: state.session.seatSize,
    points: seat.points,
    roles: seat.roles,
    total: Object.values(seat.points).reduce((a, b) => a + b, 0),
  };
}


/** Market makers can't touch their quotes while the headline is still landing. */
function checkNewsLock(state, seatId, now) {
  const acct = state.round?.accounts[seatId];
  if (!acct || acct.role !== "mm" || state.status !== "live") return;
  const lock = newsLock(state.round, elapsed(state.round, now));
  if (lock) throw httpError(423, `📵 your desk is still reading the headline — locked ${lock.left.toFixed(1)}s more`, "news-lock");
}

/* ── the router ───────────────────────────────────────────────────────── */

export async function handle(method, route, body, query, nowArg) {
  const now = nowArg ?? Date.now();
  switch (`${method} ${route}`) {
    case "GET health": {
      const { state } = await readMarket();
      return { ok: true, game: "ndtceg", kv: kv.KV_MODE, persistent: kv.KV_PERSISTENT, secret: SECRET_FROM, status: state?.status ?? "none", audit: state ? auditRound(state) : [] };
    }

    case "GET rules":
      return { rules: RULES_TEXT, roles: ROLE_ORDER.map((r) => ROLES[r]), books: BOOK_ORDER.map((k) => BOOKS[k]), scoring: SCORING, limits: { maxLotsPerOrder: LIMITS.maxLotsPerOrder }, startingValueC: STARTING_VALUE_C };

    case "GET config": {
      const state = await readAdvanced(now);
      if (!state) return { session: null, round: { status: "idle", serverNow: now, version: GAME_VERSION }, persistent: kv.KV_PERSISTENT };
      return { session: publicSession(state), round: publicRound(state, now), persistent: kv.KV_PERSISTENT };
    }

    case "POST join": {
      const name = String(body.name ?? "").trim().replace(/\s+/g, " ");
      const deviceId = String(body.deviceId ?? "").slice(0, 64);
      if (!deviceId || deviceId.length < 8) throw httpError(400, "this browser could not be identified — enable storage and reload");
      if (name.length < LIMITS.nameMin || name.length > LIMITS.nameMax) throw httpError(400, `your name must be ${LIMITS.nameMin}–${LIMITS.nameMax} characters`);
      if (!slug(name)) throw httpError(400, "your name needs some letters or numbers");
      rateLimit(`join:${query.__ip}`, 150, 60_000);
      return tx((state, out) => {
        const existing = state.devices[deviceId];
        if (existing && state.players[existing]) {
          out.readOnly = true;
          const p = state.players[existing];
          return { playerId: p.id, token: playerToken(p.id), name: p.name, rejoined: true };
        }
        if (state.status === "final") throw httpError(409, "this session is over", "over");
        for (const o of Object.values(state.players)) if (slug(o.name) === slug(name)) throw httpError(409, "someone already took that name — pick another", "name-taken");
        if (Object.keys(state.players).length >= 400) throw httpError(409, "the session is full");
        const pid = rid(6);
        state.players[pid] = { id: pid, name, device: deviceId, seatId: null, joinedAt: now };
        state.devices[deviceId] = pid;
        // Individuals: your seat is you.
        if (state.session.seatSize === 1) {
          let seatName = name;
          if (Object.values(state.seats).some((s) => slug(s.name) === slug(seatName))) seatName = `${name.slice(0, 15)} ${rid(1)}`;
          const seat = createSeat(state, seatName, pid, now);
          dealLate(state, seat, now);
        }
        return { playerId: pid, token: playerToken(pid), name, rejoined: false };
      });
    }

    case "GET state": {
      const state = await readAdvanced(now);
      if (!state) throw httpError(409, "no session yet", "no-session");
      const p = requirePlayer(state, query);
      const seat = p.seatId ? state.seats[p.seatId] : null;
      // Bring the meters up to now on this read-only copy, for display.
      if (state.status === "live") accrue(state, now, state.session.impliedSdC);
      const acct = seat && state.round?.accounts[seat.id];
      const since = Number(query.since ?? 0) || 0;
      return {
        session: publicSession(state),
        round: publicRound(state, now),
        me: { id: p.id, name: p.name },
        seat: seatView(state, seat),
        acct: acct ? acctView(state, acct, now) : null,
        market: marketView(state, seat?.id),
        boards: boards(state, now),
        fills: acct ? acct.fills.filter((f) => f.s > since) : [],
        seq: state.seq,
      };
    }

    case "POST seat/create": {
      rateLimit(`seat:${body.playerId}`, 12, 60_000);
      return tx((state) => {
        const p = requirePlayer(state, body);
        if (p.seatId) throw httpError(409, "you already have a seat");
        if (state.status === "final") throw httpError(409, "this session is over");
        const seat = createSeat(state, body.name, p.id, now);
        const role = dealLate(state, seat, now);
        return { seat: seatView(state, seat), role };
      });
    }

    case "POST seat/join": {
      rateLimit(`seat:${body.playerId}`, 20, 60_000);
      return tx((state) => {
        const p = requirePlayer(state, body);
        if (p.seatId) throw httpError(409, "you already have a seat");
        const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const seat = state.seats[state.codes[code]];
        if (!seat) throw httpError(404, "no seat has that code");
        if (seat.members.length >= state.session.seatSize) throw httpError(409, `${seat.name} is full (${state.session.seatSize} max)`);
        seat.members.push(p.id);
        p.seatId = seat.id;
        const role = dealLate(state, seat, now);
        return { seat: seatView(state, seat), role };
      });
    }

    case "POST seat/leave": {
      return tx((state) => {
        const p = requirePlayer(state, body);
        const seat = p.seatId ? state.seats[p.seatId] : null;
        if (!seat) throw httpError(409, "you have no seat");
        if (state.session.seatSize === 1) throw httpError(409, "individual seats can't be left");
        if (state.round?.accounts[seat.id] && seat.members.length === 1 && (state.status === "live" || state.status === "spin")) throw httpError(409, "you're the last one on this seat mid-round — wait for the bell");
        seat.members = seat.members.filter((m) => m !== p.id);
        p.seatId = null;
        return { ok: true };
      });
    }

    case "POST order": {
      rateLimit(`order:${body.playerId}`, 40, 5_000, "too many orders — slow down");
      const mkt = String(body.mkt ?? "");
      const side = body.side === "B" || body.side === "A" ? body.side : null;
      const px = Math.round(Number(body.px));
      const qty = Math.round(Number(body.qty));
      return tx((state) => {
        applyDue(state, now);
        const p = requirePlayer(state, body);
        if (!p.seatId) throw httpError(409, "get a seat first");
        if (!side) throw httpError(400, "bad side");
        checkNewsLock(state, p.seatId, now);
        accrue(state, now, state.session.impliedSdC);
        const r = placeOrder(state, p.seatId, mkt, side, px, qty, now, { by: p.name });
        return { ok: true, filled: r.filled, resting: r.resting ? { id: r.resting.id, qty: r.resting.qty } : null, canceled: r.canceled, selfCanceled: r.selfCanceled, trades: r.trades.length };
      });
    }

    case "POST cancel": {
      rateLimit(`cancel:${body.playerId}`, 60, 5_000);
      return tx((state) => {
        applyDue(state, now);
        const p = requirePlayer(state, body);
        if (!state.round || !p.seatId) throw httpError(409, "nothing to cancel");
        checkNewsLock(state, p.seatId, now);
        accrue(state, now, state.session.impliedSdC);
        if (body.all) return cancelAll(state.round, p.seatId, body.mkt ?? null);
        if (body.id != null) return cancelOrder(state.round, p.seatId, Number(body.id));
        return cancelLevel(state.round, p.seatId, String(body.mkt), body.side, Math.round(Number(body.px)));
      });
    }

    case "GET board": {
      const state = await readAdvanced(now);
      if (!state) return { session: null, round: { status: "idle", serverNow: now } };
      if (state.status === "live") accrue(state, now, state.session.impliedSdC);
      return { session: publicSession(state), round: publicRound(state, now), market: marketView(state, null), boards: boards(state, now) };
    }

    /* ── admin ── */
    case "POST admin/auth": {
      rateLimit(`admin:${query.__ip}`, 12, 60_000, "too many attempts — wait a minute");
      const h = await adminHash();
      if (sha(String(body.password ?? "")) !== h) throw httpError(401, "wrong password");
      return { token: adminTokenFor(h) };
    }
    case "POST admin/password": {
      await requireAdmin(body);
      if (!body.password || String(body.password).length < 3) throw httpError(400, "password too short");
      const h = sha(String(body.password));
      await kv.set(ADMIN_HASH, h);
      return { token: adminTokenFor(h) };
    }

    /** A brand-new session. Everyone re-joins (their device remembers them only within a session). */
    case "POST admin/session": {
      await requireAdmin(body);
      const prev = (await readMarket({ fresh: true })).state;
      const params = readSessionParams(body);
      const doc = newSessionDoc(params, now);
      if (body.keepPlayers && prev) {
        // Carry people (and, for teams, their seats) into the new session with no points.
        doc.players = Object.fromEntries(Object.entries(prev.players).map(([k, p]) => [k, { ...p, seatId: null }]));
        doc.devices = { ...prev.devices };
        for (const s of Object.values(prev.seats)) {
          const members = s.members.filter((m) => doc.players[m]);
          if (!members.length) continue;
          if (params.seatSize === 1 && members.length > 1) continue;
          doc.seats[s.id] = { id: s.id, name: s.name, code: s.code, members: members.slice(0, params.seatSize), createdAt: now, joinedRound: 1, points: {}, roles: {}, scores: {} };
          doc.codes[s.code] = s.id;
          for (const m of doc.seats[s.id].members) doc.players[m].seatId = s.id;
        }
        if (params.seatSize === 1) for (const p of Object.values(doc.players)) if (!p.seatId) createSeat(doc, p.name, p.id, now);
      }
      if (prev?.session) await kv.pushCapped(ARCHIVE, { session: prev.session, seats: Object.values(prev.seats).map((s) => ({ name: s.name, points: s.points })) }, 10);
      await replaceMarket(doc);
      return { ok: true, session: publicSession(doc) };
    }

    case "POST admin/settings": {
      await requireAdmin(body);
      return tx((state) => {
        const ss = state.session;
        const next = readSessionParams({ ...body, name: body.name ?? ss.name }, ss);
        // Seat size can only change while nobody is seated in a team.
        if (next.seatSize !== ss.seatSize && Object.values(state.seats).some((s) => s.members.length > 1)) next.seatSize = ss.seatSize;
        Object.assign(ss, { ...next, roundNo: ss.roundNo, history: ss.history, id: ss.id, createdAt: ss.createdAt });
        if (state.round && state.status !== "settled") {
          state.round.bots.cfg = { ...ss.bots };
          if (state.status === "live") scheduleBots(state.round, now);
        }
        return { ok: true, session: publicSession(state) };
      });
    }

    case "POST admin/deal": {
      await requireAdmin(body);
      return tx((state) => {
        if (!(state.status === "lobby" || state.status === "settled")) throw httpError(409, `can't deal from ${state.status}`);
        if (state.session.roundNo >= state.session.rounds && !body.extra) throw httpError(409, "all planned rounds are done — add rounds in settings or finish the session");
        dealRound(state, now, body.scenario);
        return { ok: true, round: publicRound(state, now) };
      });
    }

    /** Settle now, at current spot (the round's clock jumps to the bell). */
    case "POST admin/end": {
      await requireAdmin(body);
      return tx((state) => {
        if (state.status === "spin") {
          state.round = null;
          state.status = "lobby";
          return { ok: true, aborted: true };
        }
        if (state.status !== "live") throw httpError(409, "no live round");
        const r = state.round;
        const t = Math.floor(elapsed(r, now));
        accrue(state, now, state.session.impliedSdC);
        r.world.T = Math.max(1, t);
        r.world.path = r.world.path.slice(0, r.world.T + 1);
        if (r.world.fair) r.world.fair = r.world.fair.slice(0, r.world.T + 1);
        if (r.world.noise) r.world.noise = r.world.noise.slice(0, r.world.T + 1);
        if (r.world.ou) r.world.ou = r.world.ou.slice(0, r.world.T + 1);
        r.endsAt = now;
        finishRound(state, now);
        return { ok: true };
      });
    }

    case "POST admin/lobby": {
      await requireAdmin(body);
      return tx((state) => {
        if (state.status === "live" || state.status === "spin") throw httpError(409, "end the round first");
        state.status = state.session.roundNo >= state.session.rounds && body.final !== false ? "final" : "lobby";
        if (body.final === true) state.status = "final";
        return { ok: true, status: state.status };
      });
    }

    case "POST admin/reopen": {
      await requireAdmin(body);
      return tx((state) => {
        if (state.status !== "final") throw httpError(409, "the session isn't closed");
        state.status = "settled";
        return { ok: true };
      });
    }

    /** Fire a shock right now: a jump (dollars) with a headline, gliding in. */
    case "POST admin/shock": {
      await requireAdmin(body);
      return tx((state) => {
        if (state.status !== "live") throw httpError(409, "no live round");
        const r = state.round;
        accrue(state, now, state.session.impliedSdC);
        const t = Math.ceil(elapsed(r, now)) + 1;
        if (t >= r.world.T) throw httpError(409, "too close to the bell");
        const head = String(body.head ?? "").trim().slice(0, 90) || "BREAKING: market-moving headline";
        const sub = String(body.sub ?? "").trim().slice(0, 140);
        const unlock = !!body.unlockNeg;
        const shock = {
          id: `m${r.world.manual.length + 1}`,
          t,
          jumpC: body.to != null ? null : Math.round(clamp(numOr(body.jump, 0), -150, 150) * 100),
          targetC: body.to != null ? Math.round(clamp(numOr(body.to, 0), -60, 199) * 100) : null,
          glide: Math.round(clamp(numOr(body.glide, 4), 1, 30)),
          sev: Math.round(clamp(numOr(body.sev, 2), 1, 3)),
          head,
          sub,
          cat: unlock ? "negative" : String(body.cat ?? "news").slice(0, 20),
          unlockNeg: unlock,
        };
        r.world.manual.push(shock);
        r.world.path = computePath(r.world);
        return { ok: true, shock };
      });
    }

    case "POST admin/negative": {
      await requireAdmin(body);
      return tx((state) => {
        if (state.status !== "live") throw httpError(409, "no live round");
        const r = state.round;
        const t = Math.ceil(elapsed(r, now)) + 1;
        r.world.manual.push({ id: `m${r.world.manual.length + 1}`, t, jumpC: 0, glide: 1, sev: 3, head: "EXCHANGE ENABLES NEGATIVE PRICES", sub: "The clearing house switches option models to Bachelier. Below zero is now on the table.", cat: "negative", unlockNeg: true });
        r.world.path = computePath(r.world);
        return { ok: true };
      });
    }

    case "POST admin/sims": {
      await requireAdmin(body);
      return tx((state) => {
        const n = Math.round(clamp(numOr(body.count, 8), 0, 12));
        if (n === 0) return { ok: true, removed: removeSims(state) };
        const added = addSims(state, n, now);
        return { ok: true, added };
      });
    }

    case "POST admin/kick": {
      await requireAdmin(body);
      return tx((state) => {
        const p = state.players[body.playerId];
        if (!p) throw httpError(404, "no such player");
        const seat = p.seatId ? state.seats[p.seatId] : null;
        if (seat) {
          seat.members = seat.members.filter((m) => m !== p.id);
          if (state.round?.accounts[seat.id] && !seat.members.length) cancelAll(state.round, seat.id);
        }
        delete state.devices[p.device];
        delete state.players[p.id];
        return { ok: true };
      });
    }

    case "POST admin/reset": {
      await requireAdmin(body);
      await kv.del(MKT, MKTV);
      cached = { value: null, version: "", at: 0 };
      return { ok: true };
    }

    case "GET admin/inspect": {
      await requireAdmin(query);
      const base = { persistent: kv.KV_PERSISTENT, kv: kv.KV_MODE, secret: SECRET_FROM, scenarios: SCENARIO_ORDER.map((k) => ({ key: k, name: SCENARIOS[k].name, blurb: SCENARIOS[k].blurb })), defaults: DEFAULTS };
      const state = await readAdvanced(now);
      if (!state) return { ...base, session: null, round: { status: "idle", serverNow: now } };
      if (state.status === "live") accrue(state, now, state.session.impliedSdC);
      const r = state.round;
      return {
        ...base,
        session: { ...publicSession(state), scenario: state.session.scenario, bots: state.session.bots, impliedSdC: state.session.impliedSdC, spinSeconds: state.session.spinSeconds, revealSeconds: state.session.revealSeconds ?? DEFAULTS.revealSeconds, tutorialSeconds: state.session.tutorialSeconds ?? DEFAULTS.tutorialSeconds },
        round: publicRound(state, now),
        market: marketView(state, null),
        boards: boards(state, now),
        audit: auditRound(state),
        world: r
          ? {
              scenario: r.world.scenario,
              scenarioName: SCENARIOS[r.world.scenario]?.name,
              T: r.world.T,
              s0: r.world.s0,
              S: r.world.path[r.world.T],
              path: r.world.path.filter((_, i) => i % Math.max(1, Math.ceil(r.world.path.length / 300)) === 0),
              shocks: [...r.world.shocks, ...r.world.manual].sort((a, b) => a.t - b.t).map((s) => ({ id: s.id, t: s.t, head: s.head, sev: s.sev, jumpC: s.jumpC, targetC: s.targetC, unlockNeg: s.unlockNeg })),
            }
          : null,
        players: Object.values(state.players).map((p) => ({ id: p.id, name: p.name, sim: !!p.sim, seat: p.seatId ? state.seats[p.seatId]?.name : null })),
        sims: Object.values(state.players).filter((p) => p.sim).length,
        seats: Object.values(state.seats).map((s) => ({ id: s.id, name: s.name, code: s.code, members: s.members.map((m) => state.players[m]?.name).filter(Boolean), role: r?.accounts[s.id]?.role ?? null, points: s.points })),
      };
    }

    default:
      throw httpError(404, `no route: ${method} ${route}`);
  }
}

const MAX_BODY = 32 * 1024;

export async function nodeHandler(req, res, route) {
  try {
    let body = {};
    if (req.method === "POST") {
      if (req.body !== undefined && req.body !== null) {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;
      } else {
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > MAX_BODY) throw httpError(413, "request too large");
          chunks.push(c);
        }
        const raw = Buffer.concat(chunks).toString("utf8");
        body = raw ? JSON.parse(raw) : {};
      }
    }
    const url = new URL(req.url, "http://x");
    const query = Object.fromEntries(url.searchParams);
    // Trust only headers our hosts set (Vercel, Cloudflare tunnel); a client can forge X-Forwarded-For.
    query.__ip = req.headers["x-vercel-forwarded-for"] || req.headers["cf-connecting-ip"] || req.headers["x-real-ip"] || req.socket?.remoteAddress || "anon";
    const result = await handle(req.method, route, body, query);
    res.statusCode = 200;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result));
  } catch (e) {
    const status = e.status ?? (e instanceof EngineError ? 400 : 500);
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (status >= 500) console.error("[ndtceg api]", e);
    res.end(JSON.stringify({ error: e.message ?? "server error", code: e.code ?? null }));
  }
}
