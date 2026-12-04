/**
 * The three-minute flyover. A leprechaun in a little oil-gold plane flies from
 * part to part of a demo trading floor, spotlighting each one with a speech
 * bubble. No timers: the player reads at their own pace, and on the "your
 * turn" steps actually clicks the demo ladders (buy, sell, size, cancel) to
 * move on. Shown once per browser before the first round; the lobby replays it.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "../util.js";
import { sfx } from "../sfx.js";
import { LeprechaunPlane } from "../art.jsx";
import Floor from "./Floor.jsx";
import { Hud } from "./Live.jsx";

const STEPS = [
  { at: null, title: "Top o' the mornin', trader!", text: "I'm Captain Clover. Climb aboard — I'll fly you round the pit, and you'll place a few practice trades on the way. Take your time: nothing here is on a clock. NEXT moves on, BACK repeats, SKIP if you're a pro." },
  { at: "spot", title: "SPOT", text: "The price of one barrel of crude, right now. Green means up since the open, pink means down. When the round ends, everything settles on this number." },
  { at: "timer", title: "The round clock", text: "How long the pit stays open. When it runs out — DING — every contract pays off at the final spot price and the round is scored." },
  { at: "chart", title: "The spot chart", text: "Where oil has been this round. The dashed purple line is the options' strike, K. Dots along the top mark each headline, so you can see what moved it." },
  { at: "wire", title: "The newswire", text: "Wars, cartel fights, hurricanes. Headlines hit without warning and move the price — but they never say by how much. For 8 seconds after every headline the option THEOs go dark 🙈: you have to reason out which way to trade yourself." },
  { at: "ladders", title: "The order books", text: "Three things trade here. CRUDE pays the final spot price. The CALL pays how far spot ends ABOVE the strike; the PUT pays how far it ends BELOW. Each row of a ladder is a price. The SPOT / THEO tag marks fair value." },
  { at: "sizes", title: "Your turn: lot size", text: "Every click sends this many lots. 1 lot = 100 barrels, so a $1 move is $100 per lot. 👉 Click 10 (or any size) to pick one.", task: "size" },
  { at: "book-fut", title: "Your turn: BUY", text: "Click the GREEN left side of a CRUDE row BELOW the best offer (the pink price at the top of the quote). Your bid rests there and waits for a seller. 👉 Place a bid.", task: "buy" },
  { at: "book-fut", title: "Your turn: SELL", text: "Now click the PINK right side of a row to sell. Above the best bid it rests as an offer; at or below it, it trades right away. 👉 Place a sell.", task: "sell" },
  { at: "book-fut", title: "Your turn: cancel one", text: "Your resting orders glow with a badge showing your size, and a ✕ appears at the very edge of that row. 👉 Click a ✕ to pull one order.", task: "cancel" },
  { at: "cancelall", title: "Your turn: CANCEL ALL", text: "When the news turns against you, pull everything in one click. 👉 Hit CANCEL ALL.", task: "cancelall" },
  { at: "book-fut", title: "Your turn: cross the spread", text: "Need it NOW? Bid at or above the best offer — {ask} — and you don't wait: you lift the offer and own the oil instantly. You pay the spread for the speed. 👉 Click BUY on the {ask} row (or higher).", task: "cross" },
  { at: "role", title: "Your role", text: "Every round a wheel deals you a role: Oilfield Operator (keep your oil hedged as it arrives), Market Maker (quote both sides, earn rebates) or Hedge Fund Analyst (trade your model's calls). Your role's secret weapon lives in this panel — read your role card when the wheel lands!" },
  { at: "book", title: "Your book", text: "Your positions, cash, margin, and your SCORE for this round. What counts as score depends on your role — it's spelled out on your role card." },
  { at: "boards", title: "Leaderboards", text: "You're ranked against players with the SAME role: best gets 100 points, worst gets 0. Points add up over every round of the session, and the most points wins." },
  { at: null, title: "That's the pit!", text: "Watch the news, trade sharp, and may the luck o' the Irish be with ye. 🍀 You can replay me any time from the lobby.", outro: true },
];

/* ── a believable frozen floor ── */
function demoData(now) {
  const T = 420;
  const t = 96;
  const s0 = 7240;
  const path = Array.from({ length: t + 1 }, (_, i) => {
    const tanker = i > 40 ? 180 * Math.min(1, (i - 40) / 6) : 0;
    const draw = i > 78 ? 90 * Math.min(1, (i - 78) / 3) : 0;
    return Math.round(s0 + Math.sin(i / 9) * 60 + Math.cos(i * 1.7) * 18 + tanker + draw);
  });
  const spot = path[t];
  const lv = (ref, tick, n, side, mine = {}) =>
    Array.from({ length: n }, (_, i) => {
      const px = side === "B" ? Math.floor(ref / tick) * tick - i * tick : Math.ceil(ref / tick) * tick + (i + (Math.ceil(ref / tick) * tick === ref ? 1 : 0)) * tick;
      return { px, qty: [6, 11, 8, 15, 5, 9, 12][i % 7], mine: mine[i] ?? 0 };
    });
  const book = (ref, tick, mineB = {}, mineA = {}) => {
    const bids = lv(ref - tick / 2, tick, 7, "B", mineB);
    const asks = lv(ref + tick / 2, tick, 7, "A", mineA);
    return { bids, asks, bestBid: bids[0].px, bestAsk: asks[0].px, last: bids[0].px, volume: 214, tape: [{ s: 3, px: asks[0].px, qty: 5, aggr: "B" }, { s: 2, px: bids[0].px, qty: 3, aggr: "A" }, { s: 1, px: asks[0].px, qty: 8, aggr: "B" }] };
  };
  const round = {
    status: "live",
    phase: "LIVE",
    no: 1,
    id: "demo",
    K: 7000,
    T,
    t,
    s0,
    spotC: spot,
    spotHist: path,
    spotStep: 1,
    neg: false,
    floorC: 0,
    liveAt: now - t * 1000,
    endsAt: now + (T - t) * 1000,
    theo: { call: 520, put: 205, sd: 1080, dCall: 0.62, dPut: -0.38 },
    books: { fut: { min: 0, max: 16000, tickC: 100 }, call: { min: 0, max: 9000, tickC: 50 }, put: { min: 0, max: 7000, tickC: 50 } },
    headlines: [
      { id: "d1", t: 40, head: "Tanker seized in the Kessra Strait", sub: "Insurers pull war-risk cover for the whole region.", sev: 2, cat: "geopolitics", dir: 1 },
      { id: "d2", t: 78, head: "Weekly inventories draw 6M barrels more than expected", sub: "Tanks are emptying faster than anyone modelled.", sev: 1, cat: "supply", dir: 1 },
    ],
  };
  const market = { fut: book(spot, 100, { 1: 5 }, { 2: 10 }), call: book(520, 50), put: book(205, 50) };
  const acct = {
    role: "analyst",
    cashC: 92_600_000,
    pos: { fut: 10, call: 0, put: 0, phys: 0 },
    startC: 100_000_000,
    creditC: 0,
    freeC: 86_000_000,
    worstS: 0,
    deltaBbl: 1000,
    valueC: 100_418_000,
    pnlC: 418_000,
    bonusC: 20_000,
    riskC: 0,
    scoreC: 438_000,
    volume: 10,
    orders: [
      { id: 1, mkt: "fut", side: "B", px: market.fut.bids[1].px, qty: 5 },
      { id: 2, mkt: "fut", side: "A", px: market.fut.asks[2].px, qty: 10 },
    ],
    analyst: {
      takeLots: 10,
      bonusC: 20_000,
      capC: 4_000_000,
      perLotC: 2_000,
      accuracy: 0.65,
      forecasts: [
        { at: 40, horizon: 84, spotC: 7310, targetC: 7480, strong: true, conf: 71 },
        { at: 80, horizon: 84, spotC: spot - 20, targetC: spot + 640, strong: true, conf: 74 },
      ],
      whispers: [{ id: "w", at: 92, cat: "war", up: true, landed: false }],
    },
  };
  const names = [
    ["Ava", "analyst", 61_000_000],
    ["You", "analyst", 438_000],
    ["Nathan", "analyst", -2_100_000],
  ];
  const boards = {
    byRole: {
      analyst: names.map(([n, r, sc], i) => ({ seatId: n === "You" ? "me" : n, name: n, role: r, scoreC: sc, points: [100, 50, 0][i] })),
      mm: [{ seatId: "g", name: "George", role: "mm", scoreC: 3_400_000, points: 100 }],
      producer: [{ seatId: "s", name: "Stephen", role: "producer", scoreC: 900_000, points: 100 }],
    },
    overall: [
      { seatId: "me", name: "You", members: 1, points: 0, livePoints: 50, rounds: 0, role: "analyst", place: 1 },
      { seatId: "g", name: "George", members: 1, points: 0, livePoints: 100, rounds: 0, role: "mm", place: 2 },
    ],
  };
  return { round, market, acct, boards, session: { name: "Tutorial", rounds: 5, roundNo: 0 }, seat: { id: "me", name: "You", total: 0 } };
}

