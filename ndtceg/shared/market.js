/**
 * The world the books trade on: the spot path, its shocks, the option theo,
 * and the private signals the roles get. Pure and deterministic — every
 * function is keyed off the round's seed, so the server and the tests agree
 * on exactly what happens, and nothing about the future ever needs to be
 * stored where a client could read it.
 *
 * ── The path ─────────────────────────────────────────────────────────────
 * spot(t), one value a second for t = 0 … T, in cents per barrel:
 *   - a Gaussian random walk (σ ≈ 18¢ per √second, about ±$3.70 over 7 min),
 *   - plus the scenario's SHOCKS: jumps that land at a scripted second and
 *     glide in over a few seconds (a crash takes 15–20 s to play out),
 *   - floored at $0 until negative prices are enabled, then at −$60,
 *     capped at $200.
 * Settlement S is spot(T).
 *
 * ── The theo ─────────────────────────────────────────────────────────────
 * Options are priced with the BACHELIER (normal) model, not Black–Scholes —
 * which is exactly what CME switched to in April 2020, because lognormal
 * models cannot price an underlying that goes negative. The public vol is a
 * fixed implied 1-sd move over the whole round; it knows nothing of the
 * scenario.
 */

import { rngFrom, gaussian } from "./rng.js";
import { PRICE, DEFAULTS } from "./rules.js";

