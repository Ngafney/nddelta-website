/**
 * The live floor's panels: the HUD, the headline wire, the shock takeover,
 * the role widgets, the portfolio, and the leaderboards.
 */
import React, { useEffect, useRef, useState } from "react";
import { px, bare, money, clsx, mmss, useTween } from "../util.js";
import { Roll } from "../fx.jsx";
import { RoleArt, Logo, Barrel } from "../art.jsx";
import { ROLES, BOOKS, ROLE_ORDER } from "../../shared/rules.js";

export const CAT_ICON = { war: "⚔️", pandemic: "🦠", storage: "🛢️", cartel: "🤝", weather: "🌀", negative: "☠️", demand: "📉", supply: "🏭", policy: "🏛️", data: "📊", geopolitics: "🌐", news: "📰" };

/* ── HUD ──────────────────────────────────────────────────────────────── */

export function Hud({ session, round, acct, seat, now, sound, onSound, onRules }) {
  const left = round?.endsAt ? (round.endsAt - now) / 1000 : 0;
  const spot = round?.spotC;
  const tw = useTween(spot ?? 0, 450);
  const chg = spot != null && round?.s0 ? spot - round.s0 : 0;
  const role = acct ? ROLES[acct.role] : null;
  const total = round?.T ?? 1;
  const frac = round?.status === "live" ? Math.max(0, Math.min(1, left / total)) : 1;
  const hot = round?.status === "live" && left <= 30;
  return (
    <header className={clsx("hud", round?.neg && "negmode")}>
      <div className="brand">
        <Logo size={38} />
        <div>
          <b>NDTC · CRUDE</b>
          <small>{session?.name ?? "electronic game"}</small>
        </div>
      </div>
      <div className="hud-round">
        <i>ROUND</i>
        <b>
          {round?.no ?? session?.roundNo ?? 0}
          <small>/{session?.rounds ?? "—"}</small>
        </b>
      </div>
      {round?.id && round.status !== "lobby" && (
      <div className={clsx("hud-timer", hot && "hot")} style={{ "--frac": frac }} data-tour="timer">
        <svg viewBox="0 0 44 44">
          <circle cx="22" cy="22" r="19" className="trk" />
          <circle cx="22" cy="22" r="19" className="val" style={{ strokeDashoffset: `${119.4 * (1 - frac)}` }} />
        </svg>
        <span>{round?.status === "live" ? mmss(left) : round?.status === "spin" ? "DEAL" : "END"}</span>
      </div>
      )}
      {spot != null && round?.id && (
      <div className={clsx("hud-spot", chg > 0 && "up", chg < 0 && "down", spot < 0 && "below")} data-tour="spot">
        <i>
          SPOT <Barrel size={12} /> WTI-style
        </i>
        <b>{spot == null ? "—" : `${tw < 0 ? "−" : ""}$${Math.abs(tw / 100).toFixed(2)}`}</b>
        <em>
          {chg > 0 ? "▲" : chg < 0 ? "▼" : "•"} {px(chg, { sign: true })} <small>since open</small>
        </em>
      </div>
      )}
      {round?.neg && <div className="hud-neg">☠ NEGATIVE PRICES LIVE</div>}
      <div className="hud-gap" />
      {role && (
        <div className="hud-role" style={{ "--rc": role.color, "--ra": role.accent }}>
          <i>{seat?.name}</i>
          <b>{role.name}</b>
        </div>
      )}
      {acct && (
        <div className={clsx("hud-score", acct.scoreC >= 0 ? "up" : "down")} data-tour="score">
          <i>ROUND SCORE</i>
          <Roll value={acct.scoreC} fmt={(v) => money(v, { sign: true })} />
        </div>
      )}
      {seat && (
        <div className="hud-pts">
          <i>SESSION PTS</i>
          <b>{seat.total}</b>
        </div>
      )}
      <button className="iconbtn" onClick={onSound} title="sound">
        {sound ? "🔊" : "🔇"}
      </button>
      <button className="iconbtn" onClick={onRules} title="rules">
        ?
      </button>
    </header>
  );
}

/* ── headlines ────────────────────────────────────────────────────────── */

