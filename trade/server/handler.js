/**
 * The trading floor's API in one router, mounted three ways:
 *   - api/trade/router.mjs   (Vercel serverless, production: nddelta.com/trade)
 *   - trade/dev-server.js    (plain node http, local dev)
 *   - trade/serve.js         (one process serving app + API, for a room on one laptop)
 *
 * One room, one JSON document, compare-and-swap on every write (as the weekly
 * games do). All the rules live in shared/engine.js; this file is storage,
 * who-are-you, the browser check and the route table.
 *
 * Nothing runs on a timer. Whoever reads next brings the room up to date
 * (requests expiring, trade-or-tighten clocks running out).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import * as kv from "./kv.js";
import * as E from "../shared/engine.js";
import { GameError, LIMITS } from "../shared/engine.js";
import { proofOf, gestureProblem } from "../shared/proof.js";
import { FERMI, DRAWS } from "../shared/fermi.js";

/* ── secrets ──────────────────────────────────────────────────────────── */

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const DEFAULT_SECRET = "trade-dev-secret";
const IS_PROD = process.env.VERCEL === "1" || process.env.NODE_ENV === "production";

function resolveSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const store = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (store) return sha(`trade|session|${store}`);
  if (process.env.VERCEL) return DEFAULT_SECRET;
  // A room on one laptop: a random secret, kept in .data so a restart doesn't sign everyone out.
  try {
    const file = fileURLToPath(new URL("../.data/session-secret", import.meta.url));
    if (fs.existsSync(file)) {
      const saved = fs.readFileSync(file, "utf8").trim();
      if (saved.length >= 32) return saved;
    }
    const fresh = crypto.randomBytes(32).toString("hex");
    fs.mkdirSync(fileURLToPath(new URL("../.data/", import.meta.url)), { recursive: true });
    fs.writeFileSync(file, fresh, { mode: 0o600 });
    return fresh;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}
const SECRET = resolveSecret();
if (SECRET === DEFAULT_SECRET && IS_PROD) console.warn("[trade] No SESSION_SECRET and no store token: player and admin tokens are forgeable.");

const rid = (n = 8) => crypto.randomBytes(n).toString("hex");
const playerToken = (pid) => sha(`${SECRET}|trade-player|${pid}`);
const adminToken = (hash) => sha(`${SECRET}|trade-admin|${hash}`);
const nonceFor = (pid, seq) => sha(`${SECRET}|trade-nonce|${pid}|${seq}`).slice(0, 32);
const rnd = () => crypto.randomInt(0, 0x100000000) / 0x100000000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const http = (status, message, code, extra) => new GameError(message, status, code ?? null, extra ?? null);
const safeEq = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/* ── storage: one document, compare-and-swap ──────────────────────────── */

const DOC = "trade:room";
const DOCV = "trade:room:v";
const ARCHIVE = "trade:archive";
const ADMIN_PASSWORD = process.env.TRADE_ADMIN_PASSWORD || "123";

const READ_CACHE_MS = 400;
let cached = { value: null, version: "", at: 0 };
const cacheStore = (value, version) => (cached = { value, version, at: Date.now() });

let writeQueue = Promise.resolve();
function queued(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.then(
    () => {},
    () => {}
  );
  return run;
}

/** Read-modify-write. `fn(state, out)` mutates; set out.readOnly to skip the write. Replayed on a lost race. */
function tx(fn, now) {
  return queued(async () => {
    let cur = await kv.casGet(DOC, DOCV);
    for (let i = 0; i < 24; i++) {
      const state = cur.value ? JSON.parse(cur.value) : E.newRoom({}, now, `r${rid(4)}`);
      const out = {};
      state.rev = (state.rev ?? 0) + 1;
      E.applyDue(state, now, rnd);
      const result = fn(state, out);
      if (out.readOnly && cur.value) return result;
      const next = String((Number(cur.version) || 0) + 1);
      const res = await kv.casSet(DOC, DOCV, cur.version, JSON.stringify(state), next);
      if (res.ok) {
        cacheStore(res.value, res.version);
        return result;
      }
      // the store just handed us the newest room: retry on it at once (waiting only lets it go stale again)
      cur = { value: res.value, version: res.version };
    }
    throw http(503, "The floor is busy. Try that again.", "busy");
  });
}

