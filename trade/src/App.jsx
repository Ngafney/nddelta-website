import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, act, loadPlayer, savePlayer, clearPlayer, withPlayer } from "./api.js";
import { money, cents, qtyOf, secsLeft, clock, ago, cx, assetTag } from "./util.js";
import Tot from "./Tot.jsx";
import { SwapSheet, SwapIncoming, Legs, legLine } from "./Swap.jsx";

const POLL_MS = 1000;

/** The newest picture of the room wins; a slow poll must never roll the page back. */
function newer(prev, next) {
  if (!prev) return true;
  if (prev.room.id !== next.room.id) return true;
  if (next.rev !== prev.rev) return next.rev > prev.rev;
  return next.now >= prev.now;
}

export function useNow(skewRef, ms = 250) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return Date.now() + (skewRef.current ?? 0);
}

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((text, kind = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "bad" ? 6000 : 4200);
  }, []);
  return [toasts, push];
}

export function Toasts({ toasts }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx("toast", t.kind)}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

const NOTE_KIND = { trade: "good", declined: "bad", failed: "bad", banned: "bad", settle: "info", grant: "info", asset: "info", tot: "good" };

export default function App() {
  const [player, setPlayer] = useState(loadPlayer);
  const [view, setView] = useState(null);
  const [offline, setOffline] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [toasts, toast] = useToasts();
  const stepRef = useRef({ seq: 0, nonce: "" });
  const skewRef = useRef(0);
  const viewRef = useRef(null);
  const seenRef = useRef({ note: null, offers: new Set(), room: null });

  const apply = useCallback(
    (v) => {
      if (!v || !v.me) return;
      if (!newer(viewRef.current, v)) return;
      skewRef.current = v.now - Date.now();
      stepRef.current = { seq: v.me.seq, nonce: v.me.nonce };
      const seen = seenRef.current;
      if (seen.room !== v.room.id) {
        // first look at this room: remember what's already there without announcing it
        let last = 0;
        try {
          last = Number(sessionStorage.getItem(`tradeNote:${v.room.id}:${v.me.id}`)) || 0;
        } catch {}
        seen.room = v.room.id;
        seen.note = viewRef.current ? 0 : Math.max(last, ...v.me.notes.map((n) => n.n), 0);
        seen.offers = new Set(v.incoming.map((o) => o.id));
      }
      for (const n of v.me.notes) {
        if (n.n > seen.note) {
          toast(n.text, NOTE_KIND[n.kind] ?? "info");
          seen.note = n.n;
        }
      }
      try {
        sessionStorage.setItem(`tradeNote:${v.room.id}:${v.me.id}`, String(seen.note));
      } catch {}
      for (const o of v.incoming) {
        if (!seen.offers.has(o.id)) {
          seen.offers.add(o.id);
          toast(`${o.fromName} sent you a trade request`, "info");
        }
      }
      viewRef.current = v;
      setView(v);
    },
    [toast]
  );

  const leave = useCallback(() => {
    clearPlayer();
    viewRef.current = null;
    seenRef.current = { note: null, offers: new Set(), room: null };
    setView(null);
    setPlayer(null);
  }, []);

  useEffect(() => {
    if (!player) return;
    let alive = true;
    let busy = false;
    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const v = await api.post("state", withPlayer(player));
        if (!alive) return;
        setOffline(false);
        apply(v);
      } catch (e) {
        if (!alive) return;
        if (e.code === "kicked") {
          setRemoved("kicked");
          leave();
        } else if (e.status === 401) {
          setRemoved("new");
          leave();
        }
        else if (e.code === "network" || (e.status ?? 500) >= 500) setOffline(true);
      } finally {
        busy = false;
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    const wake = () => !document.hidden && tick();
    document.addEventListener("visibilitychange", wake);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [player, apply, leave]);

  /** Run an action from a tap; fold the server's fresh picture straight in. */
  const run = useCallback(
    async (route, body, { human = false, quiet = false } = {}) => {
      try {
        const res = human ? await act(route, body, player, stepRef.current) : await api.post(route, withPlayer(player, body));
        if (res.state) apply(res.state);
        if (res.ok === false && res.error) {
          toast(res.error, "bad");
          return null;
        }
        return res;
      } catch (e) {
        if (e.extra?.seq != null && e.extra?.nonce) stepRef.current = { seq: e.extra.seq, nonce: e.extra.nonce };
        if (e.status === 401) leave();
        if (!quiet) toast(e.message, "bad");
        return null;
      }
    },
    [player, apply, toast, leave]
  );

  if (!player) {
    return (
      <>
        <Join
          removed={removed}
          onJoined={(res) => {
            const p = { playerId: res.playerId, token: res.token, name: res.name };
            savePlayer(p);
            setRemoved(false);
            setPlayer(p);
            if (res.state) apply(res.state);
          }}
        />
        <Toasts toasts={toasts} />
      </>
    );
  }
  if (!view) {
    return (
      <div className="center">
        <div className="spinner" />
        <p className="dim">{offline ? "Can't reach the server. Retrying…" : "Opening the floor…"}</p>
      </div>
    );
  }
  return (
    <>
      {view.tot ? <Tot view={view} run={run} skewRef={skewRef} /> : <Floor view={view} run={run} skewRef={skewRef} onLeave={leave} />}
      {offline && <div className="offline">Connection lost. Retrying…</div>}
      <Toasts toasts={toasts} />
    </>
  );
}

/* ── join ─────────────────────────────────────────────────────────────── */

function Join({ onJoined, removed }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState(removed === "kicked" ? "The host removed you from the game." : removed === "new" ? "The host started a new game. Join again." : "");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      onJoined(await api.post("join", { name }));
    } catch (e2) {
      setErr(e2.message);
      setBusy(false);
    }
  };
  return (
    <form className="join" onSubmit={submit}>
      <div className="logo" aria-hidden="true">
        <svg viewBox="0 0 64 64" width="56" height="56">
          <rect width="64" height="64" rx="16" fill="var(--accent)" />
          <path d="M14 44 L27 30 L36 38 L50 20" fill="none" stroke="var(--on-accent)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h1>DELTA Trading Floor</h1>
      <p className="dim">Pick the name the room will see.</p>
      <input className="field big" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" maxLength={24} autoFocus autoComplete="off" autoCapitalize="words" enterKeyHint="go" />
      {err && <p className="err">{err}</p>}
      <button className="cta" type="submit" disabled={busy || !name.trim()}>
        {busy ? "Joining…" : "Join"}
      </button>
    </form>
  );
}

