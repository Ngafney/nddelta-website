/** Client API, device identity, and the player session. */

const BASE = "/api/ndtceg";

async function request(method, path, body) {
  const res = await fetch(`${BASE}/${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error ?? `HTTP ${res.status}`);
    e.status = res.status;
    e.code = data.code ?? null;
    throw e;
  }
  return data;
}

export const api = {
  get: (path, params) => request("GET", params ? `${path}?${new URLSearchParams(params)}` : path),
  post: (path, body) => request("POST", path, body ?? {}),
};

/* ── device identity ──────────────────────────────────────────────────── */

const DEVICE_KEY = "ndtcDevice";

function randomId() {
  const a = new Uint8Array(16);
  window.crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** `?dev=anything` gives a tab its own identity (for testing several players in one browser). */
const devOverride = new URLSearchParams(location.search).get("dev");
const storeKey = (k) => (devOverride ? `${k}:${devOverride}` : k);

export function deviceId() {
  if (devOverride) return `devtab-${devOverride}-${"x".repeat(8)}`.slice(0, 64);
  let id = null;
  try {
    id = localStorage.getItem(DEVICE_KEY);
  } catch {}
  if (!id) {
    const m = document.cookie.match(/(?:^|; )ndtcDevice=([^;]*)/);
    id = m ? decodeURIComponent(m[1]) : null;
  }
  if (!id || id.length < 8) id = randomId();
  try {
    localStorage.setItem(DEVICE_KEY, id);
  } catch {}
  try {
    document.cookie = `ndtcDevice=${encodeURIComponent(id)}; path=/; max-age=315360000; samesite=lax`;
  } catch {}
  return id;
}

const KEY = "ndtcPlayer";
export function loadPlayer() {
  try {
    const p = JSON.parse(localStorage.getItem(storeKey(KEY)));
    return p?.playerId && p?.token ? p : null;
  } catch {
    return null;
  }
}
export function savePlayer(p) {
  try {
    localStorage.setItem(storeKey(KEY), JSON.stringify({ playerId: p.playerId, token: p.token, name: p.name }));
  } catch {}
}
export function clearPlayer() {
  try {
    localStorage.removeItem(storeKey(KEY));
  } catch {}
}
export const withPlayer = (player, body = {}) => ({ ...body, playerId: player.playerId, token: player.token });

export function loadPref(k, fallback) {
  try {
    const v = localStorage.getItem(`ndtc:${k}`);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
export function savePref(k, v) {
  try {
    localStorage.setItem(`ndtc:${k}`, JSON.stringify(v));
  } catch {}
}
