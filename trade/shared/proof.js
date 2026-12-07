/**
 * The "you have to be at the page" check, shared by the browser and the server.
 *
 * Every action that moves money carries:
 *   seq    the player's action counter, which the server hands out in each
 *          state poll and bumps on every use (so nothing can be replayed and
 *          a sender has to keep reading the page's state);
 *   gs     a JSON string describing the real tap or click that triggered it
 *          (trusted event, press and release times, position, page visible);
 *   proof  sha256(nonce | route | gs), where the nonce is tied to seq.
 *
 * This cannot make scripting impossible: a browser can always be driven by
 * a program. It does stop the cheap version (curl, Python, a loop pasted in
 * the console that calls the API), and the rate limit and spam reports are
 * the backstop for the rest.
 *
 * sha256 is written out because crypto.subtle is missing on plain-http pages
 * (a laptop serving the room over the LAN) and it has to be synchronous.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
  0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8(str) {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
  const s = unescape(encodeURIComponent(str));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function sha256(str) {
  const msg = utf8(String(str));
  const len = msg.length;
  const total = (((len + 8) >> 6) + 1) << 6;
  const data = new Uint8Array(total);
  data.set(msg);
  data[len] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(total - 8, Math.floor((len * 8) / 0x100000000));
  view.setUint32(total - 4, (len * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  let out = "";
  for (let i = 0; i < 8; i++) out += h[i].toString(16).padStart(8, "0");
  return out;
}

export const proofOf = (nonce, route, gs) => sha256(`${nonce}|${route}|${gs}`);

export const GESTURE = {
  maxAgeMs: 30_000, // how old the tap may be when the request arrives (covers one automatic retry)
  minPressMs: 0, // trackpad taps can be near-instant; a press can't end before it starts
  maxPressMs: 20_000,
};

/** Server side: is this the description of a real, recent tap on a visible page? Returns a reason or null. */
export function gestureProblem(gs) {
  if (typeof gs !== "string" || gs.length < 10 || gs.length > 600) return "missing";
  let g;
  try {
    g = JSON.parse(gs);
  } catch {
    return "unreadable";
  }
  if (!g || typeof g !== "object") return "unreadable";
  if (g.tr !== true) return "untrusted event";
  if (g.wd === true) return "automated browser";
  if (g.vis !== "visible") return "page not visible";
  if (g.k !== "p" && g.k !== "k") return "kind";
  for (const key of ["d", "u", "age", "x", "y", "w", "h"]) if (typeof g[key] !== "number" || !Number.isFinite(g[key])) return "shape";
  if (g.age < 0 || g.age > GESTURE.maxAgeMs) return "stale tap";
  if (g.k === "p") {
    const press = g.u - g.d;
    if (press < GESTURE.minPressMs || press > GESTURE.maxPressMs) return "press timing";
    if (g.x < 0 || g.y < 0 || g.x > g.w + 1 || g.y > g.h + 1) return "position";
    if (g.w < 100 || g.h < 100) return "window";
  }
  return null;
}