/* ── maths ────────────────────────────────────────────────────────────── */

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |err| < 1.5e-7). */
export function Phi(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
export const phi = (x) => Math.exp(-(x * x) / 2) / Math.sqrt(2 * Math.PI);

/**
 * Bachelier theo and delta for both options, in cents. `sd` is the 1-sd move
 * of spot between now and the bell (cents). At sd → 0 it is intrinsic value.
 */
export function bachelier(S, K, sd) {
  if (!(sd > 1e-6)) {
    return { call: Math.max(S - K, 0), put: Math.max(K - S, 0), dCall: S > K ? 1 : 0, dPut: S < K ? -1 : 0 };
  }
  const d = (S - K) / sd;
  const call = (S - K) * Phi(d) + sd * phi(d);
  const put = call - (S - K);
  return { call, put, dCall: Phi(d), dPut: Phi(d) - 1 };
}

/** The public 1-sd move from second `t` to the bell. */
export function remainingSd(impliedSdC, t, T) {
  return impliedSdC * Math.sqrt(Math.max(0, T - t) / Math.max(1, T));
}

/* ── the shock deck ───────────────────────────────────────────────────── */

/**
 * The places and players are invented. The mechanics are real: chokepoint
 * blockades, cartel price wars, storage running out, hurricanes in the Gulf.
 */
const SMALL_UP = [
  ["Weekly inventories draw 6M barrels more than expected", "Tanks are emptying faster than anyone modelled."],
  ["Hurricane Ida-class storm enters the Gulf", "Offshore rigs evacuated; 1.2M bbl/day shut in."],
  ["Refinery fire in the Midwest", "Crude buyers scramble for replacement barrels."],
  ["OPAX+ hints at deeper production cuts", "The cartel's chair says 'all options are on the table'."],
  ["Pipeline leak shuts 400k bbl/day", "Repair crews say a week, minimum."],
  ["Factory data surprises to the upside", "Demand outlook revised higher across the board."],
];
const SMALL_DOWN = [
  ["Surprise inventory build of 8M barrels", "Storage is filling. Traders head for the exits."],
  ["OPAX+ member caught pumping over quota", "Rumours the cartel's discipline is cracking."],
  ["Recession fears hit global equities", "Risk-off: commodities sold with everything else."],
  ["Mild winter forecast slashes heating demand", "Distillate cracks collapse."],
  ["Shale output hits an all-time record", "Rig counts up for the ninth straight week."],
  ["Strong dollar weighs on commodities", "Dollar index at a 20-year high."],
];

/**
 * A scenario is a list of shock templates. Each one lands somewhere in its
 * time window [a, b] (fractions of the round) with a jump drawn from [lo, hi]
 * dollars. `to` instead of lo/hi means "drive spot TO this level" (dollars).
 * `p` < 1 makes a shock optional.
 */
export const SCENARIOS = {
  choppy: {
    key: "choppy",
    name: "Choppy Tape",
    blurb: "A normal week. Small headlines both ways.",
    build: (rand) => {
      const n = 4 + Math.floor(rand() * 3);
      const out = [];
      for (let i = 0; i < n; i++) {
        const up = rand() < 0.5;
        const [h, sub] = pick(rand, up ? SMALL_UP : SMALL_DOWN);
        const a = 0.06 + (i / n) * 0.86;
        out.push({ a, b: a + 0.8 / n, lo: up ? 2 : -6, hi: up ? 6 : -2, glide: 3, sev: 1, head: h, sub, cat: up ? "supply" : "demand" });
      }
      return out;
    },
  },
  strait: {
    key: "strait",
    name: "Strait Crisis",
    blurb: "Tension at the world's busiest oil chokepoint.",
    build: (rand) => [
      { a: 0.08, b: 0.16, lo: 2, hi: 4, glide: 4, sev: 1, head: "Valdorian navy drills near the Kessra Strait", sub: "A fifth of the world's seaborne oil passes through it.", cat: "geopolitics" },
      { a: 0.25, b: 0.34, lo: 5, hi: 9, glide: 5, sev: 2, head: "Tanker seized in the Kessra Strait", sub: "Insurers pull war-risk cover for the whole region.", cat: "geopolitics" },
      { a: 0.46, b: 0.56, lo: 18, hi: 32, glide: 8, sev: 3, head: "VALDORIA DECLARES A BLOCKADE OF THE KESSRA STRAIT", sub: "Seventeen million barrels a day are trapped behind it.", cat: "war" },
      rand() < 0.5
        ? { a: 0.66, b: 0.76, lo: -9, hi: -5, glide: 5, sev: 2, head: "Emergency strategic reserve release announced", sub: "Importers pledge 120M barrels over 60 days.", cat: "policy" }
        : { a: 0.66, b: 0.76, lo: 4, hi: 8, glide: 4, sev: 2, head: "Pipeline bypass sabotaged", sub: "The only land route around the strait is offline.", cat: "war" },
      { a: 0.84, b: 0.92, lo: -12, hi: -5, glide: 6, sev: 2, head: "Ceasefire talks open in a neutral capital", sub: "Shipping lanes could reopen within days.", cat: "geopolitics", p: 0.55 },
    ],
  },
  pandemic: {
    key: "pandemic",
    name: "Black Swan",
    blurb: "The world stops moving. Where does the oil go?",
    build: (rand) => [
      { a: 0.08, b: 0.14, lo: -6, hi: -3, glide: 4, sev: 1, head: "Novel respiratory virus reported in Karesh port city", sub: "Health officials 'monitoring the situation'.", cat: "demand" },
      { a: 0.22, b: 0.3, lo: -16, hi: -10, glide: 14, sev: 3, head: "GLOBAL LOCKDOWNS — AIR TRAVEL DOWN 90%", sub: "Demand falls by a third overnight.", cat: "pandemic" },
      { a: 0.36, b: 0.44, lo: -14, hi: -8, glide: 6, sev: 2, head: "OPAX+ talks collapse — price war declared", sub: "The cartel's biggest members open the taps to grab market share.", cat: "cartel" },
      { a: 0.5, b: 0.56, lo: -10, hi: -6, glide: 6, sev: 2, head: "Cushion Hub storage passes 95%", sub: "Tank farms booked solid. Floating storage rates triple.", cat: "storage" },
      { a: 0.6, b: 0.66, lo: -6, hi: -3, glide: 3, sev: 3, head: "EXCHANGE ENABLES NEGATIVE PRICES", sub: "The clearing house switches option models to Bachelier. Below zero is now on the table.", cat: "negative", unlockNeg: true },
      { a: 0.8, b: 0.88, to: [-45, -15], glide: 18, sev: 3, head: "NO STORAGE LEFT — LONGS DUMP AT ANY PRICE", sub: "Holders who can't take delivery pay buyers to take barrels off their hands.", cat: "negative" },
      { a: 0.92, b: 0.96, lo: 5, hi: 14, glide: 5, sev: 2, head: "Bargain hunters book tankers", sub: "Some buyers find storage at sea.", cat: "storage", p: 0.5 },
    ],
  },
  whipsaw: {
    key: "whipsaw",
    name: "Whipsaw",
    blurb: "Up hard. Down harder. Maybe.",
    build: (rand) => [
      { a: 0.12, b: 0.22, lo: 12, hi: 20, glide: 6, sev: 3, head: "CAT-5 HURRICANE ON COURSE FOR GULF REFINERY ROW", sub: "A quarter of national refining capacity in the cone.", cat: "weather" },
      { a: 0.32, b: 0.4, lo: 2, hi: 6, glide: 3, sev: 1, head: "Gasoline futures limit up", sub: "Panic buying at the pump.", cat: "weather" },
      { a: 0.5, b: 0.6, lo: -26, hi: -15, glide: 8, sev: 3, head: "HURRICANE VEERS OUT TO SEA", sub: "Refineries never shut. Everyone who bought the storm sells it.", cat: "weather" },
      { a: 0.72, b: 0.82, lo: -6, hi: 6, glide: 4, sev: 1, head: "Weekly inventory report in line with forecasts", sub: "Traders square up into the close.", cat: "data" },
    ],
  },
  cartel: {
    key: "cartel",
    name: "Cartel Games",
    blurb: "OPAX+ meets. Nobody trusts anybody.",
    build: (rand) => {
      const cut = rand() < 0.6;
      return [
        { a: 0.1, b: 0.18, lo: 2, hi: 5, glide: 3, sev: 1, head: "OPAX+ ministers arrive for an emergency meeting", sub: "Delegates refuse to comment on the agenda.", cat: "cartel" },
        cut
          ? { a: 0.35, b: 0.45, lo: 8, hi: 15, glide: 5, sev: 2, head: "OPAX+ ANNOUNCES SURPRISE 2M BBL/DAY CUT", sub: "The biggest reduction since 2008.", cat: "cartel" }
          : { a: 0.35, b: 0.45, lo: -15, hi: -8, glide: 5, sev: 2, head: "OPAX+ MEETING ENDS WITHOUT A DEAL", sub: "Members free to pump at will from next month.", cat: "cartel" },
        { a: 0.55, b: 0.65, lo: cut ? -7 : 3, hi: cut ? -3 : 7, glide: 4, sev: 1, head: cut ? "Two members signal they won't comply" : "Largest member pledges unilateral restraint", sub: "The market doubts the follow-through.", cat: "cartel" },
        { a: 0.75, b: 0.85, lo: -5, hi: 5, glide: 3, sev: 1, ...pickObj(rand, SMALL_UP, SMALL_DOWN) },
      ];
    },
  },
};

export const SCENARIO_ORDER = ["choppy", "strait", "pandemic", "whipsaw", "cartel"];
/** "random" draws one, with the crash rarer than the rest. */
const RANDOM_WEIGHTS = { choppy: 3, strait: 2, pandemic: 1.5, whipsaw: 2, cartel: 2 };

function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length)];
}
function pickObj(rand, ups, downs) {
  const up = rand() < 0.5;
  const [head, sub] = pick(rand, up ? ups : downs);
  return { head, sub, cat: up ? "supply" : "demand" };
}

