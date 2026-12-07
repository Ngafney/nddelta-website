/** Client API: requests, who-am-I storage, and the proof that a person tapped. */
import { proofOf } from "../shared/proof.js";

const BASE = "/api/trade";

async function request(method, path, body) {
  let res;
  // a request that never comes back must not freeze the screen: give up after 10 s
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10_000);
  try {
    res = await fetch(`${BASE}/${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: stop.signal,
    });
    clearTimeout(timer);
  } catch {
    clearTimeout(timer);
    const e = new Error("Can't reach the server. Check your connection.");
    e.code = "network";
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error ?? `Something went wrong (${res.status}).`);
    e.status = res.status;
    e.code = data.code ?? null;
    e.extra = data.extra ?? null;
    throw e;
  }
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body) => request("POST", path, body ?? {}),
};

/* ── who am I ─────────────────────────────────────────────────────────── */

/** `?dev=anything` gives a tab its own identity (several players in one browser, for testing). */
const isLocal = import.meta.env.DEV || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const devOverride = isLocal ? new URLSearchParams(location.search).get("dev") : null;
const key = (k) => (devOverride ? `${k}:${devOverride}` : k);

export function loadPlayer() {
  try {
    const p = JSON.parse(localStorage.getItem(key("tradePlayer")));
    return p?.playerId && p?.token ? p : null;
  } catch {
    return null;
  }
}
export function savePlayer(p) {
  try {
    localStorage.setItem(key("tradePlayer"), JSON.stringify({ playerId: p.playerId, token: p.token, name: p.name }));
  } catch {}
}
export function clearPlayer() {
  try {
    localStorage.removeItem(key("tradePlayer"));
  } catch {}
}

export function loadAdmin() {
  try {
    return sessionStorage.getItem("tradeAdmin") || null;
  } catch {
    return null;
  }
}
export function saveAdmin(token) {
  try {
    if (token) sessionStorage.setItem("tradeAdmin", token);
    else sessionStorage.removeItem("tradeAdmin");
  } catch {}
}

/* ── the tap ──────────────────────────────────────────────────────────── */

let down = null;
let up = null;
if (typeof window !== "undefined") {
  const opts = { capture: true, passive: true };
  window.addEventListener(
    "pointerdown",
    (e) => {
      down = { t: performance.now(), x: e.clientX, y: e.clientY, tr: e.isTrusted, k: "p" };
      up = null;
    },
    opts
  );
  window.addEventListener(
    "pointerup",
    (e) => {
      if (down && down.k === "p") up = { t: performance.now(), tr: e.isTrusted };
    },
    opts
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Enter" || e.key === " ") {
        if (e.repeat) return;
        down = { t: performance.now(), x: 0, y: 0, tr: e.isTrusted, k: "k" };
        up = null;
      }
    },
    opts
  );
}

/** A description of the tap or key press that is triggering an action right now. */
export function gesture() {
  const now = performance.now();
  const d = down ?? { t: 0, x: 0, y: 0, tr: false, k: "p" };
  const pointer = d.k === "p";
  const end = pointer ? up?.t ?? now : d.t;
  return JSON.stringify({
    tr: !!(d.tr && (!pointer || !up || up.tr)),
    wd: navigator.webdriver === true,
    vis: document.visibilityState,
    k: d.k,
    d: Math.round(d.t),
    u: pointer ? Math.round(end) : 0,
    age: Math.round(now - end),
    x: Math.round(d.x),
    y: Math.round(d.y),
    w: window.innerWidth,
    h: window.innerHeight,
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Send an action that moves money. `step` is the latest { seq, nonce } the
 * page was shown. If another action slipped in first the server says "stale"
 * and hands back the fresh pair, so one retry is enough.
 */
export async function act(route, body, player, step) {
  const gs = gesture();
  let { seq, nonce } = step;
  let last = null;
  for (let i = 0; i < 4; i++) {
    try {
      return await api.post(route, { ...body, playerId: player.playerId, token: player.token, seq, gs, proof: proofOf(nonce, route, gs) });
    } catch (e) {
      last = e;
      if (e.code === "stale" && e.extra) {
        seq = e.extra.seq;
        nonce = e.extra.nonce;
        continue;
      }
      if (e.code === "fast") {
        await sleep(380);
        continue;
      }
      if (e.code === "early" && e.extra?.waitMs > 0 && e.extra.waitMs < 3000) {
        await sleep(e.extra.waitMs + 60);
        continue;
      }
      throw e;
    }
  }
  throw last;
}

export const withPlayer = (player, body = {}) => ({ ...body, playerId: player.playerId, token: player.token });