export function Headlines({ round, compact = false }) {
  const list = [...(round?.headlines ?? [])].reverse();
  return (
    <div className={clsx("wire", compact && "compact")}>
      <div className="panel-title">
        <span>📡 NEWSWIRE</span>
        <em>{list.length} headlines</em>
      </div>
      {!list.length && <div className="empty">Quiet tape… for now.</div>}
      {list.map((h, i) => (
        <div key={h.id} className={clsx("headline", `sev${h.sev}`, h.dir > 0 ? "up" : h.dir < 0 ? "down" : "", h.unlockNeg && "negh", i === 0 && "fresh")}>
          <span className="hicon">{CAT_ICON[h.cat] ?? "📰"}</span>
          <div>
            <b>{h.head}</b>
            {!compact && h.sub && <small>{h.sub}</small>}
          </div>
          <em className="ht">{mmss(h.t)}</em>
        </div>
      ))}
    </div>
  );
}

/** The takeover when a headline lands. */
/**
 * `lockSec` > 0 (market makers): the takeover lingers that much longer and
 * can't be clicked away — the desk is reading the headline while everyone
 * else is already trading on it.
 */
export function ShockOverlay({ shock, onDone, lockSec = 0 }) {
  const base = shock ? (shock.unlockNeg ? 3600 : shock.sev >= 3 ? 3000 : 2200) : 0;
  const total = base + lockSec * 1000;
  const [left, setLeft] = useState(total);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!shock) return undefined;
    const t0 = Date.now();
    setLeft(total);
    const iv = setInterval(() => setLeft(Math.max(0, total - (Date.now() - t0))), 100);
    const t = setTimeout(() => done.current(), total);
    return () => {
      clearTimeout(t);
      clearInterval(iv);
    };
  }, [shock, total]);
  if (!shock) return null;
  const kind = shock.unlockNeg ? "neg" : shock.dir > 0 ? "up" : "down";
  const locked = lockSec > 0;
  return (
    <div className={clsx("shock", kind, `sev${shock.sev}`, locked && "locked")} style={{ "--dur": `${total}ms` }} onClick={locked ? undefined : onDone}>
      <div className="shock-flash" />
      <div className="shock-card">
        <div className="shock-kicker">
          {shock.unlockNeg ? "☠ EXCHANGE NOTICE ☠" : shock.sev >= 3 ? "⚡ BREAKING ⚡" : "BREAKING"} <span>{CAT_ICON[shock.cat]}</span>
        </div>
        <h1 data-text={shock.head}>{shock.head}</h1>
        {shock.sub && <p>{shock.sub}</p>}
        <div className="shock-arrow">{shock.unlockNeg ? "BELOW $0 IS NOW TRADEABLE" : kind === "up" ? "▲ ▲ ▲" : "▼ ▼ ▼"}</div>
        {locked ? (
          <div className="shock-lock">
            📵 YOUR DESK IS READING THE HEADLINE — quotes locked <b>{(left / 1000).toFixed(1)}s</b>
            <small>everyone else saw it first. hope you weren't too tight.</small>
          </div>
        ) : (
          <div className="shock-tap">tap to trade</div>
        )}
      </div>
    </div>
  );
}

/* ── role widgets ─────────────────────────────────────────────────────── */

export function RolePanel({ acct, round, market, onQuick, size }) {
  if (!acct) return null;
  const role = ROLES[acct.role];
  return (
    <div className="panel rolepanel" style={{ "--rc": role.color, "--ra": role.accent }}>
      <div className="rp-head">
        <RoleArt role={acct.role} size={92} />
        <div>
          <b>{role.name}</b>
          <small>{role.tagline}</small>
        </div>
      </div>
      {acct.role === "producer" && <ProducerWidget acct={acct} round={round} market={market} onQuick={onQuick} size={size} />}
      {acct.role === "mm" && <MMWidget acct={acct} />}
      {acct.role === "analyst" && <AnalystWidget acct={acct} round={round} />}
    </div>
  );
}

