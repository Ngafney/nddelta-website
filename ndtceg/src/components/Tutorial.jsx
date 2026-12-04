/**
 * The one-minute flyover. A leprechaun in a little oil-gold plane flies from
 * part to part of a demo trading floor, spotlighting each one with a speech
 * bubble. Auto-advances (~60 s total); Back / Next / Skip any time. Shown once
 * per browser before the first round; the lobby has a button to replay it.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "../util.js";
import { sfx } from "../sfx.js";
import { LeprechaunPlane } from "../art.jsx";
import Floor from "./Floor.jsx";
import { Hud } from "./Live.jsx";

const STEPS = [
  { at: null, ms: 12000, title: "Top o' the mornin', trader!", text: "I'm Captain Clover. Climb aboard — I'll fly you round the pit in about three minutes. Use NEXT to go faster, BACK to hear something again, or SKIP if you're a pro already." },
  { at: "spot", ms: 12000, title: "SPOT", text: "The price of one barrel of crude, right now. Green means up since the open, pink means down. When the clock hits zero, everything settles on this number." },
  { at: "timer", ms: 10000, title: "The round clock", text: "How long the pit stays open. When it runs out — DING — every contract pays off at the final spot price and the round is scored." },
  { at: "chart", ms: 13000, title: "The spot chart", text: "Where oil has been this round. The dashed purple line is the options' strike, K. Dots along the top mark each headline. If the exchange switches on negative prices, the red zone below $0 opens up." },
  { at: "wire", ms: 15000, title: "The newswire", text: "Wars, cartel fights, hurricanes, pandemics. Headlines hit without warning and move the price — but they never say by how much. Big ones take over your whole screen for a couple of seconds. Read fast, think faster." },
  { at: "ladders", ms: 13000, title: "The order books", text: "Three things trade here. CRUDE pays the final spot price. The CALL pays how far spot ends ABOVE the strike; the PUT pays how far it ends BELOW. Each row of a ladder is a price." },
  { at: "book-fut", ms: 20000, title: "How to trade", text: "Click the GREEN left side of a row to BUY at that price. Click the PINK right side to SELL. If your price crosses the other side of the book you trade instantly — otherwise your order rests there, waiting for someone to hit it. The SPOT / THEO tag shows fair value.", click: true },
  { at: "sizes", ms: 11000, title: "Lot size", text: "How many lots each click sends. 1 lot = 100 barrels, so a $1 move is $100 per lot — 50 lots is $5,000 a dollar. Size up when you're sure." },
  { at: "cancelall", ms: 14000, title: "Cancelling", text: "Orders you've left resting show as a glowing badge on the ladder, with a ✕ at the edge of that row — click the ✕ to pull it. Or hit CANCEL ALL to pull everything at once." },
  { at: "role", ms: 18000, title: "Your role", text: "Every round a wheel deals you a role: Oilfield Operator (hedge your oil), Market Maker (quote both sides, earn rebates) or Hedge Fund Analyst (trade your model's calls). Your role's secret weapon lives in this panel — read your role card when the wheel lands!" },
  { at: "book", ms: 13000, title: "Your book", text: "Your positions, cash, margin, and your SCORE for this round. What counts as score depends on your role — it's spelled out on your role card." },
  { at: "boards", ms: 15000, title: "Leaderboards", text: "You're ranked against players with the SAME role: best gets 100 points, worst gets 0. Points add up over every round of the session, and the most points wins." },
  { at: null, ms: 12000, title: "That's the pit!", text: "Watch the news, trade sharp, and may the luck o' the Irish be with ye. 🍀 You can replay me any time from the lobby.", outro: true },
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
  return { round, market, acct, boards, session: { name: "Tutorial", rounds: 4, roundNo: 0 }, seat: { id: "me", name: "You", total: 0 } };
}

export default function Tutorial({ onClose }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [vw, setVw] = useState({ w: innerWidth, h: innerHeight });
  const now = useMemo(() => Date.now(), []);
  const demo = useMemo(() => demoData(now), [now]);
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

  // auto-advance
  useEffect(() => {
    const t = setTimeout(() => (i < STEPS.length - 1 ? setI(i + 1) : onClose()), step.ms);
    return () => clearTimeout(t);
  }, [i, step.ms, onClose]);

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
      {/* the demo floor, frozen and unclickable */}
      <div className="tut-stage" ref={stage} aria-hidden="true">
        <Hud session={demo.session} round={demo.round} acct={demo.acct} seat={demo.seat} now={now} sound={true} onSound={() => {}} onRules={() => {}} />
        <Floor round={demo.round} acct={demo.acct} market={demo.market} boards={demo.boards} seatId="me" size={5} onSize={() => {}} onOrder={() => {}} onCancelLevel={() => {}} onCancelId={() => {}} onCancelAll={() => {}} now={now} />
      </div>

      {/* the dimmer with a spotlight hole */}
      {rect ? (
        <div className="tut-spot" style={{ left: rect.x - pad, top: rect.y - pad, width: rect.w + pad * 2, height: rect.h + pad * 2 }} />
      ) : (
        <div className="tut-dim" />
      )}

      {/* click demo on the ladder */}
      {step.click && rect && (
        <div className="tut-click" style={{ left: rect.x + rect.w * 0.3, top: rect.y + rect.h * 0.5 }}>
          <span className="ripple" />
          <span className="hand">👆</span>
          <span className="tut-fill">BOUGHT 5 CRUDE ✓</span>
        </div>
      )}

      {/* Captain Clover */}
      <div className={clsx("tut-plane", step.outro && "outro", i === 0 && "intro")} style={{ transform: `translate(${px}px, ${py}px)` }}>
        <LeprechaunPlane size={PLANE_W} facing={facing} />
      </div>
      <div className="tut-bubble" ref={bubble} style={{ left: bubbleLeft, top: bubbleTop, width: BUBBLE_W }} key={i}>
        <b>{step.title}</b>
        <p>{step.text}</p>
        <div className="tut-bar">
          <i style={{ animationDuration: `${step.ms}ms` }} />
        </div>
        <div className="tut-nav">
          <span>
            {i + 1} / {STEPS.length}
          </span>
          <button className="chip" disabled={i === 0} onClick={() => setI(i - 1)}>
            ◀ BACK
          </button>
          <button className="chip on" onClick={() => (i < STEPS.length - 1 ? setI(i + 1) : onClose())}>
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
