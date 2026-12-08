import React, { useEffect, useRef, useState } from "react";

/** The size of an element in real pixels, so drawings keep their text at a readable size. */
export function useSize(ref) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#60a5fa" />
          <stop offset="1" stopColor="#a78bfa" />
        </linearGradient>
      </defs>
      <path d="M20 5 L36 34 H4 Z" fill="none" stroke="url(#lg)" strokeWidth="4.5" strokeLinejoin="round" />
    </svg>
  );
}

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
export function Die({ n, size = 56 }) {
  return (
    <svg className="die" width={size} height={size} viewBox="0 0 60 60" aria-label={`A die showing ${n}`}>
      <rect x="3" y="3" width="54" height="54" rx="13" className="die-body" />
      {PIPS[n].map((i) => (
        <circle key={i} cx={15 + (i % 3) * 15} cy={15 + Math.floor(i / 3) * 15} r="5" className="die-pip" />
      ))}
    </svg>
  );
}

/** The countdown: a ring that empties, with the seconds left in the middle. */
export function Ring({ left, total, hot: forced }) {
  const r = 27;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, left / total));
  const hot = forced || left <= 5000;
  return (
    <div className={`ring${hot ? " hot" : ""}`} role="timer" aria-label={`${Math.ceil(left / 1000)} seconds left`}>
      <svg viewBox="0 0 64 64">
        <circle cx="32" cy="32" r={r} className="ring-track" />
        <circle cx="32" cy="32" r={r} className="ring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} transform="rotate(-90 32 32)" />
      </svg>
      <b>{Math.ceil(left / 1000)}</b>
    </div>
  );
}

/**
 * The payoff of one option at expiry. The strike and the stock price are only in this drawing,
 * never in the question's text.
 */
export function Payoff({ kind, strike, spot, quiet }) {
  const box = useRef(null);
  const { w: W } = useSize(box);
  const H = Math.max(210, Math.min(300, W * 0.52));
  const L = 30;
  const R = 12;
  const T = 44;
  const B = 54;
  const lo = strike - 60;
  const hi = strike + 60;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  const y = (v) => H - B - (v / 70) * (H - T - B);
  const pay = (s) => Math.max(0, kind === "call" ? s - strike : strike - s);
  const d = kind === "call" ? `M${x(lo)},${y(0)} L${x(strike)},${y(0)} L${x(hi)},${y(pay(hi))}` : `M${x(lo)},${y(pay(lo))} L${x(strike)},${y(0)} L${x(hi)},${y(0)}`;
  const pillW = 148;
  const px = Math.max(pillW / 2 + 2, Math.min(W - pillW / 2 - 2, x(spot)));
  return (
    <div className={`payoff${quiet ? " quiet" : ""}`} ref={box} style={{ height: H }}>
      {W > 0 && (
        <svg width={W} height={H} aria-label={`Payoff diagram of a ${kind} option with strike ${strike}; the stock is at ${spot}`}>
          <defs>
            <linearGradient id={`area-${kind}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f2b84b" stopOpacity="0.28" />
              <stop offset="1" stopColor="#f2b84b" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <line key={f} x1={L} x2={W - R} y1={y(70 * f)} y2={y(70 * f)} className="pf-grid" />
          ))}
          <path d={`${d} L${x(hi)},${y(0)} L${x(lo)},${y(0)} Z`} fill={`url(#area-${kind})`} />
          <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="pf-axis" />
          <line x1={L} x2={L} y1={y(0)} y2={T - 8} className="pf-axis" />
          <path d={d} className="pf-line" pathLength="1" />
          <line x1={x(strike)} x2={x(strike)} y1={y(0) - 5} y2={y(0) + 6} className="pf-tick" />
          <text x={x(strike)} y={y(0) + 22} textAnchor="middle" className="pf-label">
            Strike <tspan className="pf-num">${strike}</tspan>
          </text>
          <text x={W - R} y={H - 6} textAnchor="end" className="pf-cap">
            Stock price at expiry
          </text>
          <text transform={`translate(12 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" className="pf-cap">
            Option value
          </text>
          {!quiet && (
            <>
              <line x1={x(spot)} x2={x(spot)} y1={y(0)} y2={32} className="pf-dash" />
              <line x1={L} x2={x(spot)} y1={y(pay(spot))} y2={y(pay(spot))} className="pf-dash" />
              <circle cx={x(spot)} cy={y(pay(spot))} r="7" className="pf-dot" />
              <rect x={px - pillW / 2} y={5} width={pillW} height={27} rx="13.5" className="pf-pill" />
              <text x={px} y={23} textAnchor="middle" className="pf-pilltext">
                Stock is at <tspan className="pf-num">${spot}</tspan>
              </text>
              <circle cx={L} cy={y(pay(spot))} r="12" className="pf-q" />
              <text x={L} y={y(pay(spot)) + 5} textAnchor="middle" className="pf-qtext">
                ?
              </text>
            </>
          )}
        </svg>
      )}
    </div>
  );
}

export const Icon = {
  clock: (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="17" r="11" />
      <path d="M16 10v7l4.5 3M12 3h8" />
    </svg>
  ),
  eye: (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M2.5 16S7.5 7 16 7s13.500 9 13.500 9-5 9-13.500 9S2.500 16 2.500 16Z" />
      <circle cx="16" cy="16" r="4" />
    </svg>
  ),
  one: (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect x="5" y="5" width="22" height="22" rx="6" />
      <path d="M13 12.500 16.500 10v12" />
    </svg>
  ),
  check: (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="27" />
      <path d="M20 33l8.500 8.500L45 24" />
    </svg>
  ),
};