/* ── the floor ────────────────────────────────────────────────────────── */

function Floor({ view, run, skewRef, onLeave }) {
  const now = useNow(skewRef);
  const [tab, setTab] = useState("home");
  const [sheet, setSheet] = useState(null); // { kind: "trade", ...prefill } | { kind: "asset", id } | { kind: "me" }
  const { me, room } = view;
  const assets = useMemo(() => Object.fromEntries(view.assets.map((a) => [a.id, a])), [view.assets]);
  const live = view.assets.filter((a) => a.status === "live");
  const banned = me.bannedUntil > now ? secsLeft(me.bannedUntil, now) : 0;
  const canTrade = room.tradingOpen && live.length > 0 && view.players.length > 0 && !banned;
  const incoming = view.incoming.filter((o) => o.exp > now);
  const pendingOut = view.outgoing.filter((o) => o.status === "pending" && o.exp > now);

  const swapUi = room.tradeUi === "swap"; // the host picks which trade screen the room uses
  const openTrade = (prefill = {}) => setSheet({ kind: "trade", ...prefill });
  // countering in the get/give screen starts from the same terms, seen from my side
  const counterSwap = (o) => openTrade({ swap: true, to: o.from, get: o.get, give: o.give, counter: o });
  const tabs = [
    ["home", "Home", incoming.length],
    ["activity", "Activity", pendingOut.length],
    ...(room.showBoard ? [["board", "Standings", 0]] : []),
  ];

  return (
    <div className="app">
      <header className="top">
        <div>
          <div className="room">{room.name}</div>
          <button className="who" type="button" onClick={() => setSheet({ kind: "me" })}>
            {me.name}
          </button>
        </div>
        <div className={cx("pill", room.tradingOpen ? "on" : "off")}>{room.tradingOpen ? "Trading open" : "Trading paused"}</div>
      </header>

      <main className="body">
        {tab === "home" && (
          <>
            <section className="hero">
              <div className="label">Net worth</div>
              <div className="worth">{money(me.wealthC)}</div>
              <div className={cx("pnl", me.pnlC > 0 && "up", me.pnlC < 0 && "down")}>
                {money(me.pnlC, { sign: true })} <span className="dim">profit</span>
              </div>
              <div className="cashline">
                <span className="dim">Cash</span> <b className={me.cashC < 0 ? "down" : ""}>{money(me.cashC)}</b>
                {room.margin && <span className="tag">margin on</span>}
              </div>
            </section>

            {banned > 0 && (
              <div className="banner bad">
                <b>Blocked for {clock(banned)}.</b> Two players reported you for spam. You can still accept requests.
              </div>
            )}
            {(view.reportable ?? [])
              .filter((x) => !incoming.some((o) => o.from === x.id && o.canReport))
              .map((x) => (
                <div key={x.id} className="banner warn spamrow">
                  <span>
                    <b>{x.name}</b> is sending a lot of requests.
                  </span>
                  <button className="report inline" type="button" onClick={() => run("report", { target: x.id })}>
                    Report spam
                  </button>
                </div>
              ))}
            {!banned && me.flagged && <div className="banner warn">You are sending requests fast. People you send to can now report you for spam. Two reports block you for 2 minutes.</div>}

            <button className="cta" type="button" disabled={!canTrade} onClick={() => openTrade()}>
              Trade
            </button>
            {!canTrade && (
              <p className="hint">
                {banned ? "You can send requests again when the block ends." : !room.tradingOpen ? "The host has paused trading." : live.length === 0 ? "No assets to trade yet. The host adds them." : "Waiting for someone else to join."}
              </p>
            )}
            {me.sent > 0 && (
              <p className="hint">
                {me.sendsLeft} of {room.sendsPerMin} requests left this minute
              </p>
            )}

            {incoming.length > 0 && (
              <section>
                <h2>
                  Requests for you <span className="count">{incoming.length}</span>
                </h2>
                {incoming.map((o) =>
                  swapUi || o.kind === "swap" ? (
                    <SwapIncoming key={o.id} o={o} assets={assets} now={now} run={run} onCounter={() => counterSwap(o)} />
                  ) : (
                  <Incoming key={o.id} o={o} asset={assets[o.asset]} now={now} run={run} onCounter={() => openTrade({ to: o.from, asset: o.asset, side: o.side === "buy" ? "sell" : "buy", qty: String(o.qty), price: "", counter: o })} />
                  )
                )}
              </section>
            )}

            <section>
              <h2>Assets</h2>
              {view.assets.length === 0 && <p className="empty">Nothing here yet.</p>}
              <div className="list">
                {view.assets.map((a) => {
                  const q = me.pos[a.id] ?? 0;
                  return (
                    <button key={a.id} type="button" className="row" onClick={() => setSheet({ kind: "asset", id: a.id })}>
                      <div className="grow">
                        <div className="name">
                          {a.name}
                          {a.kind === "option" && <span className="tag">{a.optType}</span>}
                          {a.status === "settled" && <span className="tag gray">settled</span>}
                        </div>
                        {a.note && <div className="sub what">{a.note}</div>}
                        <div className="sub">
                          {q === 0 ? "You hold none" : q > 0 ? `You hold ${q.toLocaleString()}` : `You are short ${Math.abs(q).toLocaleString()}`}
                        </div>
                      </div>
                      <div className="right">
                        <div className="px">{a.status === "settled" ? money(a.settleC) : a.markC != null ? money(a.markC) : "No trades"}</div>
                        <div className="sub">{a.status === "settled" ? "final" : a.lastC != null ? "last trade" : a.markC != null ? "reference" : ""}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {tab === "activity" && <Activity view={view} assets={assets} now={now} run={run} />}
        {tab === "board" && room.showBoard && <Board board={view.board} />}
      </main>

      <nav className="tabbar">
        {tabs.map(([id, label, n]) => (
          <button key={id} type="button" className={cx(tab === id && "on")} onClick={() => setTab(id)}>
            {label}
            {n > 0 && <span className="dot">{n}</span>}
          </button>
        ))}
      </nav>

      {sheet?.kind === "trade" && (swapUi || sheet.swap) && <SwapSheet view={view} assets={assets} prefill={sheet} run={run} onClose={() => setSheet(null)} />}
      {sheet?.kind === "trade" && !(swapUi || sheet.swap) && <TradeSheet view={view} assets={assets} prefill={sheet} now={now} run={run} onClose={() => setSheet(null)} />}
      {sheet?.kind === "asset" && assets[sheet.id] && (
        <AssetSheet
          a={assets[sheet.id]}
          view={view}
          assets={assets}
          now={now}
          canTrade={canTrade}
          onTrade={(side) => openTrade(swapUi ? { [side === "buy" ? "get" : "give"]: { cashC: 0, pos: { [sheet.id]: 1 } } } : { asset: sheet.id, side })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === "me" && (
        <Sheet title={me.name} onClose={() => setSheet(null)}>
          <p className="dim">You are in {room.name}. Leaving gives up this seat on this device; the host would have to let you back in under a new name.</p>
          <LeaveButton onLeave={onLeave} />
        </Sheet>
      )}
    </div>
  );
}

function LeaveButton({ onLeave }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <div className="pair">
      <button className="cta ghost" type="button" onClick={() => setSure(false)}>
        Stay
      </button>
      <button className="cta danger" type="button" onClick={onLeave}>
        Yes, leave
      </button>
    </div>
  ) : (
    <button className="cta ghost" type="button" onClick={() => setSure(true)}>
      Leave the game
    </button>
  );
}

/** One line that says who gives what, from the reader's side. */
function describe(o, asset, mine) {
  // `o.side` is the SENDER's side. `mine` = the reader sent it.
  const iBuy = mine ? o.side === "buy" : o.side === "sell";
  return { iBuy, verb: iBuy ? "buy" : "sell", total: o.qty * o.priceC, name: asset?.name ?? "?" };
}

function Incoming({ o, asset, now, run, onCounter }) {
  const [busy, setBusy] = useState(false);
  const d = describe(o, asset, false);
  const left = secsLeft(o.exp, now);
  const go = async (route, human) => {
    if (busy) return;
    setBusy(true);
    await run(route, { oid: o.id }, { human });
    setBusy(false);
  };
  return (
    <div className="card offer">
      <div className="offer-head">
        <b>{o.fromName}</b> wants to {o.side} <b>{o.qty.toLocaleString()}</b> {d.name} {o.side === "buy" ? "from" : "to"} you
      </div>
      <div className="offer-terms">
        <div>
          <div className="label">Price each</div>
          <div className="num">{money(o.priceC)}</div>
        </div>
        <div>
          <div className="label">{d.iBuy ? "You pay" : "You receive"}</div>
          <div className={cx("num", d.iBuy ? "down" : "up")}>{money(d.total)}</div>
        </div>
        <div>
          <div className="label">Expires</div>
          <div className="num">{clock(left)}</div>
        </div>
      </div>
      <div className="offer-acts">
        <button className="btn go" type="button" disabled={busy} onClick={() => go("accept", true)}>
          Accept
        </button>
        <button className="btn" type="button" disabled={busy} onClick={() => go("decline", false)}>
          Decline
        </button>
        <button className="btn" type="button" disabled={busy} onClick={onCounter}>
          Counter
        </button>
      </div>
      {o.canReport && (
        <button className="report" type="button" onClick={() => run("report", { target: o.from })}>
          Report spam
        </button>
      )}
      {o.reported && <div className="reported">You reported {o.fromName} for spam.</div>}
    </div>
  );
}

function TradeSheet({ view, assets, prefill, now, run, onClose }) {
  const live = view.assets.filter((a) => a.status === "live");
  const [side, setSide] = useState(prefill.side ?? "buy");
  const [asset, setAsset] = useState(prefill.asset && assets[prefill.asset]?.status === "live" ? prefill.asset : live[0]?.id ?? "");
  const [qty, setQty] = useState(prefill.qty ?? "1");
  const [price, setPrice] = useState(prefill.price ?? "");
  const [to, setTo] = useState(prefill.to ?? "");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const { me, room } = view;
  const a = assets[asset];
  const q = qtyOf(qty);
  const p = cents(price);
  const total = q != null && p != null ? q * p : null;
  const other = view.players.find((x) => x.id === to);
  const have = me.pos[asset] ?? 0;
  let problem = "";
  if (!a) problem = "Pick an asset.";
  else if (q == null) problem = "Type a whole number of units.";
  else if (p == null) problem = "Type a price.";
  else if (!other) problem = "Pick who to trade with.";
  else if (!room.margin && side === "buy" && total > me.cashC) problem = "Not enough cash.";
  else if (!room.margin && side === "sell" && q > have) problem = `You only hold ${have} ${a.name}.`;
  const shown = view.players.filter((x) => x.name.toLowerCase().includes(find.trim().toLowerCase()));

  const send = async () => {
    if (busy || problem) return;
    setBusy(true);
    const res = await run("offer", { to, asset, side, qty: q, price: String(price).trim() }, { human: true });
    // a counter replaces the request it answers; otherwise both could be accepted
    if (res && prefill.counter) await run("decline", { oid: prefill.counter.id }, { quiet: true });
    setBusy(false);
    if (res) onClose();
  };

  return (
    <Sheet title={prefill.counter ? `Counter ${prefill.counter.fromName}` : "New trade request"} onClose={onClose}>
      <div className="seg">
        <button type="button" className={cx(side === "buy" && "on buy")} onClick={() => setSide("buy")}>
          Buy
        </button>
        <button type="button" className={cx(side === "sell" && "on sell")} onClick={() => setSide("sell")}>
          Sell
        </button>
      </div>

      <div className="label">Asset</div>
      <div className="chips">
        {live.map((x) => (
          <button key={x.id} type="button" className={cx("chip", asset === x.id && "on")} onClick={() => setAsset(x.id)}>
            {x.name}
          </button>
        ))}
      </div>
      {a?.note && <p className="hint left what">{a.note}</p>}
      {a && (
        <p className="hint left">
          {assetTag(a) && <>{assetTag(a)} · </>}
          You hold {have.toLocaleString()}
          {a.markC != null && (
            <>
              {" "}
              · {a.lastC != null ? "last trade" : "reference"} {money(a.markC)}
            </>
          )}
        </p>
      )}

      <div className="two">
        <label>
          <div className="label">Units</div>
          <input className="field" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.split(/[.,]/)[0].replace(/[^\d]/g, "").slice(0, 7))} />
        </label>
        <label>
          <div className="label">Price each ($)</div>
          <input className="field" inputMode="decimal" value={price} placeholder="0.00" onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, "").slice(0, 14))} autoFocus={!!prefill.counter} />
        </label>
      </div>

      <div className="label">With</div>
      {view.players.length > 6 && <input className="field small" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search names" />}
      <div className="people">
        {shown.map((x) => (
          <button key={x.id} type="button" className={cx("person", to === x.id && "on")} onClick={() => setTo(x.id)}>
            <span className={cx("online", x.online && "yes")} />
            {x.name}
          </button>
        ))}
        {shown.length === 0 && <p className="empty">Nobody by that name.</p>}
      </div>

      <div className="summary">
        {total != null && other && a ? (
          <>
            You {side === "buy" ? "pay" : "receive"} <b>{money(total)}</b> and {side === "buy" ? "get" : "give"}{" "}
            <b>
              {q.toLocaleString()} {a.name}
            </b>{" "}
            if {other.name} accepts within {Math.round(room.offerTtlSec / 60) >= 1 ? `${Math.round(room.offerTtlSec / 60)} min` : `${room.offerTtlSec}s`}.
          </>
        ) : (
          <span className="dim">{problem || "Fill in the request."}</span>
        )}
      </div>
      {problem && total != null && other && <p className="err">{problem}</p>}
      <button className={cx("cta", side === "sell" && "sell")} type="button" disabled={busy || !!problem} onClick={send}>
        {busy ? "Sending…" : `Send request to ${other ? other.name : "…"}`}
      </button>
      <p className="hint">
        {me.sendsLeft} of {room.sendsPerMin} requests left this minute
      </p>
    </Sheet>
  );
}

function AssetSheet({ a, view, assets, now, canTrade, onTrade, onClose }) {
  const q = view.me.pos[a.id] ?? 0;
  const tape = view.tape.filter((t) => t.asset === a.id).slice(0, 12);
  const under = a.kind === "option" ? assets[a.underlying] : null;
  return (
    <Sheet title={a.name} onClose={onClose}>
      {a.kind === "option" && (
        <p className="note">
          {a.optType === "call" ? "Call" : "Put"} on {under?.name ?? "?"} with strike {money(a.strikeC)}. One unit pays{" "}
          {a.optType === "call" ? `the amount ${under?.name ?? "it"} settles above ${money(a.strikeC)}` : `the amount ${under?.name ?? "it"} settles below ${money(a.strikeC)}`}, or nothing.
        </p>
      )}
      {a.note && <p className="note">{a.note}</p>}
      <div className="stats">
        <div>
          <div className="label">{a.status === "settled" ? "Settled at" : a.lastC != null ? "Last trade" : "Reference"}</div>
          <div className="num">{a.status === "settled" ? money(a.settleC) : a.markC != null ? money(a.markC) : "–"}</div>
        </div>
        <div>
          <div className="label">You hold</div>
          <div className={cx("num", q < 0 && "down")}>{q.toLocaleString()}</div>
        </div>
        <div>
          <div className="label">Worth</div>
          <div className="num">{a.markC != null ? money(q * a.markC) : "–"}</div>
        </div>
      </div>
      {a.status === "live" && (
        <div className="pair">
          <button className="cta" type="button" disabled={!canTrade} onClick={() => onTrade("buy")}>
            Buy
          </button>
          <button className="cta sell" type="button" disabled={!canTrade} onClick={() => onTrade("sell")}>
            Sell
          </button>
        </div>
      )}
      <h2>Recent trades</h2>
      {tape.length === 0 && <p className="empty">No trades yet.</p>}
      <div className="list flat">
        {tape.map((t) => (
          <div key={t.id} className="row static">
            <div className="grow">
              <div className="name small">
                {t.buyerName} bought from {t.sellerName}
              </div>
              <div className="sub">{ago(t.t, now)}</div>
            </div>
            <div className="right">
              <div className="px">{money(t.priceC)}</div>
              <div className="sub">× {t.qty.toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

const STATUS = { pending: "Waiting", accepted: "Done", declined: "Declined", cancelled: "Cancelled", expired: "Expired", failed: "Failed" };

function Activity({ view, assets, now, run }) {
  const out = view.outgoing;
  const swapUi = view.room.tradeUi === "swap";
  return (
    <>
      <section>
        <h2>Your requests</h2>
        {out.length === 0 && <p className="empty">You haven't sent any requests.</p>}
        <div className="list">
          {out.map((o) => {
            const pending = o.status === "pending" && o.exp > now;
            const status = o.status === "pending" && !pending ? "expired" : o.status;
            return (
              <div key={o.id} className="row static">
                <div className="grow">
                  <div className="name small">
                    {swapUi || o.kind === "swap" ? `Get ${legLine(o.get, assets)} for ${legLine(o.give, assets)}` : `${o.side === "buy" ? "Buy" : "Sell"} ${o.qty.toLocaleString()} ${assets[o.asset]?.name ?? "?"} at ${money(o.priceC)}`}
                  </div>
                  <div className="sub">
                    {swapUi || o.kind === "swap" ? "with" : o.side === "buy" ? "from" : "to"} {o.toName} · {pending ? `expires in ${clock(secsLeft(o.exp, now))}` : ago(o.doneAt ?? o.exp, now)}
                  </div>
                </div>
                <div className="right">
                  {pending ? (
                    <button className="btn smallbtn" type="button" onClick={() => run("cancel", { oid: o.id })}>
                      Cancel
                    </button>
                  ) : (
                    <span className={cx("status", status)}>{STATUS[status] ?? status}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <section>
        <h2>Your trades</h2>
        {view.trades.length === 0 && <p className="empty">No trades yet.</p>}
        <div className="list">
          {view.trades.map((t) => {
            if (t.kind === "swap") {
              const mine = t.from === view.me.id;
              return (
                <div key={t.id} className="row static col">
                  <div className="sub">
                    with {mine ? t.toName : t.fromName} · {ago(t.t, now)}
                  </div>
                  <Legs get={mine ? t.get : t.give} give={mine ? t.give : t.get} assets={assets} />
                </div>
              );
            }
            const bought = t.buyer === view.me.id;
            return (
              <div key={t.id} className="row static">
                <div className="grow">
                  <div className="name small">
                    {bought ? "Bought" : "Sold"} {t.qty.toLocaleString()} {assets[t.asset]?.name ?? "?"}
                  </div>
                  <div className="sub">
                    {bought ? `from ${t.sellerName}` : `to ${t.buyerName}`} · {ago(t.t, now)}
                    {t.via === "tot" && " · trade or tighten"}
                    {t.forced && " · coin flip"}
                  </div>
                </div>
                <div className="right">
                  <div className={cx("px", bought ? "down" : "up")}>
                    {bought ? "-" : "+"}
                    {money(t.qty * t.priceC)}
                  </div>
                  <div className="sub">{money(t.priceC)} each</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <section>
        <h2>Everyone's trades</h2>
        {view.tape.length === 0 && <p className="empty">The tape is empty.</p>}
        <div className="list">
          {view.tape.map((t) =>
            t.kind === "swap" ? (
              <div key={t.id} className="row static">
                <div className="grow">
                  <div className="name small">
                    {legLine(t.get, assets)} for {legLine(t.give, assets)}
                  </div>
                  <div className="sub">
                    {t.fromName} got the first part from {t.toName} · {ago(t.t, now)}
                  </div>
                </div>
              </div>
            ) : (
            <div key={t.id} className="row static">
              <div className="grow">
                <div className="name small">
                  {t.qty.toLocaleString()} {assets[t.asset]?.name ?? "?"}
                </div>
                <div className="sub">
                  {t.buyerName} bought from {t.sellerName} · {ago(t.t, now)}
                </div>
              </div>
              <div className="right">
                <div className="px">{money(t.priceC)}</div>
              </div>
            </div>
            )
          )}
        </div>
      </section>
    </>
  );
}

export function Board({ board }) {
  return (
    <section>
      <h2>Standings</h2>
      <p className="hint left">Profit since the start, with open positions valued at the last trade.</p>
      <div className="list">
        {(board ?? []).map((p, i) => (
          <div key={p.id} className={cx("row static", p.me && "me")}>
            <div className="rank">{i + 1}</div>
            <div className="grow">
              <div className="name small">
                {p.name}
                {p.me && <span className="tag">you</span>}
              </div>
              <div className="sub">Net worth {money(p.wealthC)}</div>
            </div>
            <div className="right">
              <div className={cx("px", p.pnlC > 0 && "up", p.pnlC < 0 && "down")}>{money(p.pnlC, { sign: true })}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Sheet({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label={title}>
        <div className="sheet-head">
          <h3>{title}</h3>
          <button className="x" type="button" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
