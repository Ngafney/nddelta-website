/** Formatting and small helpers shared by the player and host screens. */

export function money(c, { sign = false } = {}) {
  if (c == null) return "–";
  const neg = c < 0;
  const a = Math.abs(c);
  const whole = Math.floor(a / 100);
  const frac = a % 100;
  const s = whole.toLocaleString("en-US") + (frac ? "." + String(frac).padStart(2, "0") : "");
  return (neg ? "-" : sign && c > 0 ? "+" : "") + "$" + s;
}

/** "12.5" → 1250, or null. Mirrors the server's parser so the form can preview. */
export function cents(x) {
  let s = String(x ?? "").trim().replace(/[$\s]/g, "");
  if (s.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return null; // "1,000" yes, "1,5" no
    s = s.replace(/,/g, "");
  }
  const m = s.match(/^(\d{0,13})(?:\.(\d{0,2}))?$/);
  if (!m || !(m[1] || m[2])) return null; // ".5" and "5." are fine; "" and "." are not
  return Number(m[1] || 0) * 100 + Number((m[2] ?? "").padEnd(2, "0") || 0);
}

export function qtyOf(x) {
  const s = String(x ?? "").trim();
  if (!/^\d{1,7}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 ? n : null;
}

export function secsLeft(until, now) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export function clock(s) {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function ago(t, now) {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

export const cx = (...xs) => xs.filter(Boolean).join(" ");

export function assetTag(a) {
  if (!a) return "";
  if (a.kind === "option") return `${a.optType === "call" ? "Call" : "Put"} · strike ${money(a.strikeC)}`;
  return "";
}