export function resolveScenario(key, rand) {
  if (key && SCENARIOS[key]) return key;
  const total = Object.values(RANDOM_WEIGHTS).reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (const [k, w] of Object.entries(RANDOM_WEIGHTS)) {
    r -= w;
    if (r <= 0) return k;
  }
  return "choppy";
}

/* ── building a round ─────────────────────────────────────────────────── */

const SIGMA_C = 18; // cents per √second

/**
 * Everything the round will do, from its seed: the scenario, the opening
 * spot, the strike, the shocks (with their seconds and jumps fixed) and the
 * per-second path. Stored server-side only.
 */
export function buildWorld(seed, { scenario = "random", T = DEFAULTS.roundSeconds } = {}) {
  const rand = rngFrom(`world|${seed}`);
  const key = resolveScenario(scenario, rand);
  const s0 = Math.round((62 + rand() * 16) * 100); // $62 – $78
  const K = Math.round(s0 / 500) * 500; // nearest $5
  const templates = SCENARIOS[key].build(rand).filter((tpl) => tpl.p == null || rand() < tpl.p);
  const shocks = templates.map((tpl, i) => {
    const t = Math.max(3, Math.min(T - 4, Math.round((tpl.a + rand() * (tpl.b - tpl.a)) * T)));
    const jump = tpl.to ? null : Math.round((tpl.lo + rand() * (tpl.hi - tpl.lo)) * 100);
    const target = tpl.to ? Math.round((tpl.to[0] + rand() * (tpl.to[1] - tpl.to[0])) * 100) : null;
    return {
      id: `s${i + 1}`,
      t,
      jumpC: jump,
      targetC: target,
      glide: tpl.glide ?? 3,
      sev: tpl.sev ?? 1,
      head: tpl.head,
      sub: tpl.sub,
      cat: tpl.cat ?? "news",
      unlockNeg: !!tpl.unlockNeg,
    };
  });
  shocks.sort((a, b) => a.t - b.t);
  const noise = Array.from({ length: T + 1 }, () => Math.round(gaussian(rand) * SIGMA_C));
  const world = { seed, scenario: key, T, s0, K, shocks, noise, path: null, manual: [] };
  world.path = computePath(world);
  return world;
}

