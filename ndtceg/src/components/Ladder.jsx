/**
 * One book as a price ladder. Every tick from the top of the book's range to
 * the bottom is a row:  my bids · bid depth · PRICE · ask depth · my asks.
 * Click the left half to buy at that price, the right half to sell; click
 * your own size to pull it. Crossing the spread trades at once.
 *
 * The crude ladder stops at $0 until negative prices are switched on — then
 * the rows below zero appear, tinted red, and the ladder keeps scrolling.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clsx, bare } from "../util.js";

const ROW_H = 26;

export default function Ladder({ k, meta, book, orders, refPx, refLabel, refHidden = false, K, size, onOrder, onCancel, disabled, flash, height = 520, neg }) {
  const scroller = useRef(null);
  const [follow, setFollow] = useState(true);
  const userAt = useRef(0);
  const tick = meta.tickC;
  const top = Math.floor(meta.max / tick) * tick;
  const bot = Math.ceil(meta.min / tick) * tick;
  const n = Math.max(1, Math.round((top - bot) / tick) + 1);

  const levels = useMemo(() => {
    const m = new Map();
    for (const l of book?.bids ?? []) m.set(l.px, { ...(m.get(l.px) ?? {}), bid: l.qty, myBid: l.mine });
    for (const l of book?.asks ?? []) m.set(l.px, { ...(m.get(l.px) ?? {}), ask: l.qty, myAsk: l.mine });
    return m;
  }, [book]);
  const maxQty = useMemo(() => {
    let mx = 10;
    for (const v of levels.values()) mx = Math.max(mx, v.bid ?? 0, v.ask ?? 0);
    return mx;
  }, [levels]);

  const snap = (p) => (p == null ? null : Math.round(p / tick) * tick);
  const refRow = snap(refPx);
  const lastTrade = book?.last;
  const bb = book?.bestBid;
  const ba = book?.bestAsk;
  const lastTape = book?.tape?.[0];

  const rowOf = (p) => Math.round((top - p) / tick);
  const center = (smooth) => {
    const el = scroller.current;
    if (!el) return;
    const target = refRow ?? (bb != null && ba != null ? snap((bb + ba) / 2) : bb ?? ba ?? Math.round((top + bot) / 2 / tick) * tick);
    const y = rowOf(target) * ROW_H - el.clientHeight / 2 + ROW_H / 2;
    el.scrollTo({ top: Math.max(0, y), behavior: smooth ? "smooth" : "auto" });
  };

  useLayoutEffect(() => {
    center(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
  useEffect(() => {
    if (!follow || Date.now() - userAt.current < 5000) return;
    const el = scroller.current;
    if (!el || refRow == null) return;
    const y = rowOf(refRow) * ROW_H;
    if (y < el.scrollTop + el.clientHeight * 0.25 || y > el.scrollTop + el.clientHeight * 0.75) center(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refRow, follow]);

  const rows = [];
  for (let i = 0; i < n; i++) {
    const p = top - i * tick;
    const l = levels.get(p) ?? {};
    const isNeg = p < 0;
    const isRef = !refHidden && p === refRow;
    const isK = k === "fut" && p === K;
    rows.push(
      <div
        key={p}
        className={clsx("lrow", isNeg && "neg", isRef && "ref", p === bb && "bb", p === ba && "ba", k === "fut" && p === 0 && "zero", isK && "krow", p === lastTrade && "lastpx", lastTape && p === lastTape.px && flash && "printed")}
        style={{ height: ROW_H }}
      >
        <button className={clsx("c x b", l.myBid && "has")} disabled={!l.myBid} onClick={() => onCancel(k, "B", p)} title={l.myBid ? `cancel your ${l.myBid} bid at ${bare(p)}` : undefined} aria-label="cancel bid">
          {l.myBid ? "✕" : ""}
        </button>
        <button className="c depth b" disabled={disabled} onClick={(e) => onOrder(k, "B", p, e)} title={`BUY ${size} at ${bare(p)}`}>
          {l.bid ? <i style={{ width: `${Math.min(100, (l.bid / maxQty) * 100)}%` }} /> : null}
          {l.myBid ? <b className="minebadge">{l.myBid}</b> : null}
          <span>{l.bid ?? ""}</span>
        </button>
        <div className="c price">
          {isRef && <em className="reftag">{refLabel}</em>}
          {isK && <em className="ktag">K</em>}
          {bare(p)}
        </div>
        <button className="c depth a" disabled={disabled} onClick={(e) => onOrder(k, "A", p, e)} title={`SELL ${size} at ${bare(p)}`}>
          {l.ask ? <i style={{ width: `${Math.min(100, (l.ask / maxQty) * 100)}%` }} /> : null}
          <span>{l.ask ?? ""}</span>
          {l.myAsk ? <b className="minebadge">{l.myAsk}</b> : null}
        </button>
        <button className={clsx("c x a", l.myAsk && "has")} disabled={!l.myAsk} onClick={() => onCancel(k, "A", p)} title={l.myAsk ? `cancel your ${l.myAsk} offer at ${bare(p)}` : undefined} aria-label="cancel offer">
          {l.myAsk ? "✕" : ""}
        </button>
      </div>
    );
  }

  return (
    <div className="ladder" style={{ "--book": meta.color }}>
      <div className="lhead-cols">
        <span />
        <span className="hb">◀ BUY</span>
        <span>PRICE</span>
        <span className="ha">SELL ▶</span>
        <span />
      </div>
      <div
        className="lbody"
        ref={scroller}
        style={{ height }}
        onWheel={() => (userAt.current = Date.now())}
        onTouchMove={() => (userAt.current = Date.now())}
      >
        <div className="lrows">{rows}</div>
      </div>
      <div className="lfoot">
        <button className={clsx("chip", follow && "on")} onClick={() => setFollow((f) => !f)} title="keep the ladder centred on spot / theo">
          {follow ? "◉ FOLLOW" : "○ FOLLOW"}
        </button>
        <button className="chip" onClick={() => center(true)}>
          ⌖ CENTER
        </button>
        {neg && k !== "call" && <span className="chip negchip">{k === "fut" ? "▼ BELOW ZERO OPEN" : "▲ PUT RANGE EXTENDED"}</span>}
      </div>
    </div>
  );
}
