/**
 * The trading floor's whole rulebook, as pure functions over one JSON document.
 *
 * Nothing in here reads a clock, a network or a random source: the caller
 * passes `now` (ms) and, where a coin is needed, `rnd`. Every function either
 * applies completely or throws a GameError and leaves the document as it was
 * (validate first, mutate last), because the server replays a function against
 * a fresh document when two writes race.
 *
 * Money is whole cents everywhere (`...C`). Quantities are whole units.
 *
 *   players   cash, positions, what they were granted (so P&L ignores gifts),
 *             the spam meter (sends / spamUntil / reports / bannedUntil)
 *   assets    custom stocks and options on them; a hidden `secretC` for Fermi
 *             answers and random draws, which only ever reaches the admin
 *   offers    one player asks another to trade one asset for cash
 *   tot       "trade or tighten": an open-outcry auction for the tightest
 *             spread; the winner quotes and everyone else must trade it
 */

export class GameError extends Error {
  constructor(message, status = 400, code = null, extra = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const LIMITS = {
  nameLen: 24,
  assetNameLen: 32,
  noteLen: 240,
  players: 400,
  assets: 80,
  qty: 1_000_000,
  priceC: 100_000_000_000, // $1,000,000,000.00 a unit
  notionalC: 100_000_000_000_000, // $1 trillion a trade
  walletC: 4_000_000_000_000_000, // keeps every sum an exact integer
  pendingOut: 20,
  pendingIn: 40,
  pendingPair: 3,
  sendsPerMin: 10, // hard cap on trade requests sent per rolling minute
  spamOver: 5, // more than this many in a minute and recipients can report
  spamWindowMs: 60_000,
  spamHoldMs: 120_000, // how long the report button stays after the last burst
  reportsToBan: 2,
  banMs: 120_000,
  reportReachMs: 300_000, // you can report someone who sent you a request this recently
  minActGapMs: 300,
  acceptMinAgeMs: 1500, // a request can't be accepted faster than a person could read it
  legAssets: 12, // different assets on one side of a swap
  bidGapMs: 1500, // one auction bid per player per 1.5 s
  onlineMs: 45_000,
  eligibleMs: 300_000, // forced to trade in trade-or-tighten unless gone this long (a sleeping phone doesn't get you out of it)
  marginX: 100, // with margin on, a regular trade can't take cash below -100x the starting cash
  tradesKeep: 800,
  notesKeep: 12,
  logKeep: 200,
  offerKeepMs: 120_000,
};

export const DEFAULTS = {
  name: "Trading Floor",
  startCashC: 1_000_000, // $10,000
  margin: false,
  tradingOpen: true,
  joinOpen: true,
  showBoard: true,
  offerTtlSec: 180,
  tradeUi: "price", // "price": buy/sell at a price. "swap": the "you get / you give" screen from the trading competition.
};

const isInt = (n) => Number.isInteger(n);
const bad = (msg, status = 400, code = null, extra = null) => new GameError(msg, status, code, extra);

/** "12", "12.5", 12.34 → whole cents, or null. No negatives unless `signed`. */
export function toCents(x, { signed = false, max = LIMITS.priceC } = {}) {
  if (typeof x === "number") {
    if (!Number.isFinite(x)) return null;
    x = String(x);
  }
  if (typeof x !== "string") return null;
  let s = x.trim().replace(/[$\s]/g, "");
  if (s.includes(",")) {
    if (!/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return null; // "1,000" yes, "1,5" no
    s = s.replace(/,/g, "");
  }
  const m = s.match(/^([+-]?)(\d{0,13})(?:\.(\d{0,2}))?$/);
  if (!m || !(m[2] || m[3])) return null; // ".5" and "5." are fine; "" and "." are not
  if (m[1] && !signed) return null;
  const cents = Number(m[2] || 0) * 100 + Number((m[3] ?? "").padEnd(2, "0") || 0);
  if (cents > max) return null;
  return m[1] === "-" ? -cents : cents;
}

export function toQty(x, { signed = false, max = LIMITS.qty } = {}) {
  if (typeof x === "string" && /^[+-]?\d{1,9}$/.test(x.trim())) x = Number(x.trim());
  if (typeof x !== "number" || !isInt(x)) return null;
  if (x < 0 && !signed) return null;
  if (Math.abs(x) > max) return null;
  return x;
}

export function cleanName(raw, maxLen) {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  return String(raw)
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f<>]|\p{Cf}|\p{Co}|\p{Cn}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}
const nameKey = (s) => s.toLowerCase().replace(/\s+/g, "");
/** Look a thing up by an id that came from outside: only real own keys, only strings. */
const own = (obj, key) => (typeof key === "string" && Object.hasOwn(obj, key) ? obj[key] : undefined);

/* ── the document ─────────────────────────────────────────────────────── */

export function readSettings(body = {}, base = DEFAULTS) {
  const out = { ...base };
  if (body.name != null) out.name = cleanName(body.name, 40) || base.name;
  if (body.startCash != null) {
    const c = toCents(body.startCash, { max: LIMITS.priceC });
    if (c == null) throw bad("Starting cash must be a dollar amount.");
    out.startCashC = c;
  }
  for (const k of ["margin", "tradingOpen", "joinOpen", "showBoard"]) if (body[k] != null) out[k] = !!body[k];
  if (body.tradeUi != null) {
    if (body.tradeUi !== "price" && body.tradeUi !== "swap") throw bad("Trade screen must be price or swap.");
    out.tradeUi = body.tradeUi;
  }
  if (body.offerTtlSec != null) {
    const t = toQty(body.offerTtlSec, { max: 3600 });
    if (t == null || t < 15) throw bad("Request lifetime must be 15 to 3600 seconds.");
    out.offerTtlSec = t;
  }
  return out;
}

export function newRoom(settings, now, id) {
  const s = { ...DEFAULTS, ...settings };
  return {
    v: 1,
    id: id ?? `r${now.toString(36)}`,
    createdAt: now,
    settings: {
      name: s.name,
      startCashC: s.startCashC,
      margin: !!s.margin,
      tradingOpen: !!s.tradingOpen,
      joinOpen: !!s.joinOpen,
      showBoard: !!s.showBoard,
      offerTtlSec: s.offerTtlSec,
      tradeUi: s.tradeUi === "swap" ? "swap" : "price",
    },
    assets: {},
    assetOrder: [],
    players: {},
    offers: {},
    trades: [],
    tot: null,
    log: [],
    seq: 0,
    rev: 0,
  };
}

const nextId = (state, prefix) => `${prefix}${++state.seq}`;

function logAdmin(state, now, text) {
  state.log.push({ t: now, text });
  if (state.log.length > LIMITS.logKeep) state.log.splice(0, state.log.length - LIMITS.logKeep);
}

function note(player, now, kind, text) {
  player.noteSeq = (player.noteSeq ?? 0) + 1;
  player.notes.push({ n: player.noteSeq, t: now, kind, text });
  if (player.notes.length > LIMITS.notesKeep) player.notes.splice(0, player.notes.length - LIMITS.notesKeep);
}

export function fmtC(c) {
  const neg = c < 0;
  const a = Math.abs(c);
  const whole = Math.floor(a / 100);
  const frac = a % 100;
  const s = whole.toLocaleString("en-US") + (frac ? "." + String(frac).padStart(2, "0") : "");
  return (neg ? "-$" : "$") + s;
}

/* ── players ──────────────────────────────────────────────────────────── */

export const activePlayers = (state) => Object.values(state.players).filter((p) => !p.kicked);

export function addPlayer(state, pid, rawName, now) {
  if (!state.settings.joinOpen) throw bad("Joining is closed right now. Ask the host.", 403, "closed");
  const name = cleanName(rawName, LIMITS.nameLen);
  if (!/[\p{L}\p{N}]/u.test(name)) throw bad("Type a name.");
  const key = nameKey(name);
  // names of removed players stay taken, so nobody can come back as them
  if (Object.values(state.players).some((p) => nameKey(p.name) === key)) throw bad("That name is taken. Pick another.", 409, "name");
  if (activePlayers(state).length >= LIMITS.players || Object.keys(state.players).length >= LIMITS.players * 3) throw bad("The room is full.", 403);
  const p = {
    id: pid,
    name,
    cashC: state.settings.startCashC,
    pos: {},
    granted: { cashC: state.settings.startCashC, pos: {} },
    joinedAt: now,
    seenAt: now,
    seq: 0,
    lastActAt: 0,
    sends: [],
    sentTo: {},
    spamUntil: 0,
    reports: {},
    bannedUntil: 0,
    banCount: 0,
    kicked: false,
    notes: [],
    noteSeq: 0,
  };
  for (const id of state.assetOrder) {
    const a = state.assets[id];
    if (a.status === "live" && a.startQty > 0) {
      p.pos[id] = a.startQty;
      p.granted.pos[id] = a.startQty;
    }
  }
  state.players[pid] = p;
  return p;
}

export function getPlayer(state, pid) {
  const p = own(state.players, pid);
  if (!p) throw bad("You are not in this game. Join again.", 401, "auth");
  if (p.kicked) throw bad("The host removed you from the game.", 403, "kicked");
  return p;
}

export function kickPlayer(state, pid, now) {
  const p = own(state.players, pid);
  if (!p) throw bad("No such player.", 404);
  if (state.tot && state.tot.phase !== "done" && state.tot.winner === pid) throw bad("That player is the market maker right now. End trade-or-tighten first.");
  p.kicked = true;
  for (const o of Object.values(state.offers)) {
    if (o.status === "pending" && (o.from === pid || o.to === pid)) closeOffer(o, "cancelled", now);
  }
  if (state.tot && state.tot.phase !== "done") {
    // their bids no longer count, and nobody waits on them to pick a side
    state.tot.bids = state.tot.bids.filter((b) => b.pid !== pid);
    if (state.tot.eligible) state.tot.eligible = state.tot.eligible.filter((x) => x !== pid);
    if (state.tot.phase === "trading") totMaybeDone(state, now);
  }
  logAdmin(state, now, `Removed ${p.name}`);
}

/** Admin: add (or take) cash or units for one player or everyone. Counts as a grant, so it never shows up as P&L. */
export function adjust(state, { pid, cashC = 0, asset = null, qty = 0 }, now) {
  const targets = pid === "all" ? activePlayers(state) : [own(state.players, pid)].filter(Boolean);
  if (!targets.length) throw bad("No such player.", 404);
  if (!isInt(cashC) || !isInt(qty)) throw bad("Whole numbers only.");
  if (!cashC && !qty) throw bad("Nothing to change.");
  if (qty) {
    const a = own(state.assets, asset);
    if (!a) throw bad("Pick an asset.");
    if (a.status !== "live") throw bad(`${a.name} is already settled.`);
  }
  for (const p of targets) {
    if (Math.abs(p.cashC + cashC) > LIMITS.walletC) throw bad("That is too much cash.");
  }
  for (const p of targets) {
    if (cashC) {
      p.cashC += cashC;
      p.granted.cashC += cashC;
    }
    if (qty) {
      p.pos[asset] = (p.pos[asset] ?? 0) + qty;
      p.granted.pos[asset] = (p.granted.pos[asset] ?? 0) + qty;
      if (!p.pos[asset]) delete p.pos[asset];
    }
    const bits = [];
    if (cashC) bits.push(`${cashC > 0 ? "+" : "-"}${fmtC(Math.abs(cashC))} cash`);
    if (qty) bits.push(`${qty > 0 ? "+" : ""}${qty} ${state.assets[asset].name}`);
    note(p, now, "grant", `The host adjusted your account: ${bits.join(", ")}`);
  }
  logAdmin(state, now, `Adjusted ${pid === "all" ? "everyone" : targets[0].name}: ${cashC ? fmtC(cashC) + " cash " : ""}${qty ? qty + " " + state.assets[asset].name : ""}`.trim());
}

/* ── assets ───────────────────────────────────────────────────────────── */

export const markC = (a) => (a.status === "settled" ? a.settleC : a.lastC ?? a.refC ?? null);

export function addAsset(state, spec, now) {
  if (state.assetOrder.length >= LIMITS.assets) throw bad("Too many assets. Remove one first.");
  const kind = spec.kind === "option" ? "option" : "stock";
  let name = cleanName(spec.name, LIMITS.assetNameLen);
  const a = {
    id: null,
    name,
    note: cleanName(spec.note, LIMITS.noteLen),
    kind,
    startQty: 0,
    refC: null,
    lastC: null,
    status: "live",
    settleC: null,
    createdAt: now,
    source: spec.source ?? "custom",
    secretC: null,
    secretNote: "",
  };
  const sq = toQty(spec.startQty ?? 0, { max: LIMITS.qty });
  if (sq == null) throw bad("Starting units must be a whole number.");
  a.startQty = sq;
  if (spec.refC != null) {
    if (!isInt(spec.refC) || spec.refC < 0 || spec.refC > LIMITS.priceC) throw bad("Bad reference price.");
    a.refC = spec.refC;
  }
  if (spec.secretC != null) {
    if (!isInt(spec.secretC) || spec.secretC < 0 || spec.secretC > LIMITS.priceC) throw bad("Bad hidden value.");
    a.secretC = spec.secretC;
    a.secretNote = cleanName(spec.secretNote, LIMITS.noteLen);
  }
  if (kind === "option") {
    const u = state.assets[spec.underlying];
    if (!u) throw bad("Pick the stock the option is on.");
    if (u.kind !== "stock") throw bad("Options go on stocks, not on other options.");
    if (u.status !== "live") throw bad(`${u.name} is already settled.`);
    const type = spec.optType === "put" ? "put" : spec.optType === "call" ? "call" : null;
    if (!type) throw bad("Call or put?");
    if (!isInt(spec.strikeC) || spec.strikeC < 0 || spec.strikeC > LIMITS.priceC) throw bad("Strike must be a dollar amount.");
    a.underlying = u.id;
    a.optType = type;
    a.strikeC = spec.strikeC;
    if (!name) name = cleanName(`${u.name} ${fmtC(spec.strikeC).replace("$", "")} ${type.toUpperCase()}`, LIMITS.assetNameLen);
    a.name = name;
  }
  if (!a.name) throw bad("Give the asset a name.");
  const key = nameKey(a.name);
  if (Object.values(state.assets).some((x) => nameKey(x.name) === key)) throw bad("An asset already has that name.", 409);
  a.id = nextId(state, "a");
  state.assets[a.id] = a;
  state.assetOrder.push(a.id);
  if (a.startQty > 0) {
    for (const p of activePlayers(state)) {
      p.pos[a.id] = a.startQty;
      p.granted.pos[a.id] = a.startQty;
      note(p, now, "grant", `New asset: ${a.name}. You received ${a.startQty}.`);
    }
  } else {
    for (const p of activePlayers(state)) note(p, now, "asset", `New asset: ${a.name}`);
  }
  logAdmin(state, now, `Added ${a.name}${a.startQty ? ` (${a.startQty} each)` : ""}`);
  return a;
}

export function editAsset(state, id, patch, now) {
  const a = state.assets[id];
  if (!a) throw bad("No such asset.", 404);
  if (patch.name != null) {
    const name = cleanName(patch.name, LIMITS.assetNameLen);
    if (!name) throw bad("Give the asset a name.");
    const key = nameKey(name);
    if (Object.values(state.assets).some((x) => x.id !== id && nameKey(x.name) === key)) throw bad("An asset already has that name.", 409);
    a.name = name;
  }
  if (patch.note != null) a.note = cleanName(patch.note, LIMITS.noteLen);
  if (patch.refC !== undefined) {
    if (patch.refC !== null && (!isInt(patch.refC) || patch.refC < 0 || patch.refC > LIMITS.priceC)) throw bad("Bad reference price.");
    a.refC = patch.refC;
  }
  if (patch.secretC !== undefined) {
    if (patch.secretC !== null && (!isInt(patch.secretC) || patch.secretC < 0 || patch.secretC > LIMITS.priceC)) throw bad("Bad hidden value.");
    a.secretC = patch.secretC;
  }
  logAdmin(state, now, `Edited ${a.name}`);
  return a;
}

/** Only an asset nobody holds and nobody traded can vanish; anything else must be settled. */
export function removeAsset(state, id, now) {
  const a = own(state.assets, id);
  if (!a) throw bad("No such asset.", 404);
  if (state.tot && state.tot.asset === id) throw bad("Trade-or-tighten is using that asset.");
  if (a.lastC != null || state.trades.some((t) => touches(t, id))) throw bad(`${a.name} has traded. Settle it instead (at 0 if you like).`);
  if (Object.values(state.assets).some((x) => x.underlying === id)) throw bad("Remove its options first.");
  // the list of trades is trimmed over a long night, so also check holdings: anyone holding something other than what they were handed got it in a trade
  if (a.status === "live" && Object.values(state.players).some((p) => (p.pos[id] ?? 0) !== (p.granted.pos[id] ?? 0))) throw bad(`${a.name} has traded. Settle it instead (at 0 if you like).`);
  for (const p of Object.values(state.players)) {
    // a settled asset already paid out: keep that payout counted as handed out, so nobody's profit jumps
    if (a.status === "settled" && p.granted.pos[id]) p.granted.cashC += p.granted.pos[id] * a.settleC;
    delete p.pos[id];
    delete p.granted.pos[id];
  }
  for (const o of Object.values(state.offers)) if (touches(o, id)) delete state.offers[o.id];
  delete state.assets[id];
  state.assetOrder = state.assetOrder.filter((x) => x !== id);
  logAdmin(state, now, `Removed ${a.name}`);
}

export const optionPayoffC = (a, sC) => (a.optType === "call" ? Math.max(sC - a.strikeC, 0) : Math.max(a.strikeC - sC, 0));

/** Pay every holder `valueC` a unit (shorts pay), close the asset, then settle the options written on it. */
export function settleAsset(state, id, valueC, now) {
  const a = state.assets[id];
  if (!a) throw bad("No such asset.", 404);
  if (a.status !== "live") throw bad(`${a.name} is already settled.`);
  if (!isInt(valueC) || valueC < 0 || valueC > LIMITS.priceC) throw bad("Settlement must be a dollar amount of 0 or more.");
  const chain = [[a, valueC]];
  if (a.kind === "stock") {
    for (const oid of state.assetOrder) {
      const o = state.assets[oid];
      if (o.underlying === id && o.status === "live") chain.push([o, optionPayoffC(o, valueC)]);
    }
  }
  const busy = state.tot && state.tot.phase !== "done" ? state.tot.asset : null;
  if (busy && chain.some(([x]) => x.id === busy)) throw bad("Trade-or-tighten is running on that asset. End it first.");
  for (const p of Object.values(state.players)) {
    let c = p.cashC;
    for (const [x, v] of chain) c += (p.pos[x.id] ?? 0) * v;
    if (Math.abs(c) > LIMITS.walletC) throw bad("That settlement is too large for someone's position.");
  }
  for (const [x, v] of chain) {
    x.status = "settled";
    x.settleC = v;
    x.settledAt = now;
    for (const p of Object.values(state.players)) {
      const q = p.pos[x.id] ?? 0;
      if (q) {
        p.cashC += q * v;
        delete p.pos[x.id];
        note(p, now, "settle", `${x.name} settled at ${fmtC(v)}. ${q > 0 ? "You received" : "You paid"} ${fmtC(Math.abs(q * v))} for ${q > 0 ? "" : "short "}${Math.abs(q)}.`);
      } else if (!p.kicked) {
        note(p, now, "settle", `${x.name} settled at ${fmtC(v)}.`);
      }
    }
    for (const o of Object.values(state.offers)) if (touches(o, x.id) && o.status === "pending") closeOffer(o, "expired", now);
    logAdmin(state, now, `Settled ${x.name} at ${fmtC(v)}`);
  }
  return chain.map(([x, v]) => ({ id: x.id, name: x.name, settleC: v }));
}

/* ── accounts ─────────────────────────────────────────────────────────── */

export function wealthC(state, p) {
  let w = p.cashC;
  for (const [id, q] of Object.entries(p.pos)) {
    const m = markC(state.assets[id] ?? {});
    if (m != null) w += q * m;
  }
  return w;
}

/** P&L = what you have minus what you were handed, both at the same marks. */
export function pnlC(state, p) {
  let basis = p.granted.cashC;
  for (const [id, q] of Object.entries(p.granted.pos)) {
    const a = state.assets[id];
    if (!a) continue;
    const m = markC(a);
    if (m != null) basis += q * m;
  }
  return wealthC(state, p) - basis;
}

function exec(state, { buyer, seller, asset, qty, priceC, via, forced = false }, now) {
  const b = state.players[buyer];
  const s = state.players[seller];
  const a = state.assets[asset];
  const cost = qty * priceC;
  b.cashC -= cost;
  s.cashC += cost;
  b.pos[asset] = (b.pos[asset] ?? 0) + qty;
  s.pos[asset] = (s.pos[asset] ?? 0) - qty;
  if (!b.pos[asset]) delete b.pos[asset];
  if (!s.pos[asset]) delete s.pos[asset];
  a.lastC = priceC;
  const t = { id: nextId(state, "t"), t: now, buyer, seller, asset, qty, priceC, via };
  if (forced) t.forced = true;
  state.trades.push(t);
  if (state.trades.length > LIMITS.tradesKeep) state.trades.splice(0, state.trades.length - LIMITS.tradesKeep);
  return t;
}

/** With margin on, how far below zero a regular trade may take someone's cash. */
const marginFloorC = (state) => LIMITS.marginX * Math.max(state.settings.startCashC, 1_000_000);

/** Why this player can't take this side, or null. `free` skips the margin rule (trade-or-tighten). */
function shortfall(state, p, side, asset, qty, priceC, free) {
  const cost = qty * priceC;
  if (side === "buy") {
    if (Math.abs(p.cashC - cost) > LIMITS.walletC) return "too large";
    if (!free && !state.settings.margin && cost > 0 && p.cashC < cost) return "Not enough cash";
    if (!free && state.settings.margin && cost > 0 && p.cashC - cost < -marginFloorC(state)) return "That would put you too far in debt";
  } else {
    if (Math.abs(p.cashC + cost) > LIMITS.walletC) return "too large";
    if (!free && !state.settings.margin && (p.pos[asset] ?? 0) < qty) return `Not enough ${state.assets[asset].name}`;
  }
  return null;
}

/* ── swaps: "you get / you give", any mix of assets and cash ───────────── */

const emptyLeg = (leg) => !leg.cashC && Object.keys(leg.pos).length === 0;
const hasId = (leg, id) => !!leg && Object.hasOwn(leg.pos, id);
/** Does this offer or trade involve this asset? */
const touches = (x, id) => x.asset === id || (x.kind === "swap" && (hasId(x.get, id) || hasId(x.give, id)));

/** One side of a swap, checked: { cashC, pos: { assetId: units } }. */
function readLeg(state, raw) {
  const leg = { cashC: 0, pos: {} };
  if (raw == null) return leg;
  if (typeof raw !== "object" || Array.isArray(raw)) throw bad("That trade doesn't make sense.");
  if (raw.cashC != null) {
    if (!isInt(raw.cashC) || raw.cashC < 0 || raw.cashC > LIMITS.notionalC) throw bad("Cash must be a dollar amount of 0 or more.");
    leg.cashC = raw.cashC;
  }
  if (raw.pos != null) {
    if (typeof raw.pos !== "object" || Array.isArray(raw.pos)) throw bad("That trade doesn't make sense.");
    const ids = Object.keys(raw.pos);
    if (ids.length > LIMITS.legAssets) throw bad(`At most ${LIMITS.legAssets} different assets on one side.`);
    for (const id of ids) {
      const a = own(state.assets, id);
      if (!a) throw bad("Pick an asset.");
      if (a.status !== "live") throw bad(`${a.name} is settled and no longer trades.`);
      const q = toQty(raw.pos[id]);
      if (q == null) throw bad("Units must be a whole number.");
      if (q > 0) leg.pos[id] = q;
    }
  }
  return leg;
}

/** "2 ACME + $50" */
export function legText(state, leg) {
  const parts = Object.entries(leg.pos).map(([id, q]) => `${q} ${state.assets[id]?.name ?? "?"}`);
  if (leg.cashC) parts.push(fmtC(leg.cashC));
  return parts.length ? parts.join(" + ") : "nothing";
}

/** One asset for cash that divides evenly is just a priced request; say it that way so it prints a price. */
function asPriced(get, give) {
  const g = Object.entries(get.pos);
  const v = Object.entries(give.pos);
  if (g.length === 1 && v.length === 0 && !get.cashC && give.cashC % g[0][1] === 0) return { asset: g[0][0], side: "buy", qty: g[0][1], priceC: give.cashC / g[0][1] };
  if (v.length === 1 && g.length === 0 && !give.cashC && get.cashC % v[0][1] === 0) return { asset: v[0][0], side: "sell", qty: v[0][1], priceC: get.cashC / v[0][1] };
  return null;
}

/** The two sides of any offer, from the sender's point of view. */
function legsOf(o) {
  if (o.kind === "swap") return { get: o.get, give: o.give };
  const units = { cashC: 0, pos: { [o.asset]: o.qty } };
  const cash = { cashC: o.qty * o.priceC, pos: {} };
  return o.side === "buy" ? { get: units, give: cash } : { get: cash, give: units };
}

/** Why this player can't hand over `out` (and take `inn`), or null. */
function legLack(state, p, out, inn) {
  if (Math.abs(p.cashC - out.cashC + inn.cashC) > LIMITS.walletC) return "too large";
  if (state.settings.margin) return out.cashC > inn.cashC && p.cashC - out.cashC + inn.cashC < -marginFloorC(state) ? "That would put you too far in debt" : null;
  if (out.cashC > 0 && p.cashC < out.cashC) return "Not enough cash";
  for (const [id, q] of Object.entries(out.pos)) if ((p.pos[id] ?? 0) < q) return `Not enough ${state.assets[id]?.name ?? "of that"}`;
  return null;
}

function moveLeg(a, b, leg) {
  a.cashC -= leg.cashC;
  b.cashC += leg.cashC;
  for (const [id, q] of Object.entries(leg.pos)) {
    a.pos[id] = (a.pos[id] ?? 0) - q;
    b.pos[id] = (b.pos[id] ?? 0) + q;
    if (!a.pos[id]) delete a.pos[id];
    if (!b.pos[id]) delete b.pos[id];
  }
}

function acceptSwap(state, p, o, now) {
  const from = state.players[o.from];
  if (!from || from.kicked) throw bad("That player left the game.", 409, "gone");
  for (const id of [...Object.keys(o.get.pos), ...Object.keys(o.give.pos)]) {
    if (state.assets[id]?.status !== "live") throw bad("One of those assets no longer trades.", 409, "gone");
  }
  // the sender gets o.get and gives o.give; the accepter does the reverse
  const mine = legLack(state, p, o.get, o.give);
  if (mine) throw bad(mine === "too large" ? "That trade is too large." : `${mine}.`, 400, "funds");
  const theirs = legLack(state, from, o.give, o.get);
  if (theirs) {
    closeOffer(o, "failed", now);
    note(from, now, "failed", `Your request to ${p.name} failed: you no longer have enough to cover it.`);
    return { ok: false, error: `${from.name} can no longer cover that trade.` };
  }
  moveLeg(from, p, o.give);
  moveLeg(p, from, o.get);
  // a price is only implied when one asset went for cash and nothing else
  const g = Object.entries(o.get.pos);
  const v = Object.entries(o.give.pos);
  if (g.length === 1 && v.length === 0 && !o.get.cashC) state.assets[g[0][0]].lastC = Math.round(o.give.cashC / g[0][1]);
  if (v.length === 1 && g.length === 0 && !o.give.cashC) state.assets[v[0][0]].lastC = Math.round(o.get.cashC / v[0][1]);
  const t = { id: nextId(state, "t"), t: now, kind: "swap", from: o.from, to: p.id, get: o.get, give: o.give, via: "offer" };
  state.trades.push(t);
  if (state.trades.length > LIMITS.tradesKeep) state.trades.splice(0, state.trades.length - LIMITS.tradesKeep);
  closeOffer(o, "accepted", now);
  o.trade = t.id;
  note(from, now, "trade", `${p.name} accepted. You got ${legText(state, o.get)} for ${legText(state, o.give)}.`);
  note(p, now, "trade", `You got ${legText(state, o.give)} from ${from.name} for ${legText(state, o.get)}.`);
  return { ok: true, trade: t };
}

/* ── offers (trade requests) ──────────────────────────────────────────── */

function closeOffer(o, status, now) {
  o.status = status;
  o.doneAt = now;
}

export const totActive = (state) => !!state.tot;

function requireOpen(state) {
  if (state.tot) throw bad("Trade-or-tighten is on. Regular trading is paused.", 409, "tot");
  if (!state.settings.tradingOpen) throw bad("Trading is paused by the host.", 409, "paused");
}

export function sendCount(p, now) {
  return p.sends.filter((t) => now - t < LIMITS.spamWindowMs).length;
}

export function sendOffer(state, pid, spec, now) {
  let { to, asset, side, qty, priceC } = spec ?? {};
  const p = getPlayer(state, pid);
  requireOpen(state);
  if (p.bannedUntil > now) {
    throw bad(`You are blocked from sending requests for ${Math.ceil((p.bannedUntil - now) / 1000)} more seconds (reported for spam).`, 403, "banned", { until: p.bannedUntil });
  }
  if (to === pid) throw bad("You can't trade with yourself.");
  const r = own(state.players, to);
  if (!r || r.kicked) throw bad("That player is not in the game.", 404);
  let swap = null;
  if (spec.get !== undefined || spec.give !== undefined) {
    const get = readLeg(state, spec.get);
    const give = readLeg(state, spec.give);
    if (emptyLeg(get)) throw bad("Pick what you get.");
    if (emptyLeg(give)) throw bad("Pick what you give.");
    if (get.cashC && give.cashC) throw bad("Cash can only be on one side.");
    for (const id of Object.keys(get.pos)) if (hasId(give, id)) throw bad(`${state.assets[id].name} is on both sides.`);
    const priced = asPriced(get, give);
    // one asset for cash prints a price, so it obeys the price cap whether or not the cash divides evenly
    const gU = Object.values(get.pos);
    const vU = Object.values(give.pos);
    if ((gU.length === 1 && vU.length === 0 && give.cashC / gU[0] > LIMITS.priceC) || (vU.length === 1 && gU.length === 0 && get.cashC / vU[0] > LIMITS.priceC)) throw bad("That trade is too large.");
    if (priced) ({ asset, side, qty, priceC } = priced);
    else swap = { get, give };
  }
  if (!swap) {
    const a = own(state.assets, asset);
    if (!a) throw bad("Pick an asset.");
    if (a.status !== "live") throw bad(`${a.name} is settled and no longer trades.`);
    if (side !== "buy" && side !== "sell") throw bad("Buy or sell?");
    if (!isInt(qty) || qty < 1 || qty > LIMITS.qty) throw bad("Quantity must be a whole number of 1 or more.");
    if (!isInt(priceC) || priceC < 0 || priceC > LIMITS.priceC) throw bad("Price must be a dollar amount of 0 or more.");
    if (qty * priceC > LIMITS.notionalC) throw bad("That trade is too large.");
  }

  const sends = p.sends.filter((t) => now - t < LIMITS.spamWindowMs);
  if (sends.length >= LIMITS.sendsPerMin) {
    const wait = Math.ceil((LIMITS.spamWindowMs - (now - sends[0])) / 1000);
    throw bad(`Limit: ${LIMITS.sendsPerMin} trade requests a minute. Try again in ${wait}s.`, 429, "rate", { wait });
  }
  let out = 0;
  let pair = 0;
  let inc = 0;
  for (const o of Object.values(state.offers)) {
    if (o.status !== "pending") continue;
    if (o.from === pid) out++;
    if (o.from === pid && o.to === to) pair++;
    if (o.to === to) inc++;
  }
  if (pair >= LIMITS.pendingPair) throw bad(`You already have ${LIMITS.pendingPair} requests waiting with ${r.name}.`, 409, "pair");
  if (out >= LIMITS.pendingOut) throw bad("You have too many requests waiting. Cancel some first.", 409);
  if (inc >= LIMITS.pendingIn) throw bad(`${r.name} has too many requests waiting.`, 409);
  const lack = swap ? legLack(state, p, swap.give, swap.get) : shortfall(state, p, side, asset, qty, priceC, false);
  if (lack) throw bad(lack === "too large" ? "That trade is too large." : `${lack}.`, 400, "funds");

  sends.push(now);
  p.sends = sends;
  for (const [id, t] of Object.entries(p.sentTo)) if (now - t >= LIMITS.reportReachMs) delete p.sentTo[id];
  p.sentTo[to] = now;
  if (sends.length > LIMITS.spamOver) {
    if (p.spamUntil <= now) {
      p.reports = {};
      p.spamFrom = now - LIMITS.spamWindowMs;
    }
    p.spamUntil = now + LIMITS.spamHoldMs;
  }
  const o = {
    id: nextId(state, "o"),
    from: pid,
    to,
    ...(swap ? { kind: "swap", get: swap.get, give: swap.give } : { asset, side, qty, priceC }),
    status: "pending",
    at: now,
    exp: now + state.settings.offerTtlSec * 1000,
  };
  state.offers[o.id] = o;
  return o;
}

/**
 * Accept: both sides are re-checked at this instant, then it all moves or none
 * of it does. Returns { ok:false, error } (and marks the offer failed) when
 * the SENDER can no longer cover it; throws when the accepter can't, so the
 * offer stays open for them to fix.
 */
export function acceptOffer(state, pid, oid, now) {
  const p = getPlayer(state, pid);
  requireOpen(state);
  const o = own(state.offers, oid);
  if (!o || o.to !== pid) throw bad("That request is gone.", 404, "gone");
  if (o.status !== "pending" || o.exp <= now) throw bad("That request is no longer open.", 409, "gone");
  // nobody reads and accepts a request in under a second and a half; a script would
  if (now - o.at < LIMITS.acceptMinAgeMs) throw bad("Give it a second, then accept.", 429, "early", { waitMs: LIMITS.acceptMinAgeMs - (now - o.at) });
  if (o.kind === "swap") return acceptSwap(state, p, o, now);
  const a = state.assets[o.asset];
  if (!a || a.status !== "live") throw bad("That asset no longer trades.", 409, "gone");
  const from = state.players[o.from];
  if (!from || from.kicked) throw bad("That player left the game.", 409, "gone");
  const mySide = o.side === "buy" ? "sell" : "buy";
  const mine = shortfall(state, p, mySide, o.asset, o.qty, o.priceC, false);
  if (mine) throw bad(mine === "too large" ? "That trade is too large." : `${mine}.`, 400, "funds");
  const theirs = shortfall(state, from, o.side, o.asset, o.qty, o.priceC, false);
  if (theirs) {
    closeOffer(o, "failed", now);
    note(from, now, "failed", `Your request to ${p.name} failed: you no longer have enough to cover it.`);
    return { ok: false, error: `${from.name} can no longer cover that trade.` };
  }
  const buyer = o.side === "buy" ? o.from : pid;
  const seller = o.side === "buy" ? pid : o.from;
  const t = exec(state, { buyer, seller, asset: o.asset, qty: o.qty, priceC: o.priceC, via: "offer" }, now);
  closeOffer(o, "accepted", now);
  o.trade = t.id;
  const line = (me, other, bought) => `${bought ? "Bought" : "Sold"} ${o.qty} ${a.name} ${bought ? "from" : "to"} ${other.name} at ${fmtC(o.priceC)}`;
  note(from, now, "trade", `${p.name} accepted. ${line(from, p, o.side === "buy")}`);
  note(p, now, "trade", line(p, from, mySide === "buy"));
  return { ok: true, trade: t };
}

export function declineOffer(state, pid, oid, now) {
  const p = getPlayer(state, pid);
  const o = own(state.offers, oid);
  if (!o || o.to !== pid) throw bad("That request is gone.", 404, "gone");
  if (o.status !== "pending") return o;
  closeOffer(o, "declined", now);
  const from = state.players[o.from];
  const what = o.kind === "swap" ? `get ${legText(state, o.get)} for ${legText(state, o.give)}` : `${o.side} ${o.qty} ${state.assets[o.asset]?.name ?? ""} at ${fmtC(o.priceC)}`;
  if (from) note(from, now, "declined", `${p.name} declined your request (${what}).`);
  return o;
}

export function cancelOffer(state, pid, oid, now) {
  getPlayer(state, pid);
  const o = own(state.offers, oid);
  if (!o || o.from !== pid) throw bad("That request is gone.", 404, "gone");
  if (o.status === "pending") closeOffer(o, "cancelled", now);
  return o;
}

/* ── striking trades (host) ───────────────────────────────────────────── */

/** Hand `qty` of an asset from one player to another; if it already settled, hand over what it paid instead. */
function giveBack(state, from, to, id, qty) {
  const a = state.assets[id];
  if (!a) return;
  if (a.status === "settled") {
    from.cashC -= qty * a.settleC;
    to.cashC += qty * a.settleC;
    return;
  }
  from.pos[id] = (from.pos[id] ?? 0) - qty;
  to.pos[id] = (to.pos[id] ?? 0) + qty;
  if (!from.pos[id]) delete from.pos[id];
  if (!to.pos[id]) delete to.pos[id];
}

/** The price a trade printed for an asset, if it printed one. */
function printedPrice(t, id) {
  if (t.struck) return null;
  if (t.kind !== "swap") return t.asset === id ? t.priceC : null;
  const g = Object.entries(t.get.pos);
  const v = Object.entries(t.give.pos);
  if (g.length === 1 && v.length === 0 && !t.get.cashC && g[0][0] === id) return Math.round(t.give.cashC / g[0][1]);
  if (v.length === 1 && g.length === 0 && !t.give.cashC && v[0][0] === id) return Math.round(t.get.cashC / v[0][1]);
  return null;
}

function undoTrade(state, t, now) {
  const ids = [];
  let a, b, text;
  if (t.kind === "swap") {
    // `from` got t.get and gave t.give; send both back
    a = state.players[t.from];
    b = state.players[t.to];
    if (!a || !b) return false;
    a.cashC += t.give.cashC - t.get.cashC;
    b.cashC += t.get.cashC - t.give.cashC;
    for (const [id, q] of Object.entries(t.get.pos)) giveBack(state, a, b, id, q), ids.push(id);
    for (const [id, q] of Object.entries(t.give.pos)) giveBack(state, b, a, id, q), ids.push(id);
    text = `${legText(state, t.get)} for ${legText(state, t.give)} (${a.name} and ${b.name})`;
  } else {
    a = state.players[t.buyer];
    b = state.players[t.seller];
    if (!a || !b) return false;
    a.cashC += t.qty * t.priceC;
    b.cashC -= t.qty * t.priceC;
    giveBack(state, a, b, t.asset, t.qty);
    ids.push(t.asset);
    text = `${t.qty} ${state.assets[t.asset]?.name ?? "?"} at ${fmtC(t.priceC)} (${a.name} bought from ${b.name})`;
  }
  t.struck = true;
  t.struckAt = now;
  // the last price goes back to the latest trade still standing (or to the reference price)
  for (const id of ids) {
    const asset = state.assets[id];
    if (!asset) continue;
    asset.lastC = null;
    for (let i = state.trades.length - 1; i >= 0; i--) {
      const px = printedPrice(state.trades[i], id);
      if (px != null) {
        asset.lastC = px;
        break;
      }
    }
  }
  for (const p of [a, b]) note(p, now, "strike", `The host struck a trade: ${text}. The cash and units went back.`);
  logAdmin(state, now, `Struck trade: ${text}`);
  return true;
}

/** Host: undo one trade as if it never happened. Cash and units go back, even if that leaves someone negative. */
export function strikeTrade(state, tid, now) {
  const t = state.trades.find((x) => x.id === tid);
  if (!t) throw bad("That trade is too old to strike or doesn't exist.", 404);
  if (t.struck) throw bad("That trade is already struck.", 409);
  if (!undoTrade(state, t, now)) throw bad("One of the players in that trade is gone.", 409);
  return t;
}

/** Host: strike every trade a player was part of. */
export function strikePlayer(state, pid, now) {
  const p = own(state.players, pid);
  if (!p) throw bad("No such player.", 404);
  let n = 0;
  for (let i = state.trades.length - 1; i >= 0; i--) {
    const t = state.trades[i];
    if (t.struck) continue;
    if (t.buyer === pid || t.seller === pid || t.from === pid || t.to === pid) n += undoTrade(state, t, now) ? 1 : 0;
  }
  if (!n) throw bad(`${p.name} has no trades to strike.`, 409);
  logAdmin(state, now, `Struck all ${n} trades by ${p.name}`);
  return n;
}

/* ── spam reports ─────────────────────────────────────────────────────── */

export function canReport(state, reporter, target, now) {
  if (!target || target.id === reporter.id || target.kicked) return false;
  if (target.spamUntil <= now || target.bannedUntil > now) return false;
  if (target.reports[reporter.id]) return false;
  // only people who got a request during the burst itself can report it
  const last = own(target.sentTo, reporter.id) ?? 0;
  return last >= (target.spamFrom ?? 0) && now - last < LIMITS.reportReachMs;
}

function ban(state, target, now) {
  target.bannedUntil = now + LIMITS.banMs;
  target.banCount = (target.banCount ?? 0) + 1;
  target.reports = {};
  target.spamUntil = 0;
  target.sends = [];
  for (const o of Object.values(state.offers)) if (o.status === "pending" && o.from === target.id) closeOffer(o, "cancelled", now);
  note(target, now, "banned", `Two players reported you for spam. You can't send trade requests for ${LIMITS.banMs / 60000} minutes.`);
  logAdmin(state, now, `${target.name} banned for spam (2 reports)`);
}

export function reportSpam(state, pid, targetId, now) {
  const p = getPlayer(state, pid);
  const target = own(state.players, targetId);
  if (!target) throw bad("No such player.", 404);
  if (!canReport(state, p, target, now)) throw bad("You can't report that player right now.", 409);
  target.reports[pid] = now;
  const count = Object.keys(target.reports).length;
  if (count >= LIMITS.reportsToBan) {
    ban(state, target, now);
    return { banned: true, reports: count };
  }
  return { banned: false, reports: count };
}

export function unban(state, pid, now) {
  const p = own(state.players, pid);
  if (!p) throw bad("No such player.", 404);
  p.bannedUntil = 0;
  p.reports = {};
  p.spamUntil = 0;
  p.sends = [];
  logAdmin(state, now, `Unblocked ${p.name}`);
}

/* ── trade or tighten ─────────────────────────────────────────────────── */

export function totStart(state, { asset, bidSec = 0, lot = 1, quoteSec = 60, tradeSec = 30, maxWidthC = null }, now) {
  if (state.tot) throw bad("Trade-or-tighten is already running. End it first.", 409);
  const a = state.assets[asset];
  if (!a) throw bad("Pick the asset to make a market on.");
  if (a.status !== "live") throw bad(`${a.name} is already settled.`);
  for (const [k, v, max] of [
    ["Bidding time", bidSec, 3600],
    ["Quote time", quoteSec, 3600],
    ["Trading time", tradeSec, 3600],
  ]) {
    if (!isInt(v) || v < 0 || v > max) throw bad(`${k} must be 0 to ${max} seconds (0 = no timer).`);
  }
  if (!isInt(lot) || lot < 1 || lot > LIMITS.qty) throw bad("Size must be a whole number of 1 or more.");
  if (maxWidthC != null && (!isInt(maxWidthC) || maxWidthC < 1 || maxWidthC > LIMITS.priceC)) throw bad("Bad opening width.");
  for (const o of Object.values(state.offers)) if (o.status === "pending") closeOffer(o, "expired", now);
  state.tot = {
    id: nextId(state, "m"),
    asset,
    lot,
    phase: "bidding",
    startedAt: now,
    bidSec,
    quoteSec,
    tradeSec,
    maxWidthC,
    bidEndsAt: bidSec ? now + bidSec * 1000 : null,
    bids: [],
    winner: null,
    widthC: null,
    passed: [],
    quoteEndsAt: null,
    quote: null,
    tradeEndsAt: null,
    eligible: [],
    choices: {},
    result: null,
  };
  logAdmin(state, now, `Trade-or-tighten started on ${a.name} (size ${lot})`);
  return state.tot;
}

const bestBid = (tot) => (tot.bids.length ? tot.bids[tot.bids.length - 1] : null);

export function totBid(state, pid, widthC, now) {
  const p = getPlayer(state, pid);
  const tot = state.tot;
  if (!tot || tot.phase !== "bidding") throw bad("Bidding is closed.", 409, "phase");
  if (tot.bidEndsAt && now >= tot.bidEndsAt) throw bad("Bidding is closed.", 409, "phase");
  if (!isInt(widthC) || widthC < 1 || widthC > LIMITS.priceC) throw bad("Bid a spread width above 0.");
  if (tot.maxWidthC != null && widthC > tot.maxWidthC) throw bad(`Open at ${fmtC(tot.maxWidthC)} wide or tighter.`);
  const best = bestBid(tot);
  for (let i = tot.bids.length - 1; i >= 0; i--) {
    if (tot.bids[i].pid !== pid) continue;
    if (now - tot.bids[i].t < LIMITS.bidGapMs) throw bad("One bid every couple of seconds.", 429, "bidgap");
    break;
  }
  if (best && widthC >= best.widthC) throw bad(`You have to go tighter than ${fmtC(best.widthC)}.`, 409, "outbid", { bestC: best.widthC });
  tot.bids.push({ pid, widthC, t: now });
  if (tot.bids.length > 500) tot.bids.splice(0, tot.bids.length - 500);
  return { widthC, name: p.name };
}

function nextMaker(tot) {
  // bids are strictly tightening, so walk back from the end
  for (let i = tot.bids.length - 1; i >= 0; i--) {
    const b = tot.bids[i];
    if (!tot.passed.includes(b.pid)) return b;
  }
  return null;
}

function toQuoting(state, now) {
  const tot = state.tot;
  const b = nextMaker(tot);
  if (!b || state.players[b.pid]?.kicked) {
    if (b) {
      tot.passed.push(b.pid);
      return toQuoting(state, now);
    }
    tot.phase = "done";
    tot.result = tot.bids.length ? "noquote" : "nobids";
    tot.endedAt = now;
    return;
  }
  tot.phase = "quoting";
  tot.winner = b.pid;
  tot.widthC = b.widthC;
  tot.quoteEndsAt = tot.quoteSec ? now + tot.quoteSec * 1000 : null;
  note(state.players[b.pid], now, "tot", `You won the auction at ${fmtC(b.widthC)} wide. Quote your market now.`);
}

/** Admin "stop", or the bidding timer running out. */
export function totStop(state, now) {
  const tot = state.tot;
  if (!tot || tot.phase !== "bidding") throw bad("Bidding isn't open.", 409, "phase");
  toQuoting(state, now);
  return tot;
}

/** The winner didn't quote (timer or admin): the next-tightest bidder gets the market at their own width. */
export function totPass(state, now) {
  const tot = state.tot;
  if (!tot || tot.phase !== "quoting") throw bad("Nobody is quoting right now.", 409, "phase");
  tot.passed.push(tot.winner);
  tot.winner = null;
  tot.widthC = null;
  toQuoting(state, now);
  return tot;
}

export function totQuote(state, pid, bidC, askC, now) {
  getPlayer(state, pid);
  const tot = state.tot;
  if (!tot || tot.phase !== "quoting") throw bad("It isn't time to quote.", 409, "phase");
  if (tot.winner !== pid) throw bad("Only the auction winner quotes.", 403);
  if (!isInt(bidC) || !isInt(askC) || bidC < 0 || askC > LIMITS.priceC) throw bad("Quote a bid and an ask in dollars.");
  if (askC <= bidC) throw bad("Your ask has to be above your bid.");
  if (askC - bidC > tot.widthC) throw bad(`Your market can be at most ${fmtC(tot.widthC)} wide (you bid that).`);
  if (tot.lot * askC > LIMITS.notionalC) throw bad("That price is too large for the trade size.");
  tot.quote = { bidC, askC, t: now };
  tot.eligible = activePlayers(state)
    .filter((p) => p.id !== pid && now - p.seenAt < LIMITS.eligibleMs)
    .map((p) => p.id);
  tot.choices = {};
  if (!tot.eligible.length) {
    tot.phase = "done";
    tot.result = "nobody";
    tot.endedAt = now;
    return tot;
  }
  tot.phase = "trading";
  tot.tradeEndsAt = tot.tradeSec ? now + tot.tradeSec * 1000 : null;
  return tot;
}

function totFill(state, pid, side, forced, now) {
  const tot = state.tot;
  const buyer = side === "buy" ? pid : tot.winner;
  const seller = side === "buy" ? tot.winner : pid;
  const priceC = side === "buy" ? tot.quote.askC : tot.quote.bidC;
  const t = exec(state, { buyer, seller, asset: tot.asset, qty: tot.lot, priceC, via: "tot", forced }, now);
  tot.choices[pid] = { side, t: now, forced, priceC };
  const a = state.assets[tot.asset];
  const mm = state.players[tot.winner];
  const p = state.players[pid];
  note(p, now, "trade", `${forced ? "Time ran out, so a coin was flipped for you. " : ""}${side === "buy" ? "Bought" : "Sold"} ${tot.lot} ${a.name} ${side === "buy" ? "from" : "to"} ${mm.name} at ${fmtC(priceC)}`);
  return t;
}

function totMaybeDone(state, now) {
  const tot = state.tot;
  if (tot.eligible.every((id) => tot.choices[id])) {
    tot.phase = "done";
    tot.result = "complete";
    tot.endedAt = now;
  }
}

export function totChoose(state, pid, side, now) {
  getPlayer(state, pid);
  const tot = state.tot;
  if (!tot || tot.phase !== "trading") throw bad("The market isn't open to trade.", 409, "phase");
  if (tot.tradeEndsAt && now >= tot.tradeEndsAt) throw bad("Time is up.", 409, "phase");
  if (pid === tot.winner) throw bad("You are the market maker. Everyone else trades against you.");
  if (!tot.eligible.includes(pid)) throw bad("You joined after this market was quoted. You're in for the next one.", 403);
  if (tot.choices[pid]) throw bad("You already traded this market.", 409);
  if (side !== "buy" && side !== "sell") throw bad("Buy or sell?");
  const priceC = side === "buy" ? tot.quote.askC : tot.quote.bidC;
  const p = state.players[pid];
  const mm = state.players[tot.winner];
  if (shortfall(state, p, side, tot.asset, tot.lot, priceC, true) || shortfall(state, mm, side === "buy" ? "sell" : "buy", tot.asset, tot.lot, priceC, true)) {
    throw bad("That trade is too large.");
  }
  const t = totFill(state, pid, side, false, now);
  totMaybeDone(state, now);
  return t;
}

/** Admin "close", or the trading timer: everyone who hasn't picked gets a coin flip. */
export function totClose(state, now, rnd = Math.random) {
  const tot = state.tot;
  if (!tot || tot.phase !== "trading") throw bad("The market isn't open.", 409, "phase");
  for (const pid of tot.eligible) {
    if (tot.choices[pid]) continue;
    if (state.players[pid]?.kicked) continue;
    totFill(state, pid, rnd() < 0.5 ? "buy" : "sell", true, now);
  }
  tot.phase = "done";
  tot.result = "complete";
  tot.endedAt = now;
  return tot;
}

/** Back to regular trading. Trades already done stand. */
export function totEnd(state, now) {
  const tot = state.tot;
  if (!tot) return null;
  const a = state.assets[tot.asset];
  const buys = Object.values(tot.choices).filter((c) => c.side === "buy").length;
  const sells = Object.values(tot.choices).filter((c) => c.side === "sell").length;
  const mm = tot.winner ? state.players[tot.winner]?.name : null;
  logAdmin(
    state,
    now,
    tot.quote
      ? `Trade-or-tighten on ${a?.name}: ${mm} quoted ${fmtC(tot.quote.bidC)} / ${fmtC(tot.quote.askC)}; ${buys} bought, ${sells} sold`
      : `Trade-or-tighten on ${a?.name} ended (${tot.result ?? "cancelled"})`
  );
  state.tot = null;
  return tot;
}

/* ── the clock ────────────────────────────────────────────────────────── */

/** Is there anything a read should write first? */
export function isDue(state, now) {
  const tot = state.tot;
  if (tot) {
    if (tot.phase === "bidding" && tot.bidEndsAt && now >= tot.bidEndsAt) return true;
    if (tot.phase === "quoting" && tot.quoteEndsAt && now >= tot.quoteEndsAt) return true;
    if (tot.phase === "trading" && tot.tradeEndsAt && now >= tot.tradeEndsAt) return true;
  }
  for (const o of Object.values(state.offers)) {
    if (o.status === "pending" ? o.exp <= now : now - (o.doneAt ?? o.at) > LIMITS.offerKeepMs) return true;
  }
  return false;
}

export function applyDue(state, now, rnd = Math.random) {
  let changed = false;
  for (const o of Object.values(state.offers)) {
    if (o.status === "pending" && o.exp <= now) {
      closeOffer(o, "expired", now);
      changed = true;
    } else if (o.status !== "pending" && now - (o.doneAt ?? o.at) > LIMITS.offerKeepMs) {
      delete state.offers[o.id];
      changed = true;
    }
  }
  // a timer can roll through more than one phase if nobody read for a while
  for (let i = 0; i < 50 && state.tot; i++) {
    const tot = state.tot;
    if (tot.phase === "bidding" && tot.bidEndsAt && now >= tot.bidEndsAt) totStop(state, now);
    else if (tot.phase === "quoting" && tot.quoteEndsAt && now >= tot.quoteEndsAt) totPass(state, now);
    else if (tot.phase === "trading" && tot.tradeEndsAt && now >= tot.tradeEndsAt) totClose(state, now, rnd);
    else break;
    changed = true;
  }
  return changed;
}

/* ── restart ──────────────────────────────────────────────────────────── */

/** Same players, same assets, everyone back to the starting kit. */
export function restartRound(state, now) {
  state.offers = {};
  state.trades = [];
  state.tot = null;
  for (const id of state.assetOrder) {
    const a = state.assets[id];
    a.status = "live";
    a.settleC = null;
    a.lastC = null;
    delete a.settledAt;
  }
  for (const p of Object.values(state.players)) {
    p.cashC = state.settings.startCashC;
    p.pos = {};
    p.granted = { cashC: state.settings.startCashC, pos: {} };
    for (const id of state.assetOrder) {
      const a = state.assets[id];
      if (a.startQty > 0) {
        p.pos[id] = a.startQty;
        p.granted.pos[id] = a.startQty;
      }
    }
    p.sends = [];
    p.sentTo = {};
    p.spamUntil = 0;
    p.reports = {};
    p.bannedUntil = 0;
    if (!p.kicked) note(p, now, "grant", "The host restarted the round. Everyone is back to the starting kit.");
  }
  logAdmin(state, now, "Round restarted");
}

/* ── views ────────────────────────────────────────────────────────────── */

function publicAsset(a) {
  const out = {
    id: a.id,
    name: a.name,
    note: a.note,
    kind: a.kind,
    status: a.status,
    settleC: a.settleC,
    lastC: a.lastC,
    refC: a.refC,
    markC: markC(a),
    startQty: a.startQty,
  };
  if (a.kind === "option") {
    out.underlying = a.underlying;
    out.optType = a.optType;
    out.strikeC = a.strikeC;
  }
  return out;
}

const nameOf = (state, pid) => state.players[pid]?.name ?? "?";

function tradeView(state, t) {
  if (t.kind === "swap") {
    return { id: t.id, t: t.t, kind: "swap", from: t.from, to: t.to, fromName: nameOf(state, t.from), toName: nameOf(state, t.to), get: t.get, give: t.give, via: t.via, forced: false, struck: !!t.struck };
  }
  return {
    id: t.id,
    t: t.t,
    asset: t.asset,
    qty: t.qty,
    priceC: t.priceC,
    buyer: t.buyer,
    seller: t.seller,
    buyerName: nameOf(state, t.buyer),
    sellerName: nameOf(state, t.seller),
    via: t.via,
    forced: !!t.forced,
    struck: !!t.struck,
  };
}

function totView(state, pid, now) {
  const tot = state.tot;
  if (!tot) return null;
  const choices = Object.entries(tot.choices).map(([id, c]) => ({ pid: id, name: nameOf(state, id), side: c.side, forced: !!c.forced, t: c.t }));
  return {
    id: tot.id,
    asset: tot.asset,
    lot: tot.lot,
    phase: tot.phase,
    result: tot.result,
    maxWidthC: tot.maxWidthC,
    bidEndsAt: tot.bidEndsAt,
    bids: tot.bids
      .slice(-60)
      .reverse()
      .map((b) => ({ pid: b.pid, name: nameOf(state, b.pid), widthC: b.widthC, t: b.t })),
    bidCount: tot.bids.length,
    bestC: bestBid(tot)?.widthC ?? null,
    bestPid: bestBid(tot)?.pid ?? null,
    winner: tot.winner,
    winnerName: tot.winner ? nameOf(state, tot.winner) : null,
    widthC: tot.widthC,
    passed: tot.passed.map((id) => nameOf(state, id)),
    quoteEndsAt: tot.quoteEndsAt,
    quote: tot.quote ? { bidC: tot.quote.bidC, askC: tot.quote.askC } : null,
    tradeEndsAt: tot.tradeEndsAt,
    eligibleCount: tot.eligible.length,
    choices,
    buys: choices.filter((c) => c.side === "buy").length,
    sells: choices.filter((c) => c.side === "sell").length,
    amWinner: pid != null && tot.winner === pid,
    amEligible: pid != null && tot.eligible.includes(pid),
    myChoice: pid != null ? tot.choices[pid]?.side ?? null : null,
  };
}

function boardView(state, pid) {
  return activePlayers(state)
    .map((p) => ({ id: p.id, name: p.name, pnlC: pnlC(state, p), wealthC: wealthC(state, p), me: p.id === pid }))
    .sort((a, b) => b.pnlC - a.pnlC || a.name.localeCompare(b.name));
}

export function playerView(state, pid, now) {
  const p = getPlayer(state, pid);
  const incoming = [];
  const outgoing = [];
  for (const o of Object.values(state.offers)) {
    if (o.to === pid && o.status === "pending" && o.exp > now) {
      const from = state.players[o.from];
      incoming.push({
        id: o.id,
        from: o.from,
        fromName: from?.name ?? "?",
        kind: o.kind ?? "price",
        // from MY side: what the sender gives is what I get
        get: legsOf(o).give,
        give: legsOf(o).get,
        asset: o.asset,
        side: o.side,
        qty: o.qty,
        priceC: o.priceC,
        at: o.at,
        exp: o.exp,
        canReport: canReport(state, p, from, now),
        reported: !!from?.reports?.[pid] && from.spamUntil > now,
      });
    } else if (o.from === pid) {
      outgoing.push({
        id: o.id,
        to: o.to,
        toName: nameOf(state, o.to),
        kind: o.kind ?? "price",
        get: legsOf(o).get,
        give: legsOf(o).give,
        asset: o.asset,
        side: o.side,
        qty: o.qty,
        priceC: o.priceC,
        at: o.at,
        exp: o.exp,
        status: o.status === "pending" && o.exp <= now ? "expired" : o.status,
        doneAt: o.doneAt ?? null,
      });
    }
  }
  incoming.sort((a, b) => a.at - b.at);
  outgoing.sort((a, b) => b.at - a.at);
  const mine = [];
  for (let i = state.trades.length - 1; i >= 0 && mine.length < 60; i--) {
    const t = state.trades[i];
    if (!t.struck && (t.buyer === pid || t.seller === pid || t.from === pid || t.to === pid)) mine.push(tradeView(state, t));
  }
  const sent = sendCount(p, now);
  return {
    now,
    rev: state.rev ?? 0,
    room: {
      id: state.id,
      name: state.settings.name,
      tradingOpen: state.settings.tradingOpen,
      margin: state.settings.margin,
      showBoard: state.settings.showBoard,
      offerTtlSec: state.settings.offerTtlSec,
      tradeUi: state.settings.tradeUi === "swap" ? "swap" : "price",
      sendsPerMin: LIMITS.sendsPerMin,
    },
    me: {
      id: p.id,
      name: p.name,
      cashC: p.cashC,
      pos: p.pos,
      wealthC: wealthC(state, p),
      pnlC: pnlC(state, p),
      bannedUntil: p.bannedUntil > now ? p.bannedUntil : 0,
      flagged: p.spamUntil > now,
      sent,
      sendsLeft: Math.max(0, LIMITS.sendsPerMin - sent),
      seq: p.seq,
      notes: p.notes,
    },
    assets: state.assetOrder.map((id) => publicAsset(state.assets[id])),
    players: activePlayers(state)
      .filter((x) => x.id !== pid)
      .map((x) => ({ id: x.id, name: x.name, online: now - x.seenAt < LIMITS.onlineMs }))
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
    incoming,
    outgoing: outgoing.slice(0, 30),
    trades: mine,
    tape: state.trades
      .filter((t) => !t.struck)
      .slice(-40)
      .reverse()
      .map((t) => tradeView(state, t)),
    reportable: activePlayers(state)
      .filter((x) => x.id !== pid && canReport(state, p, x, now))
      .map((x) => ({ id: x.id, name: x.name })),
    board: state.settings.showBoard ? boardView(state, pid) : null,
    tot: totView(state, pid, now),
  };
}

export function adminView(state, now) {
  return {
    now,
    rev: state.rev ?? 0,
    room: { id: state.id, createdAt: state.createdAt, ...state.settings },
    limits: { sendsPerMin: LIMITS.sendsPerMin, spamOver: LIMITS.spamOver, banMs: LIMITS.banMs },
    assets: state.assetOrder.map((id) => {
      const a = state.assets[id];
      let long = 0;
      let short = 0;
      for (const p of Object.values(state.players)) {
        const q = p.pos[id] ?? 0;
        if (q > 0) long += q;
        else short -= q;
      }
      return { ...publicAsset(a), source: a.source, secretC: a.secretC, secretNote: a.secretNote, long, short, trades: state.trades.filter((t) => touches(t, id)).length };
    }),
    players: Object.values(state.players)
      .map((p) => ({
        id: p.id,
        name: p.name,
        kicked: p.kicked,
        cashC: p.cashC,
        pos: p.pos,
        wealthC: wealthC(state, p),
        pnlC: pnlC(state, p),
        online: now - p.seenAt < LIMITS.onlineMs,
        seenAt: p.seenAt,
        sent: sendCount(p, now),
        flagged: p.spamUntil > now,
        reports: p.spamUntil > now ? Object.keys(p.reports).length : 0,
        bannedUntil: p.bannedUntil > now ? p.bannedUntil : 0,
        banCount: p.banCount ?? 0,
      }))
      .sort((a, b) => Number(a.kicked) - Number(b.kicked) || b.pnlC - a.pnlC || a.name.localeCompare(b.name)),
    pending: Object.values(state.offers).filter((o) => o.status === "pending" && o.exp > now).length,
    tape: state.trades.slice(-80).reverse().map((t) => tradeView(state, t)),
    tradeCount: state.trades.length,
    tot: totView(state, null, now),
    log: state.log.slice(-60).reverse(),
  };
}
