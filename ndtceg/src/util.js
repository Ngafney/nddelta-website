import { useEffect, useRef, useState } from "react";

/** $12.34 / −$5.00 from cents. */
export function px(c, { sign = false, dp = 2 } = {}) {
  if (c == null || !Number.isFinite(c)) return "—";
  const neg = c < 0;
  const s = (Math.abs(c) / 100).toFixed(dp);
  return `${neg ? "−" : sign && c > 0 ? "+" : ""}$${s}`;
}
/** Bare price, no $: 72.50 / −3.00 */
export function bare(c, dp = 2) {
  if (c == null) return "—";
  return `${c < 0 ? "−" : ""}${(Math.abs(c) / 100).toFixed(dp)}`;
}
/** $1,234,567 from cents, rounded; compact above $10M. */
export function money(c, { sign = false, compact = false } = {}) {
  if (c == null || !Number.isFinite(c)) return "—";
  const neg = c < 0;
  const d = Math.abs(c) / 100;
  let s;
  if (compact && d >= 1e6) s = `${(d / 1e6).toFixed(d >= 1e7 ? 1 : 2)}M`;
  else if (compact && d >= 1e4) s = `${(d / 1e3).toFixed(d >= 1e5 ? 0 : 1)}k`;
  else s = Math.round(d).toLocaleString("en-US");
  return `${neg ? "−" : sign && c > 0 ? "+" : ""}$${s}`;
}
export const clsx = (...a) => a.filter(Boolean).join(" ");
export const mmss = (s) => {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** A clock that ticks every `ms`. */
export function useNow(ms = 200) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Tween a number toward its target — the slot-machine feel on every counter. */
export function useTween(target, ms = 500) {
  const [v, setV] = useState(target ?? 0);
  const from = useRef(target ?? 0);
  const start = useRef(0);
  const raf = useRef(0);
  const cur = useRef(target ?? 0);
  useEffect(() => {
    if (target == null || !Number.isFinite(target)) return undefined;
    from.current = cur.current;
    start.current = performance.now();
    cancelAnimationFrame(raf.current);
    const step = (t) => {
      const k = Math.min(1, (t - start.current) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      cur.current = from.current + (target - from.current) * e;
      setV(cur.current);
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [target, ms]);
  return v;
}

/** Remember the previous value of something. */
export function usePrev(v) {
  const r = useRef(v);
  const prev = r.current;
  useEffect(() => {
    r.current = v;
  });
  return prev;
}

/** Tiny markdown: **bold** and line breaks. */
export function md(s) {
  return String(s)
    .split("\n")
    .filter((l) => l.trim())
    .map((line, i) => ({ i, parts: line.split(/(\*\*[^*]+\*\*)/g).map((p, j) => (p.startsWith("**") ? { b: p.slice(2, -2), j } : { t: p, j })) }));
}