/** Is negative pricing switched on at second t? */
export function negAt(world, t, forced = false) {
  if (forced) return true;
  return world.shocks.some((s) => s.unlockNeg && s.t <= t) || world.manual.some((s) => s.unlockNeg && s.t <= t);
}

/**
 * Walk the path. Jumps glide in linearly over `glide` seconds; a `target`
 * shock resolves its jump against wherever spot is when it lands, so "drive
 * to −$30" means −$30 whatever happened before.
 */
export function computePath(world, forcedNegAt = null) {
  const { T, s0, noise } = world;
  const all = [...world.shocks, ...world.manual].sort((a, b) => a.t - b.t);
  const path = new Array(T + 1);
  let base = s0; // the walk without pending glides
  const pending = []; // { start, glide, total, applied }
  let k = 0;
  let negOn = false;
  for (let t = 0; t <= T; t++) {
    if (t > 0) base += noise[t];
    while (k < all.length && all[k].t <= t) {
      const s = all[k++];
      if (s.unlockNeg) negOn = true;
      const cur = base + pending.reduce((a, p) => a + (p.total - p.applied), 0);
      const total = s.targetC != null ? s.targetC - cur : s.jumpC ?? 0;
      pending.push({ glide: Math.max(1, s.glide), total, applied: 0, left: Math.max(1, s.glide) });
    }
    for (const p of pending) {
      if (p.left <= 0) continue;
      const step = p.left === 1 ? p.total - p.applied : Math.round(p.total / p.glide);
      p.applied += step;
      base += step;
      p.left--;
    }
    if (forcedNegAt != null && t >= forcedNegAt) negOn = true;
    const floor = negOn ? PRICE.negFloorC : PRICE.floorC;
    if (base < floor) base = floor + Math.abs(noise[t] % 40);
    if (base > PRICE.capC - 100) base = PRICE.capC - 100;
    path[t] = base;
  }
  return path;
}

/* ── private signals ──────────────────────────────────────────────────── */

/**
 * The analyst's model. Every `every` seconds it prints a forecast of where
 * spot settles. With probability `accuracy` it is on the right side of
 * current spot; otherwise it points the wrong way. The size of the call is
 * the real move times a fudge factor, so a confident-looking forecast can
 * still be confidently wrong. Each seat's model draws its own luck.
 */
export function analystForecasts(world, seatKey, t, { accuracy, every }) {
  const out = [];
  const S = world.path[world.T];
  for (let b = 0; b * every <= t; b++) {
    const at = b * every;
    const spot = world.path[at];
    const r = rngFrom(`fc|${world.seed}|${seatKey}|${b}`);
    const move = S - spot;
    const right = r() < accuracy;
    const mag = Math.max(150, Math.abs(move) * (0.6 + r() * 0.8) + gaussian(r) * 150);
    const dir = Math.sign(move || 1) * (right ? 1 : -1);
    const target = Math.round(spot + dir * mag);
    out.push({ at, spotC: spot, targetC: target, conf: Math.round(55 + r() * 35) });
  }
  return out;
}

/**
 * Whispers: shortly before a shock lands, an analyst hears about it, with the
 * same 2-in-3 odds of getting the direction right. They never get the size.
 */
export function analystWhispers(world, seatKey, t, { accuracy, lead }) {
  const out = [];
  for (const s of [...world.shocks]) {
    if (s.t - lead > t || s.t <= 0) continue;
    const r = rngFrom(`wh|${world.seed}|${seatKey}|${s.id}`);
    const realUp = (s.targetC != null ? s.targetC - world.path[Math.max(0, s.t - 1)] : s.jumpC) > 0;
    const right = r() < accuracy;
    out.push({ id: s.id, at: Math.max(0, s.t - lead), cat: s.cat, up: right ? realUp : !realUp, landed: s.t <= t });
  }
  return out;
}

/**
 * The producer's field desk: storage at the delivery hub. It reads spot
 * twenty seconds into the future and turns it into a fill level, so falling
 * oil shows up in the tanks before it shows up on the screen.
 */
export function storageAt(world, t) {
  const ahead = world.path[Math.min(world.T, t + 20)];
  const pct = 58 + ((world.s0 - ahead) / 100) * 0.9;
  return Math.max(18, Math.min(100, Math.round(pct * 10) / 10));
}