export default function Tutorial({ onClose, startsInMs = null }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [vw, setVw] = useState({ w: innerWidth, h: innerHeight });
  const now = useMemo(() => Date.now(), []);
  const [demo, setDemo] = useState(() => demoData(now));
  const [size, setSize] = useState(5);
  const [done, setDone] = useState({}); // step index → feedback text
  const [fx, setFx] = useState(null);
  const stage = useRef(null);
  const bubble = useRef(null);
  const [bubbleH, setBubbleH] = useState(0);
  const step = STEPS[i];

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const task = step.task;
  const finish = (msg) => {
    if (done[i]) return;
    setDone((d) => ({ ...d, [i]: msg }));
    sfx.fill?.("B");
  };
  const flashFx = (text, kind) => setFx({ text, kind, key: Date.now() });

  /* ── the demo floor reacts to real clicks ── */
  const onOrder = (k, side, px) => {
    const name = k === "fut" ? "CRUDE" : k.toUpperCase();
    if (task === "cross") {
      if (side !== "B") return flashFx("that's the SELL side — use the green BUY side on the left", "warn");
      const ask = demo.market[k].bestAsk;
      if (px < ask) return flashFx(`${(px / 100).toFixed(2)} is below the best offer — it would just rest. Click ${(ask / 100).toFixed(2)} or higher.`, "warn");
    } else if (task !== (side === "B" ? "buy" : "sell")) return;
    setDemo((d) => {
      const m = d.market[k];
      const crosses = side === "B" ? m.bestAsk != null && px >= m.bestAsk : m.bestBid != null && px <= m.bestBid;
      const acct = { ...d.acct, pos: { ...d.acct.pos }, orders: [...d.acct.orders] };
      let book = { ...m, bids: m.bids.map((l) => ({ ...l })), asks: m.asks.map((l) => ({ ...l })) };
      if (crosses) {
        const lv = side === "B" ? book.asks : book.bids;
        lv[0].qty = Math.max(1, lv[0].qty - size);
        acct.pos[k] += side === "B" ? size : -size;
        const at = side === "B" ? m.bestAsk : m.bestBid;
        book.last = at;
        flashFx(`${side === "B" ? "BOUGHT" : "SOLD"} ${size} ${name} @ ${(at / 100).toFixed(2)}`, side === "B" ? "buy" : "sell");
        finish(task === "cross" ? `✓ Filled! You crossed the spread and bought ${size} ${name} at ${(at / 100).toFixed(2)}, the best offer — no waiting.` : side === "B" ? "✓ Traded instantly — your bid was at or above the best offer, so it took it. (That's crossing the spread — more on it soon.)" : "✓ Traded instantly — you hit the bid.");
      } else {
        const lv = side === "B" ? book.bids : book.asks;
        const row = lv.find((l) => l.px === px);
        if (row) {
          row.qty += size;
          row.mine = (row.mine ?? 0) + size;
        } else lv.push({ px, qty: size, mine: size });
        lv.sort((a, b) => (side === "B" ? b.px - a.px : a.px - b.px));
        book = { ...book, bestBid: book.bids[0]?.px, bestAsk: book.asks[0]?.px };
        acct.orders.push({ id: Date.now(), mkt: k, side, px, qty: size });
        flashFx(`${side === "B" ? "BID" : "OFFER"} ${size} ${name} @ ${(px / 100).toFixed(2)} — resting`, "rest");
        finish(side === "B" ? "✓ Your bid is resting — see the glowing badge? It waits there until a seller hits it." : "✓ Your offer is resting — it waits until a buyer lifts it.");
      }
      return { ...d, acct, market: { ...d.market, [k]: book } };
    });
  };
  const onCancelLevel = (k, side, px) => {
    if (task !== "cancel") return;
    setDemo((d) => {
      const m = d.market[k];
      const key = side === "B" ? "bids" : "asks";
      const lv = m[key].map((l) => (l.px === px ? { ...l, qty: Math.max(0, l.qty - (l.mine ?? 0)), mine: 0 } : l)).filter((l) => l.qty > 0);
      const acct = { ...d.acct, orders: d.acct.orders.filter((o) => !(o.mkt === k && o.side === side && o.px === px)) };
      return { ...d, acct, market: { ...d.market, [k]: { ...m, [key]: lv } } };
    });
    flashFx("order pulled", "rest");
    finish("✓ Pulled. That order is gone from the book.");
  };
  const onCancelAll = () => {
    if (task !== "cancelall") return;
    setDemo((d) => {
      const market = {};
      for (const [k, m] of Object.entries(d.market)) {
        const strip = (lv) => lv.map((l) => ({ ...l, qty: l.qty - (l.mine ?? 0), mine: 0 })).filter((l) => l.qty > 0);
        market[k] = { ...m, bids: strip(m.bids), asks: strip(m.asks) };
      }
      return { ...d, market, acct: { ...d.acct, orders: [] } };
    });
    flashFx("pulled every order", "rest");
    finish("✓ Everything pulled. Clean slate.");
  };
  const onSize = (n) => {
    setSize(n);
    if (task === "size") finish(`✓ Every click now sends ${n} lot${n > 1 ? "s" : ""} (${(n * 100).toLocaleString()} barrels).`);
  };
  // on arriving at a cancel step, make sure there is something to cancel
  useEffect(() => {
    if ((task === "cancel" || task === "cancelall") && !done[i] && !demo.acct.orders.length) {
      setDemo((d) => {
        const m = d.market.fut;
        const bids = m.bids.map((l, k) => (k === 1 ? { ...l, qty: l.qty + 5, mine: 5 } : l));
        return { ...d, market: { ...d.market, fut: { ...m, bids } }, acct: { ...d.acct, orders: [{ id: 9, mkt: "fut", side: "B", px: bids[1].px, qty: 5 }] } };
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);
  const fxShow = fx && Date.now() - fx.key < 2500;
  useEffect(() => {
    if (!fx) return;
    const t = setTimeout(() => setFx(null), 2500);
    return () => clearTimeout(t);
  }, [fx]);

  useEffect(() => sfx.spinTick(i % 6), [i]);

  // find the target, keep it in view, track its rect every frame
  useEffect(() => {
    let raf;
    const el = step.at ? stage.current?.querySelector(`[data-tour="${step.at}"]`) : null;
    const st = stage.current;
    if (el && st) {
      const r = el.getBoundingClientRect();
      const target = st.scrollTop + r.top + r.height / 2 - st.clientHeight / 2;
      st.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
    }
    const loop = () => {
      setVw({ w: innerWidth, h: innerHeight });
      if (bubble.current) setBubbleH(bubble.current.offsetHeight);
      if (el) {
        const r = el.getBoundingClientRect();
        setRect(r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null);
      } else setRect(null);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [i, step.at]);

  // Place the bubble where it doesn't cover the target (right, left, below,
  // above — first that fits), then park the plane just above the bubble.
  const PLANE_W = Math.min(220, vw.w * 0.4, vw.h * 0.3);
  const PLANE_H = (PLANE_W * 170) / 260;
  const BUBBLE_W = Math.min(380, vw.w - 32);
  const BUBBLE_H = bubbleH || 230;
  const M = 16;
  let bubbleLeft;
  let bubbleTop;
  let px;
  let py;
  let facing = 1;
  const clampY = (y) => Math.max(PLANE_H + M, Math.min(vw.h - BUBBLE_H - M, y));
  if (rect) {
    const cy = rect.y + rect.h / 2;
    if (rect.x + rect.w + M + BUBBLE_W <= vw.w - M) {
      bubbleLeft = rect.x + rect.w + M;
      bubbleTop = clampY(cy - BUBBLE_H / 2 + 40);
      facing = -1;
    } else if (rect.x - M - BUBBLE_W >= M) {
      bubbleLeft = rect.x - M - BUBBLE_W;
      bubbleTop = clampY(cy - BUBBLE_H / 2 + 40);
    } else if (rect.y + rect.h + M + BUBBLE_H <= vw.h - M) {
      bubbleLeft = Math.max(M, Math.min(vw.w - BUBBLE_W - M, rect.x + rect.w / 2 - BUBBLE_W / 2));
      bubbleTop = rect.y + rect.h + M;
    } else {
      bubbleLeft = Math.max(M, Math.min(vw.w - BUBBLE_W - M, rect.x + rect.w / 2 - BUBBLE_W / 2));
      bubbleTop = Math.max(M + PLANE_H, rect.y - M - BUBBLE_H);
    }
    px = bubbleLeft + BUBBLE_W / 2 - PLANE_W / 2;
    py = bubbleTop - PLANE_H + 6;
    if (py < 4) {
      // no room above: fly beside the bubble instead
      py = bubbleTop;
      px = facing < 0 ? Math.min(vw.w - PLANE_W - 4, bubbleLeft + BUBBLE_W + 6) : Math.max(4, bubbleLeft - PLANE_W - 6);
    }
  } else {
    px = vw.w / 2 - PLANE_W / 2;
    py = vw.h * 0.22;
    bubbleLeft = vw.w / 2 - BUBBLE_W / 2;
    bubbleTop = py + PLANE_H + 4;
  }
  if (i === 0) facing = 1;
  // never off-screen: plane fully visible (with room for its bob), bubble too
  px = Math.max(6, Math.min(vw.w - PLANE_W - 6, px));
  py = Math.max(14, Math.min(vw.h - PLANE_H - 6, py));
  bubbleLeft = Math.max(8, Math.min(vw.w - BUBBLE_W - 8, bubbleLeft));
  bubbleTop = Math.max(8, Math.min(vw.h - BUBBLE_H - 8, bubbleTop));
  const pad = 8;

  return (
    <div className="tutorial">
      {startsInMs != null && (
        <div className="tut-start">
          ROUND 1 STARTS IN <b>{Math.floor(Math.max(0, startsInMs) / 60000)}:{String(Math.floor((Math.max(0, startsInMs) % 60000) / 1000)).padStart(2, "0")}</b>
        </div>
      )}
      {/* the demo floor, frozen and unclickable */}
      <div className={clsx("tut-stage", task && "live")} ref={stage} aria-hidden={task ? undefined : "true"}>
        <Hud session={demo.session} round={demo.round} acct={demo.acct} seat={demo.seat} now={now} demo onRules={() => {}} />
        <Floor round={demo.round} acct={demo.acct} market={demo.market} boards={demo.boards} seatId="me" size={size} onSize={onSize} onOrder={onOrder} onCancelLevel={onCancelLevel} onCancelId={() => {}} onCancelAll={onCancelAll} now={now} />
      </div>
      {fxShow && (
        <div className="toasts tut-toasts">
          <div key={fx.key} className={clsx("toast", fx.kind)}>
            {fx.text}
          </div>
        </div>
      )}

      {/* the dimmer with a spotlight hole */}
      {rect ? (
        <div className={clsx("tut-spot", task && "light")} style={{ left: rect.x - pad, top: rect.y - pad, width: rect.w + pad * 2, height: rect.h + pad * 2 }} />
      ) : (
        <div className="tut-dim" />
      )}


      {/* Captain Clover */}
      <div className={clsx("tut-plane", step.outro && "outro", i === 0 && "intro")} style={{ transform: `translate(${px}px, ${py}px)` }}>
        <LeprechaunPlane size={PLANE_W} facing={facing} />
      </div>
      <div className="tut-bubble" ref={bubble} style={{ left: bubbleLeft, top: bubbleTop, width: BUBBLE_W }} key={i}>
        <b>{step.title}</b>
        <p>{step.text.replaceAll("{ask}", ((demo.market.fut.bestAsk ?? 0) / 100).toFixed(2))}</p>
        {task && <div className={clsx("tut-task", done[i] && "done")}>{done[i] ?? "👆 your turn — try it on the board"}</div>}
        <div className="tut-nav">
          <span>
            {i + 1} / {STEPS.length}
          </span>
          <button className="chip" disabled={i === 0} onClick={() => setI(i - 1)}>
            ◀ BACK
          </button>
          <button className={clsx("chip", (!task || done[i]) && "on", task && done[i] && "glow")} onClick={() => (i < STEPS.length - 1 ? setI(i + 1) : onClose())}>
            {i < STEPS.length - 1 ? "NEXT ▶" : "LET'S TRADE ▶"}
          </button>
          <button className="chip" onClick={onClose}>
            SKIP
          </button>
        </div>
      </div>
    </div>
  );
}