async function readRoom(now) {
  if (cached.value && Date.now() - cached.at < READ_CACHE_MS) return JSON.parse(cached.value);
  const cur = await kv.casGet(DOC, DOCV);
  if (!cur.value) return tx((state) => state, now);
  cacheStore(cur.value, cur.version);
  return JSON.parse(cur.value);
}

/* ── who are you ──────────────────────────────────────────────────────── */

const buckets = new Map();
function rateLimit(key, max, windowMs, message = "Slow down a moment.") {
  if (process.env.TRADE_NO_RATELIMIT === "1" && !IS_PROD) return;
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) throw http(429, message, "rate");
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 8000) buckets.clear();
}

function requireCreds(body) {
  const pid = body?.playerId;
  if (typeof pid !== "string" || !/^[a-f0-9]{16}$/.test(pid) || !safeEq(body.token, playerToken(pid))) throw http(401, "Join the game first.", "auth");
  return pid;
}

function requireAdmin(body) {
  if (!safeEq(body?.token, adminToken(sha(ADMIN_PASSWORD)))) throw http(401, "Wrong or missing host password.", "auth");
}

/**
 * The gate on every action that moves money: it has to come from the page,
 * from a real tap, in step with the state the page was just shown.
 */
function humanGate(state, pid, body, route, meta, now) {
  const p = E.getPlayer(state, pid);
  if (meta?.browser) throw http(403, "Trading only works from the page in your browser.", "browser", { why: meta.browser });
  if (body.seq !== p.seq) throw http(409, "Out of step. Try again.", "stale", { seq: p.seq, nonce: nonceFor(pid, p.seq) });
  const why = gestureProblem(body.gs);
  if (why) throw http(403, "Tap the button yourself: scripts can't trade here.", "human", { why });
  if (!safeEq(body.proof, proofOf(nonceFor(pid, p.seq), route, body.gs))) throw http(403, "Tap the button yourself: scripts can't trade here.", "human", { why: "proof" });
  if (now - p.lastActAt < LIMITS.minActGapMs) throw http(429, "Too fast. Try again.", "fast");
  // one tap, one action: the same press can't be spent twice
  const tap = sha(String(body.gs)).slice(0, 16);
  if (p.lastTap === tap) throw http(403, "Tap the button again.", "human", { why: "reused tap" });
  p.lastTap = tap;
  p.seq += 1;
  p.lastActAt = now;
  p.seenAt = now;
  return p;
}

const withNonce = (state, pid, now) => {
  const view = E.playerView(state, pid, now);
  view.me.nonce = nonceFor(pid, view.me.seq);
  return view;
};

const dollars = (x, what, opts) => {
  const c = E.toCents(x, opts);
  if (c == null) throw http(400, `${what} must be a dollar amount.`);
  return c;
};
const whole = (x, what, opts) => {
  const q = E.toQty(x, opts);
  if (q == null) throw http(400, `${what} must be a whole number.`);
  return q;
};

/* ── routes ───────────────────────────────────────────────────────────── */

const PRESENCE_MS = 20_000; // each "I'm here" rewrites the whole room, so not too often