function ProducerWidget({ acct, market, onQuick, size }) {
  const p = acct.producer;
  if (!p) return null;
  const st = p.storagePct ?? 0;
  const trend = p.storageHist?.length > 1 ? st - p.storageHist[0] : 0;
  const pct = Math.max(0, Math.min(150, p.hedgedPct ?? 0));
  const twH = useTween(pct, 500);
  const inBand = Math.abs(100 - pct) <= p.bandPct;
  const edge = p.avgPriceC != null ? p.avgPriceC - p.benchmarkC : null;
  const lastTruck = p.arrivals?.[0];
  return (
    <div className="pw">
      <div className="field">
        <div className="field-tank">
          <i>PRODUCED</i>
          <b>{(p.producedBbl ?? 0).toLocaleString()}</b>
          <small>bbl · {p.trucks} trucks</small>
        </div>
        <div className="field-tank exp">
          <i>STILL COMING</i>
          <b>~{(p.expRemBbl ?? 0).toLocaleString()}</b>
          <small>bbl expected</small>
        </div>
        <div className="trucks">
          {(p.arrivals ?? []).slice(0, 4).map((a, i) => (
            <span key={`${a.t}-${a.bbl}`} className={clsx("truck", i === 0 && lastTruck && "fresh")}>
              🚛 +{a.bbl}
            </span>
          ))}
        </div>
      </div>
      <div className="tank-wrap">
        <div className={clsx("tank", st > 90 && "danger", st > 75 && st <= 90 && "warn")}>
          <div className="tank-fill" style={{ height: `${st}%` }}>
            <div className="wave" />
          </div>
          <span>{st.toFixed(0)}%</span>
        </div>
        <div className="tank-label">
          <b>CUSHION HUB STORAGE</b>
          <small className={trend > 0.5 ? "down" : trend < -0.5 ? "up" : ""}>{trend > 0.5 ? "▲ filling — prices about to fall: sell" : trend < -0.5 ? "▼ draining — prices about to rise: wait" : "steady"}</small>
          <small>Your field desk sees tanks ~20s before the screen.</small>
        </div>
      </div>
      <div className="meter">
        <div className="meter-top">
          <span>HEDGED vs EXPECTED PRODUCTION</span>
          <b className={inBand ? "up" : ""}>{twH.toFixed(0)}%</b>
        </div>
        <div className="meter-bar band">
          <i style={{ width: `${(Math.min(150, twH) / 150) * 100}%` }} className={inBand ? "good" : pct > 100 ? "bad" : "mid"} />
          <em style={{ left: `${((100 - p.bandPct) / 150) * 100}%`, width: `${((2 * p.bandPct) / 150) * 100}%` }} />
        </div>
        <div className="kv">
          <span>Sold forward</span>
          <b>{(p.soldBbl ?? 0).toLocaleString()} bbl</b>
        </div>
        <div className="kv">
          <span>Your avg price · benchmark</span>
          <b>
            {p.avgPriceC != null ? bare(p.avgPriceC) : "—"} · {bare(p.benchmarkC)}
          </b>
        </div>
        <div className="kv">
          <span>Edge per barrel</span>
          <b className={edge > 0 ? "up" : edge < 0 ? "down" : ""}>{edge == null ? "—" : px(edge, { sign: true })}</b>
        </div>
        <div className="kv">
          <span>Execution score</span>
          <b className={p.execC >= 0 ? "up" : "down"}>{money(p.execC, { sign: true })}</b>
        </div>
        <div className="kv">
          <span>Bell penalty (if it rang now)</span>
          <b className={acct.riskC ? "down" : "up"}>{acct.riskC ? `−${money(acct.riskC)}` : "in band ✓"}</b>
        </div>
      </div>
      <div className="quick">
        <button className="btn sell" disabled={market?.fut?.bestBid == null} onClick={() => onQuick("fut", "A", market.fut.bestBid)}>
          SELL {size} CRUDE @ {bare(market?.fut?.bestBid)}
        </button>
        <button className="btn buy" disabled={market?.put?.bestAsk == null} onClick={() => onQuick("put", "B", market.put.bestAsk)}>
          BUY {size} PUT @ {bare(market?.put?.bestAsk)}
        </button>
      </div>
      <small className="hint">
        Score = (avg hedge price − round's average spot) × barrels sold, minus {money(p.penaltyC)}/bbl outside {100 - p.bandPct}–{100 + p.bandPct}% at the bell.
      </small>
    </div>
  );
}

function MMWidget({ acct }) {
  const m = acct.mm;
  if (!m) return null;
  const rate = m.rateC;
  const pct = (x) => `${Math.round(x * 100)}%`;
  return (
    <div className="mmw">
      {m.lock && <div className="desklock">📵 DESK LOCKED · {m.lock.left.toFixed(1)}s — reading the headline</div>}
      <div className={clsx("combo", rate >= m.bothC * 0.75 && "mega", rate > 0 && "on")}>
        <i>REBATE RATE</i>
        <b>{money(rate)}/s</b>
        {rate >= m.bothC * 2 && <em>🔥 FULL HOUSE</em>}
      </div>
      <div className="lights">
        {["fut", "call", "put"].map((k) => {
          const s = m.books[k];
          return (
            <div key={k} className={clsx("light", s.both && "both")}>
              <b style={{ color: BOOKS[k].color }}>{BOOKS[k].name}</b>
              <span className={clsx("dot", s.bid && "on b")}>{s.bid ? `BID ${pct(s.shareBid)}` : "BID"}</span>
              <span className={clsx("dot", s.ask && "on a")}>{s.ask ? `ASK ${pct(s.shareAsk)}` : "ASK"}</span>
              <em>{s.rateC ? `${s.both ? "✦ " : ""}${money(s.rateC)}/s` : "—"}</em>
            </div>
          );
        })}
      </div>
      <div className="kv">
        <span>Rebates earned</span>
        <Roll className="up big" value={m.rebateC} fmt={(v) => money(v)} />
      </div>
      <small className="hint">
        Per book: {money(m.oneC)}/s on one side, {money(m.bothC)}/s for both sides inside {px(m.maxWidthC.fut)} (crude) / {px(m.maxWidthC.call)} (options) — times your share of the lots at that price (min {m.minLots} lots). When news hits, your desk locks for a few seconds.
      </small>
    </div>
  );
}

function AnalystWidget({ acct, round }) {
  const a = acct.analyst;
  if (!a) return null;
  const last = a.forecasts?.[a.forecasts.length - 1];
  const spot = round?.spotC;
  const pending = (a.whispers ?? []).filter((w) => !w.landed);
  return (
    <div className="aw">
      {last ? (
        <div className={clsx("model", last.strong && (last.targetC > spot ? "up" : "down"))}>
          <i>IN-HOUSE MODEL · NEXT {last.horizon ?? 84}s</i>
          <b>{px(last.targetC)}</b>
          {last.strong ? (
            <em>
              {last.targetC > last.spotC ? "▲" : "▼"} {px(Math.abs(last.targetC - last.spotC))} from {px(last.spotC)} · conf {last.conf}%
            </em>
          ) : (
            <em>no strong signal — the model sees noise</em>
          )}
          <small>When news is coming it's right about direction ~{Math.round(a.accuracy * 100)}% of the time. Not 100%.</small>
        </div>
      ) : (
        <div className="model">
          <i>IN-HOUSE MODEL</i>
          <b>warming up…</b>
        </div>
      )}
      {pending.map((w) => (
        <div key={w.id} className={clsx("whisper", w.up ? "up" : "down")}>
          🕵️ WHISPER: {CAT_ICON[w.cat]} {w.cat} headline incoming — desk says <b>{w.up ? "▲ UP" : "▼ DOWN"}</b>
        </div>
      ))}
      <div className="fc-hist">
        {(a.forecasts ?? []).slice(0, -1).reverse().map((f) => (
          <span key={f.at} className={f.strong ? (f.targetC > f.spotC ? "up" : "down") : ""}>
            {mmss(f.at)} {f.strong ? (f.targetC > f.spotC ? "▲" : "▼") : "·"} {bare(f.targetC, 0)}
          </span>
        ))}
      </div>
      <div className="kv">
        <span>Conviction bonus</span>
        <Roll className="up big" value={a.bonusC} fmt={(v) => money(v)} />
      </div>
      <div className="meter-bar thin">
        <i className="good" style={{ width: `${Math.min(100, (a.bonusC / a.capC) * 100)}%` }} />
      </div>
      <small className="hint">
        {money(a.perLotC)} per lot you TAKE (lift an offer / hit a bid). {a.takeLots} lots so far, cap {money(a.capC)}.
      </small>
    </div>
  );
}

/* ── portfolio ────────────────────────────────────────────────────────── */

export function Portfolio({ acct, round, onCancel, onCancelAll }) {
  if (!acct) return null;
  const rows = [
    ["fut", "CRUDE", acct.pos.fut],
    ["call", `CALL ${bare(round?.K, 0)}`, acct.pos.call],
    ["put", `PUT ${bare(round?.K, 0)}`, acct.pos.put],
  ];
  return (
    <div className="panel portfolio">
      <div className="panel-title">
        <span>💼 BOOK</span>
        <em>{acct.volume} lots traded</em>
      </div>
      <div className="score-break">
        {acct.role === "producer" ? (
          <div title="(your average hedge price − the round's average spot) × barrels sold forward">
            <i>VS AVERAGE</i>
            <b className={(acct.producer?.execC ?? 0) >= 0 ? "up" : "down"}>{money(acct.producer?.execC ?? 0, { sign: true })}</b>
          </div>
        ) : (
          <div>
            <i>P&amp;L</i>
            <b className={acct.pnlC >= 0 ? "up" : "down"}>{money(acct.pnlC, { sign: true })}</b>
          </div>
        )}
        {acct.role !== "producer" ? (
          <div>
            <i>{acct.role === "mm" ? "REBATES" : "BONUS"}</i>
            <b className="up">+{money(acct.bonusC)}</b>
          </div>
        ) : (
          <div title="penalty per barrel outside the hedge band if the bell rang now">
            <i>BELL PENALTY</i>
            <b className={acct.riskC ? "down" : "up"}>{acct.riskC ? `−${money(acct.riskC)}` : "✓"}</b>
          </div>
        )}
        <div className="total">
          <i>SCORE</i>
          <b className={acct.scoreC >= 0 ? "up" : "down"}>{money(acct.scoreC, { sign: true })}</b>
        </div>
      </div>
      <div className="positions">
        {rows.map(([k, name, q]) => (
          <div key={k} className={clsx("posrow", q > 0 && "long", q < 0 && "short")}>
            <span style={{ color: BOOKS[k].color }}>{name}</span>
            <b>{q > 0 ? `+${q}` : q}</b>
          </div>
        ))}
        {acct.pos.phys ? (
          <div className="posrow long phys">
            <span>
              <Barrel size={12} /> PHYSICAL{acct.role === "producer" ? " (in tank)" : ""}
            </span>
            <b>{(acct.pos.phys * 100).toLocaleString()} bbl</b>
          </div>
        ) : null}
      </div>
      <div className="kvs">
        <div className="kv">
          <span>Cash</span>
          <b>{money(acct.cashC)}</b>
        </div>
        <div className="kv">
          <span>Value</span>
          <b>{money(acct.valueC)}</b>
        </div>
        <div className="kv" title={acct.role === "producer" ? "net barrels of exposure, counting production still expected by the bell" : undefined}>
          <span>{acct.role === "producer" ? "Net exposure (incl. expected)" : "Net delta"}</span>
          <b>{(acct.role === "producer" ? acct.producer?.netBbl : acct.deltaBbl)?.toLocaleString() ?? 0} bbl</b>
        </div>
        {acct.freeC != null && (
          <div className="kv" title={`worst case at settlement ${bare(acct.worstS)}`}>
            <span>Margin free{acct.creditC ? " (incl. credit)" : ""}</span>
            <b className={acct.freeC < 0 ? "down" : ""}>{money(acct.freeC)}</b>
          </div>
        )}
      </div>
      <div className="orders">
        <div className="panel-title sub">
          <span>RESTING ({acct.orders.length})</span>
          {acct.orders.length > 0 && (
            <button className="chip red" onClick={onCancelAll}>
              CANCEL ALL
            </button>
          )}
        </div>
        {acct.orders.slice(0, 14).map((o) => (
          <div key={o.id} className={clsx("ord", o.side === "B" ? "b" : "a")}>
            <span style={{ color: BOOKS[o.mkt].color }}>{BOOKS[o.mkt].name}</span>
            <span>{o.side === "B" ? "BID" : "ASK"}</span>
            <b>
              {o.qty} @ {bare(o.px)}
            </b>
            <button onClick={() => onCancel(o.id)} title="cancel">
              ✕
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── leaderboards ─────────────────────────────────────────────────────── */

/**
 * `fixed`: show only `initialTab`, with a title instead of tabs (results
 * screen and projector: four boards side by side, one per role + session).
 */
export function Boards({ boards, mySeat, myRole, initialTab = null, big = false, limit = 12, fixed = false }) {
  const [tab, setTab] = useState(initialTab ?? (myRole ? myRole : "overall"));
  useEffect(() => {
    if (myRole && !initialTab) setTab(myRole);
  }, [myRole, initialTab]);
  if (!boards) return null;
  const tabs = [...ROLE_ORDER, "overall"];
  const rows = tab === "overall" ? boards.overall : boards.byRole[tab] ?? [];
  return (
    <div className={clsx("panel boards", big && "big", fixed && "fixed")} style={fixed && tab !== "overall" ? { "--rc": ROLES[tab].color } : undefined}>
      {fixed ? (
        <div className="board-title">{tab === "overall" ? "🏆 SESSION" : ROLES[tab].name}</div>
      ) : (
      <div className="tabs">
        {tabs.map((t) => (
          <button key={t} className={clsx(tab === t && "on", t === myRole && "mine")} onClick={() => setTab(t)} style={t !== "overall" ? { "--rc": ROLES[t].color } : undefined}>
            {t === "overall" ? "🏆 SESSION" : ROLES[t].name.split(" ").slice(-1)[0]}
          </button>
        ))}
      </div>
      )}
      <div className="brows">
        {!rows.length && <div className="empty">No one here yet.</div>}
        {tab === "overall"
          ? rows.slice(0, limit).map((r) => (
              <div key={r.seatId} className={clsx("brow", r.seatId === mySeat && "me", r.place <= 3 && `p${r.place}`)}>
                <span className="place">{r.place <= 3 && r.points + (r.livePoints ?? 0) > 0 ? ["🥇", "🥈", "🥉"][r.place - 1] : r.place}</span>
                <span className="nm">
                  {r.name}
                  {r.role && <i className="rdot" style={{ background: ROLES[r.role]?.color }} />}
                </span>
                <span className="sub">{r.rounds}R</span>
                {r.livePoints != null && <span className="live">+{r.livePoints}</span>}
                <b>{r.points}</b>
              </div>
            ))
          : rows.slice(0, limit).map((r, i) => (
              <div key={r.seatId} className={clsx("brow", r.seatId === mySeat && "me", i < 3 && `p${i + 1}`)}>
                <span className="place">{i < 3 ? ["🥇", "🥈", "🥉"][i] : i + 1}</span>
                <span className="nm">{r.name}</span>
                <span className={clsx("sub", r.scoreC >= 0 ? "up" : "down")}>{money(r.scoreC, { sign: true, compact: true })}</span>
                <b>{r.points ?? "—"}</b>
              </div>
            ))}
        {tab !== "overall" && rows.length > limit && mySeat && rows.findIndex((r) => r.seatId === mySeat) >= limit && (
          <div className="brow me">
            <span className="place">{rows.findIndex((r) => r.seatId === mySeat) + 1}</span>
            <span className="nm">you</span>
            <b>{rows.find((r) => r.seatId === mySeat)?.points}</b>
          </div>
        )}
      </div>
      <div className="bfoot">{tab === "overall" ? "Points banked across rounds (+ provisional this round)" : "Score this round → points 0–100 by rank in role"}</div>
    </div>
  );
}

export function Toasts({ toasts }) {
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.key} className={clsx("toast", t.kind)}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