export async function handle(method, route, body, meta = {}, nowArg) {
  const now = nowArg ?? Date.now();
  const ip = meta.ip ?? "anon";
  body = body && typeof body === "object" ? body : {};

  switch (`${method} ${route}`) {
    case "GET health": {
      return { ok: true, game: "trade", kv: kv.KV_MODE, persistent: kv.KV_PERSISTENT };
    }

    /* ── players ── */

    case "POST join": {
      // a whole room can share one address (campus Wi-Fi), so this only stops a flood
      rateLimit(`join:${ip}`, 300, 60_000, "Too many joins from this network. Wait a minute.");
      const pid = rid(8);
      const view = await tx((state) => {
        E.addPlayer(state, pid, body.name, now);
        return withNonce(state, pid, now);
      }, now);
      return { playerId: pid, token: playerToken(pid), name: view.me.name, state: view };
    }

    case "POST state": {
      const pid = requireCreds(body);
      rateLimit(`state:${pid}`, 240, 60_000);
      let state = await readRoom(now);
      if (!Object.hasOwn(state.players, pid)) {
        // this copy may be a moment older than their join (another server wrote it): look again before saying no
        const cur = await kv.casGet(DOC, DOCV);
        if (cur.value) {
          cacheStore(cur.value, cur.version);
          state = JSON.parse(cur.value);
        }
      }
      const p = E.getPlayer(state, pid);
      if (E.isDue(state, now) || now - p.seenAt > PRESENCE_MS) {
        return tx((s) => {
          E.getPlayer(s, pid).seenAt = now;
          return withNonce(s, pid, now);
        }, now);
      }
      return withNonce(state, pid, now);
    }

    case "POST offer": {
      const pid = requireCreds(body);
      rateLimit(`act:${pid}`, 40, 10_000);
      // two shapes: buy/sell at a price, or "you get / you give" with any mix of assets and cash
      const swap = body.get !== undefined || body.give !== undefined;
      const leg = (raw) => (raw && typeof raw === "object" && !Array.isArray(raw) ? { cashC: raw.cash == null || raw.cash === "" ? 0 : dollars(raw.cash, "Cash", { max: LIMITS.notionalC }), pos: raw.pos } : raw);
      const spec = swap ? { to: body.to, get: leg(body.get), give: leg(body.give) } : { to: body.to, asset: body.asset, side: body.side, qty: whole(body.qty, "Quantity"), priceC: dollars(body.price, "Price") };
      return tx((state) => {
        humanGate(state, pid, body, route, meta, now);
        const o = E.sendOffer(state, pid, spec, now);
        return { ok: true, offer: o.id, state: withNonce(state, pid, now) };
      }, now);
    }

    case "POST accept": {
      const pid = requireCreds(body);
      rateLimit(`act:${pid}`, 40, 10_000);
      return tx((state) => {
        humanGate(state, pid, body, route, meta, now);
        const res = E.acceptOffer(state, pid, String(body.oid ?? ""), now);
        return { ok: res.ok, error: res.error ?? null, state: withNonce(state, pid, now) };
      }, now);
    }

    case "POST decline":
    case "POST cancel": {
      const pid = requireCreds(body);
      rateLimit(`act:${pid}`, 40, 10_000);
      {
        // already closed: answer from what we have instead of rewriting the whole room
        const seen = await readRoom(now);
        const o = typeof body.oid === "string" && Object.hasOwn(seen.offers, body.oid) ? seen.offers[body.oid] : null;
        if (o && o.status !== "pending" && (o.from === pid || o.to === pid)) {
          E.getPlayer(seen, pid);
          return { ok: true, state: withNonce(seen, pid, now) };
        }
      }
      return tx((state) => {
        if (route === "decline") E.declineOffer(state, pid, String(body.oid ?? ""), now);
        else E.cancelOffer(state, pid, String(body.oid ?? ""), now);
        return { ok: true, state: withNonce(state, pid, now) };
      }, now);
    }

    case "POST report": {
      const pid = requireCreds(body);
      rateLimit(`report:${pid}`, 10, 60_000);
      return tx((state) => {
        const res = E.reportSpam(state, pid, String(body.target ?? ""), now);
        return { ok: true, ...res, state: withNonce(state, pid, now) };
      }, now);
    }

    case "POST tot/bid": {
      const pid = requireCreds(body);
      rateLimit(`act:${pid}`, 40, 10_000);
      const widthC = dollars(body.width, "Width");
      return tx((state) => {
        humanGate(state, pid, body, route, meta, now);
        E.totBid(state, pid, widthC, now);
        return { ok: true, state: withNonce(state, pid, now) };
      }, now);
    }

    case "POST tot/quote": {
      const pid = requireCreds(body);
      rateLimit(`act:${pid}`, 40, 10_000);
      const bidC = dollars(body.bid, "Bid");
      const askC = dollars(body.ask, "Ask");
      return tx((state) => {
        humanGate(state, pid, body, route, meta, now);
        E.totQuote(state, pid, bidC, askC, now);
        return { ok: true, state: withNonce(state, pid, now) };
      }, now);
    }

    case "POST tot/choose": {
      const pid = requireCreds(body);
      rateLimit(`act:${pid}`, 40, 10_000);
      return tx((state) => {
        humanGate(state, pid, body, route, meta, now);
        E.totChoose(state, pid, body.side, now);
        return { ok: true, state: withNonce(state, pid, now) };
      }, now);
    }

    /* ── host ── */

    case "POST admin/auth": {
      // the right password always gets in; only wrong guesses are counted
      if (typeof body.password !== "string" || !safeEq(sha(body.password), sha(ADMIN_PASSWORD))) {
        rateLimit(`auth:${ip}`, 30, 60_000, "Too many tries. Wait a minute.");
        throw http(401, "Wrong password.", "auth");
      }
      return { token: adminToken(sha(ADMIN_PASSWORD)) };
    }

    case "POST admin/state": {
      requireAdmin(body);
      const state = await readRoom(now);
      if (E.isDue(state, now)) return tx((s) => E.adminView(s, now), now);
      return E.adminView(state, now);
    }

    case "POST admin/settings": {
      requireAdmin(body);
      return tx((state) => {
        state.settings = E.readSettings(body, state.settings);
        return E.adminView(state, now);
      }, now);
    }

    /** Wipe: new room, nobody in it, no assets (or the same assets, unsettled, if keepAssets). */
    case "POST admin/new": {
      requireAdmin(body);
      const old = await readRoom(now);
      if (old.trades.length || Object.keys(old.players).length) {
        await kv.pushCapped(
          ARCHIVE,
          {
            id: old.id,
            name: old.settings.name,
            endedAt: now,
            trades: old.trades.length,
            board: E.activePlayers(old)
              .map((p) => ({ name: p.name, pnlC: E.pnlC(old, p), wealthC: E.wealthC(old, p) }))
              .sort((a, b) => b.pnlC - a.pnlC),
            assets: old.assetOrder.map((id) => ({ name: old.assets[id].name, settleC: old.assets[id].settleC })),
          },
          20
        );
      }
      return tx((state) => {
        const settings = E.readSettings(body, state.settings);
        const fresh = E.newRoom(settings, now, `r${rid(4)}`);
        fresh.rev = state.rev;
        if (body.keepAssets) {
          for (const id of state.assetOrder) {
            const a = { ...state.assets[id], status: "live", settleC: null, lastC: null };
            delete a.settledAt;
            fresh.assets[id] = a;
            fresh.assetOrder.push(id);
          }
          fresh.seq = state.seq;
        }
        for (const k of Object.keys(state)) delete state[k];
        Object.assign(state, fresh);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/restart": {
      requireAdmin(body);
      return tx((state) => {
        E.restartRound(state, now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/asset": {
      requireAdmin(body);
      return tx((state) => {
        E.addAsset(
          state,
          {
            kind: "stock",
            name: body.name,
            note: body.note,
            startQty: body.startQty === "" || body.startQty == null ? 0 : whole(body.startQty, "Starting units"),
            refC: body.ref === "" || body.ref == null ? null : dollars(body.ref, "Reference price"),
            secretC: body.answer === "" || body.answer == null ? null : dollars(body.answer, "Hidden answer"),
            secretNote: body.note,
          },
          now
        );
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/option": {
      requireAdmin(body);
      return tx((state) => {
        E.addAsset(
          state,
          {
            kind: "option",
            name: body.name,
            note: body.note,
            underlying: body.underlying,
            optType: body.optType,
            strikeC: dollars(body.strike, "Strike"),
            startQty: body.startQty === "" || body.startQty == null ? 0 : whole(body.startQty, "Starting units"),
          },
          now
        );
        return E.adminView(state, now);
      }, now);
    }

    /** A random question from the deck that isn't on the floor yet. */
    case "POST admin/fermi": {
      requireAdmin(body);
      return tx((state) => {
        const used = new Set(Object.values(state.assets).map((a) => a.name.toLowerCase()));
        const free = FERMI.filter((f) => !used.has(f.name.toLowerCase()));
        if (!free.length) throw http(409, "Every question in the deck is already on the floor.");
        const f = free[Math.floor(rnd() * free.length)];
        E.addAsset(
          state,
          { kind: "stock", name: f.name, note: `${f.q}. Settles at the answer, in dollars.`, startQty: body.startQty ? whole(body.startQty, "Starting units") : 0, secretC: f.a * 100, secretNote: f.q, source: "fermi" },
          now
        );
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/draw": {
      requireAdmin(body);
      const d = typeof body.type === "string" && Object.hasOwn(DRAWS, body.type) ? DRAWS[body.type] : null;
      if (!d) throw http(400, "Pick a kind of random draw.");
      return tx((state) => {
        let name = E.cleanName(body.name, LIMITS.assetNameLen);
        if (!name) {
          const base = d.label.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(" ").slice(0, 3).join("-");
          let n = 1;
          const taken = new Set(Object.values(state.assets).map((a) => a.name.toLowerCase()));
          name = base;
          while (taken.has(name.toLowerCase())) name = `${base}-${++n}`;
        }
        E.addAsset(state, { kind: "stock", name, note: d.note, startQty: body.startQty ? whole(body.startQty, "Starting units") : 0, secretC: d.roll(rnd) * 100, secretNote: d.label, source: "draw" }, now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/asset/edit": {
      requireAdmin(body);
      return tx((state) => {
        const patch = {};
        if (body.name != null) patch.name = body.name;
        if (body.note != null) patch.note = body.note;
        if (body.ref !== undefined) patch.refC = body.ref === "" || body.ref == null ? null : dollars(body.ref, "Reference price");
        if (body.answer !== undefined) patch.secretC = body.answer === "" || body.answer == null ? null : dollars(body.answer, "Hidden answer");
        E.editAsset(state, String(body.id ?? ""), patch, now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/asset/remove": {
      requireAdmin(body);
      return tx((state) => {
        E.removeAsset(state, String(body.id ?? ""), now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/settle": {
      requireAdmin(body);
      return tx((state) => {
        const a = state.assets[String(body.id ?? "")];
        if (!a) throw http(404, "No such asset.");
        const valueC = body.value === "" || body.value == null ? a.secretC : dollars(body.value, "Settlement");
        if (valueC == null) throw http(400, "Type the settlement value.");
        const settled = E.settleAsset(state, a.id, valueC, now);
        return { settled, ...E.adminView(state, now) };
      }, now);
    }

    case "POST admin/adjust": {
      requireAdmin(body);
      return tx((state) => {
        E.adjust(
          state,
          {
            pid: String(body.pid ?? ""),
            cashC: body.cash === "" || body.cash == null ? 0 : dollars(body.cash, "Cash", { signed: true }),
            asset: body.asset || null,
            qty: body.qty === "" || body.qty == null ? 0 : whole(body.qty, "Units", { signed: true }),
          },
          now
        );
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/strike": {
      requireAdmin(body);
      return tx((state) => {
        if (body.pid != null) E.strikePlayer(state, String(body.pid), now);
        else E.strikeTrade(state, String(body.tid ?? ""), now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/kick": {
      requireAdmin(body);
      return tx((state) => {
        E.kickPlayer(state, String(body.pid ?? ""), now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/unban": {
      requireAdmin(body);
      return tx((state) => {
        E.unban(state, String(body.pid ?? ""), now);
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/tot/start": {
      requireAdmin(body);
      return tx((state) => {
        E.totStart(
          state,
          {
            asset: String(body.asset ?? ""),
            bidSec: body.bidSec === "" || body.bidSec == null ? 0 : whole(body.bidSec, "Bidding time", { max: 3600 }),
            quoteSec: body.quoteSec === "" || body.quoteSec == null ? 60 : whole(body.quoteSec, "Quote time", { max: 3600 }),
            tradeSec: body.tradeSec === "" || body.tradeSec == null ? 30 : whole(body.tradeSec, "Trading time", { max: 3600 }),
            lot: body.lot === "" || body.lot == null ? 1 : whole(body.lot, "Size"),
            maxWidthC: body.maxWidth === "" || body.maxWidth == null ? null : dollars(body.maxWidth, "Opening width"),
          },
          now
        );
        return E.adminView(state, now);
      }, now);
    }

    case "POST admin/tot/stop":
    case "POST admin/tot/pass":
    case "POST admin/tot/close":
    case "POST admin/tot/end": {
      requireAdmin(body);
      return tx((state) => {
        if (route === "admin/tot/stop") E.totStop(state, now);
        else if (route === "admin/tot/pass") E.totPass(state, now);
        else if (route === "admin/tot/close") E.totClose(state, now, rnd);
        else E.totEnd(state, now);
        return E.adminView(state, now);
      }, now);
    }

    default:
      throw http(404, "No such route.");
  }
}

/* ── http ─────────────────────────────────────────────────────────────── */

/** Does this request look like it came from our own page in a real browser? Returns a reason, or null. */
export function browserProblem(headers) {
  const ua = String(headers["user-agent"] ?? "");
  if (!/Mozilla\/5\.0/.test(ua) || /curl|python|node|axios|okhttp|go-http|java\/|wget|postman|insomnia|httpie|headless|phantom|selenium|puppeteer|playwright/i.test(ua)) return "client";
  const site = headers["sec-fetch-site"];
  if (site && site !== "same-origin") return "cross-site";
  const origin = headers["origin"];
  if (origin && site !== "same-origin") {
    let host = null;
    try {
      host = new URL(String(origin)).host;
    } catch {
      return "origin";
    }
    const mine = [headers["x-forwarded-host"], headers["host"]].filter(Boolean).map((h) => String(h).split(",")[0].trim());
    if (!mine.includes(host)) return "origin";
  }
  if (!site && !origin) return "no browser headers";
  return null;
}

const MAX_BODY = 16 * 1024;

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
          if (size > MAX_BODY) throw http(413, "Request too large.");
          chunks.push(c);
        }
        const raw = Buffer.concat(chunks).toString("utf8");
        body = raw ? JSON.parse(raw) : {};
      }
    }
    // Only a proxy we actually sit behind may say who the caller is; anyone can send these headers.
    const proxied = process.env.VERCEL ? req.headers["x-vercel-forwarded-for"] : process.env.TRADE_TRUST_PROXY === "1" ? req.headers["cf-connecting-ip"] || req.headers["x-real-ip"] : null;
    const ip = proxied || req.socket?.remoteAddress || "anon";
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};
    if (JSON.stringify(body).length > MAX_BODY) throw http(413, "Request too large.");
    const result = await handle(req.method, route, body, { ip: String(ip), browser: browserProblem(req.headers) });
    res.statusCode = 200;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result));
  } catch (e) {
    const status = e instanceof SyntaxError ? 400 : e.status ?? e.statusCode ?? 500;
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (status >= 500) console.error("[trade api]", e);
    res.end(JSON.stringify({ error: status >= 500 && !(e instanceof GameError) ? "Server error. Try again." : e.message ?? "Server error.", code: e.code ?? null, extra: e.extra ?? null }));
  }
}
