/**
 * The player's app: poll the server, route to the right screen, and run the
 * live floor (chart, wire, three ladders, role panel, book, boards).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, deviceId, loadPlayer, savePlayer, clearPlayer, withPlayer, loadPref, savePref } from "./api.js";
import { bare, clsx, useNow } from "./util.js";
import { sfx, unlock, setEnabled } from "./sfx.js";
import { Bursts, shake } from "./fx.jsx";
import Ladder from "./components/Ladder.jsx";
import SpotChart from "./components/SpotChart.jsx";
import { Hud, Headlines, ShockOverlay, RolePanel, Portfolio, Boards, Toasts } from "./components/Live.jsx";
import { Gate, SeatPicker, Lobby, Spin, Results, Final, Rules } from "./components/Screens.jsx";
import { BOOKS, BOOK_ORDER, ROLES, SCORING, GAME_VERSION } from "../shared/rules.js";

const MM_NEWS_LAG = SCORING.mmNewsLagSec;

const SIZES = [1, 5, 10, 25, 50];

export default function App() {
  const [player, setPlayer] = useState(loadPlayer);
  const [cfg, setCfg] = useState(null);
  const [st, setSt] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [size, setSize] = useState(() => loadPref("size", 5));
  const [sound, setSound] = useState(() => loadPref("sound", true));
  const [rules, setRules] = useState(false);
  const [shock, setShock] = useState(null);
  const [spunFor, setSpunFor] = useState(null);
  const [flash, setFlash] = useState({});
  const [mTab, setMTab] = useState("books");
  const skew = useRef(0);
  const since = useRef(0);
  const seenHeads = useRef(null);
  const bursts = useRef(null);
  const ladderEls = useRef({});
  const lastRound = useRef(null);
  const lastProduced = useRef(null);
  const now = useNow(250) + skew.current;

  useEffect(() => setEnabled(sound), [sound]);

  const closeShock = useCallback(() => setShock(null), []);
  const toast = useCallback((text, kind = "") => {
    const key = `${Date.now()}-${Math.random()}`;
    setToasts((t) => [...t.slice(-4), { key, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.key !== key)), 3200);
  }, []);

  // A newer build is deployed: reload between rounds; mid-round, just flag it.
  const [stale, setStale] = useState(false);
  const checkVersion = useCallback((r) => {
    if (!r?.version || r.version === GAME_VERSION) return;
    if (r.status === "live" || r.status === "spin") setStale(true);
    else location.reload();
  }, []);

  const pull = useCallback(async () => {
    try {
      if (!player) {
        const c = await api.get("config");
        checkVersion(c.round);
        skew.current = c.round.serverNow - Date.now();
        setCfg(c);
        setErr(null);
        return;
      }
      const s = await api.get("state", { ...withPlayer(player), since: since.current });
      skew.current = s.round.serverNow - Date.now();
      checkVersion(s.round);
      // a new round resets the per-round memory
      if (s.round.id && s.round.id !== lastRound.current) {
        lastRound.current = s.round.id;
        seenHeads.current = null;
        since.current = 0;
      }
      // fills → toasts, sounds, flashes
      if (s.fills.length && since.current > 0) {
        const hits = {};
        for (const f of s.fills) {
          const verb = f.side === "B" ? "BOUGHT" : "SOLD";
          toast(`${verb} ${f.qty} ${BOOKS[f.mkt].name} @ ${bare(f.px)}${f.taker ? "" : " (resting)"}${f.by && f.by !== player.name && f.by !== "bot" ? ` · ${f.by}` : ""}`, f.side === "B" ? "buy" : "sell");
          hits[f.mkt] = Date.now();
          const el = ladderEls.current[f.mkt];
          if (el && bursts.current) {
            const r = el.getBoundingClientRect();
            bursts.current.burst(r.left + r.width / 2, r.top + 80, f.side === "B" ? "#22e3a1" : "#ff4d8d", 30, `${f.side === "B" ? "+" : "−"}${f.qty}`);
          }
        }
        sfx.fill(s.fills[s.fills.length - 1].side);
        setFlash((x) => ({ ...x, ...hits }));
      }
      for (const f of s.fills) since.current = Math.max(since.current, f.s);
      // trucks rolling in at the field
      const prod = s.acct?.producer?.producedBbl;
      if (prod != null && s.round.status === "live") {
        if (lastProduced.current != null && prod > lastProduced.current) {
          toast(`🚛 +${(prod - lastProduced.current).toLocaleString()} bbl arrived at your tank`, "warn");
          sfx.cash();
        }
        lastProduced.current = prod;
      } else lastProduced.current = null;
      if (!s.fills.length && since.current === 0) since.current = Math.max(1, s.seq - 1);
      // headlines → takeover
      const heads = s.round.headlines ?? [];
      if (seenHeads.current === null) seenHeads.current = new Set(heads.map((h) => h.id));
      else {
        const fresh = heads.filter((h) => !seenHeads.current.has(h.id));
        for (const h of fresh) seenHeads.current.add(h.id);
        const big = fresh[fresh.length - 1];
        if (big) {
          setShock(big);
          if (big.unlockNeg) sfx.negative();
          else sfx.shock(big.dir, big.sev);
          shake(big.unlockNeg ? 3 : big.sev);
        }
      }
      setSt(s);
      setCfg({ session: s.session, round: s.round });
      setErr(null);
    } catch (e) {
      if (e.status === 401) {
        clearPlayer();
        setPlayer(null);
        setSt(null);
      } else if (e.code === "no-session") {
        setSt(null);
        setCfg({ session: null, round: { status: "idle" } });
      } else setErr(e.message);
    }
  }, [player, toast, checkVersion]);

  useEffect(() => {
    let stop = false;
    let timer;
    const loop = async () => {
      if (stop) return;
      await pull();
      if (stop) return;
      timer = setTimeout(loop, document.visibilityState === "visible" ? 650 : 3000);
    };
    loop();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [pull]);

  /* ── actions ── */

  const join = async (name) => {
    unlock();
    setBusy(true);
    try {
      const r = await api.post("join", { name: name.trim(), deviceId: deviceId() });
      savePlayer(r);
      setPlayer(r);
    } catch (e) {
      setErr(e.message);
      sfx.error();
    } finally {
      setBusy(false);
    }
  };
  const seatCreate = async (name) => {
    setBusy(true);
    try {
      await api.post("seat/create", withPlayer(player, { name }));
      await pull();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const seatJoin = async (code) => {
    setBusy(true);
    try {
      await api.post("seat/join", withPlayer(player, { code }));
      await pull();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const order = async (mkt, side, px, e) => {
    unlock();
    if (e && bursts.current) bursts.current.burst(e.clientX, e.clientY, side === "B" ? "#22e3a1" : "#ff4d8d", 10);
    sfx.click();
    try {
      const r = await api.post("order", withPlayer(player, { mkt, side, px, qty: size }));
      if (r.canceled) toast(`${r.canceled} lots dropped — margin`, "warn");
      if (!r.filled && r.resting) toast(`${side === "B" ? "BID" : "OFFER"} ${r.resting.qty} ${BOOKS[mkt].name} @ ${bare(px)}`, "rest");
      pull();
    } catch (er) {
      toast(er.message, "err");
      sfx.error();
    }
  };
  const cancelLevel = async (mkt, side, px) => {
    try {
      await api.post("cancel", withPlayer(player, { mkt, side, px }));
      pull();
    } catch (er) {
      toast(er.message, "err");
    }
  };
  const cancelId = async (id) => {
    try {
      await api.post("cancel", withPlayer(player, { id }));
      pull();
    } catch (er) {
      toast(er.message, "err");
    }
  };
  const cancelAll = async () => {
    try {
      const r = await api.post("cancel", withPlayer(player, { all: true }));
      toast(`pulled ${r.canceled} orders`, "rest");
      pull();
    } catch (er) {
      toast(er.message, "err");
    }
  };

  /* ── routing ── */

  const session = st?.session ?? cfg?.session ?? null;
  const round = st?.round ?? cfg?.round ?? null;
  const status = round?.status ?? "idle";
  const common = (
    <>
      <Bursts ref={bursts} />
      <Toasts toasts={toasts} />
      {rules && <Rules onClose={() => setRules(false)} />}
      {err && player && <div className="neterr">⚠ {err}</div>}
      {stale && (
        <button className="stalebar" onClick={() => location.reload()}>
          ⟳ The game was updated — tap to reload (it reloads by itself after this round)
        </button>
      )}
    </>
  );

  if (!player || !st) {
    return (
      <div className="app" onClick={unlock}>
        <Gate session={session} onJoin={join} busy={busy} err={err} />
        {common}
      </div>
    );
  }
  if (!st.seat) {
    return (
      <div className="app">
        <SeatPicker session={session} onCreate={seatCreate} onJoin={seatJoin} busy={busy} err={err} />
        {common}
      </div>
    );
  }

  const acct = st.acct;
  const hud = <Hud session={session} round={round} acct={status === "live" || status === "spin" ? acct : null} seat={st.seat} now={now} sound={sound} onSound={() => (setSound(!sound), savePref("sound", !sound))} onRules={() => setRules(true)} />;

  if (status === "final") {
    return (
      <div className="app">
        {hud}
        <Final boards={st.boards} seat={st.seat} session={session} />
        {common}
      </div>
    );
  }
  if (status === "settled") {
    return (
      <div className="app">
        {hud}
        <Results round={round} acct={acct} seat={st.seat} boards={st.boards} session={session} />
        {common}
      </div>
    );
  }
  // the slot machine: at the deal (card holds until the pit opens), or when
  // dealt in late (card holds until they choose to start, or 30 s)
  const spinKey = acct ? `${round.id}` : null;
  const lateDeal = status === "live" && acct && acct.joinedT > 0 && round.t - acct.joinedT < 15;
  if (acct && spinKey !== spunFor && (status === "spin" || lateDeal)) {
    const spinMs = status === "spin" ? Math.max(1800, (round.spinEndsAt ?? round.liveAt) - now - 300) : 3500;
    return (
      <div className="app">
        <Spin key={spinKey} role={acct.role} spinMs={spinMs} openAt={status === "spin" ? round.liveAt : null} readMs={round.liveAt - (round.spinEndsAt ?? round.liveAt)} now={now} acct={acct} round={round} onDone={() => setSpunFor(spinKey)} />
        {common}
      </div>
    );
  }
  if (status !== "live" || !acct) {
    return (
      <div className="app">
        {hud}
        {status === "live" && !acct ? (
          <div className="screen lobby">
            <h2 className="title-glow">ROUND IN PROGRESS</h2>
            <p className="kicker">Late entry is closed for this round — you're in the next deal.</p>
            <SpotChart round={round} height={260} />
          </div>
        ) : (
          <Lobby session={session} seat={st.seat} boards={st.boards} round={round} />
        )}
        {common}
      </div>
    );
  }

  /* ── the live floor ── */
  const refOf = (k) => (k === "fut" ? round.spotC : round.theo?.[k] ?? null);
  const deskLocked = acct.role === "mm" && acct.mm?.lock && acct.mm.lock.until > now;
  const role = ROLES[acct.role];
  return (
    <div className={clsx("app live", round.neg && "negmode")} style={{ "--rc": role.color, "--ra": role.accent }}>
      {hud}
      <div className="mtabs">
        {["chart", "books", "me", "boards"].map((t) => (
          <button key={t} className={clsx(mTab === t && "on")} onClick={() => setMTab(t)}>
            {t.toUpperCase()}
          </button>
        ))}
      </div>
      <main className={clsx("floor", `m-${mTab}`)}>
        <section className="col left">
          <div className="panel chartpanel">
            <div className="panel-title">
              <span>📈 SPOT</span>
              <em>
                K = {bare(round.K, 0)} · {round.theo ? `σ left ±$${(round.theo.sd / 100).toFixed(2)}` : ""}
              </em>
            </div>
            <SpotChart round={round} height={230} />
          </div>
          <Headlines round={round} />
        </section>

        <section className="col center">
          <div className="tradebar">
            <span className="lbl">LOTS</span>
            <div className="sizes">
              {SIZES.map((n) => (
                <button key={n} className={clsx(size === n && "on")} onClick={() => (setSize(n), savePref("size", n))}>
                  {n}
                </button>
              ))}
            </div>
            <span className="hint">1 lot = 100 bbl · click LEFT to buy · RIGHT to sell</span>
            <button className="chip red" disabled={!acct.orders.length || deskLocked} onClick={cancelAll}>
              CANCEL ALL ({acct.orders.length})
            </button>
          </div>
          <div className="ladders">
            {BOOK_ORDER.map((k) => {
              const m = st.market[k];
              const meta = { ...round.books[k], color: BOOKS[k].color };
              const ref = refOf(k);
              const pos = acct.pos[k];
              return (
                <div key={k} className={clsx("book", flash[k] && now - flash[k] < 900 && "hit")} ref={(el) => (ladderEls.current[k] = el)} style={{ "--book": BOOKS[k].color }}>
                  <div className="book-head">
                    <div className="bh-name">
                      <b>{BOOKS[k].name}</b>
                      <small>{k === "fut" ? "pays spot at the bell" : `${k === "call" ? "S − K" : "K − S"} if positive · K ${bare(round.K, 0)}`}</small>
                    </div>
                    <div className="bh-quote">
                      <span className="b">{bare(m.bestBid)}</span>
                      <span className="sep">/</span>
                      <span className="a">{bare(m.bestAsk)}</span>
                    </div>
                    <div className="bh-meta">
                      <span>
                        last <b>{bare(m.last)}</b>
                      </span>
                      <span>
                        {k === "fut" ? "spot" : "theo"} <b>{ref == null ? "—" : bare(ref)}</b>
                      </span>
                      <span className={clsx(pos > 0 && "up", pos < 0 && "down")}>
                        pos <b>{pos > 0 ? `+${pos}` : pos}</b>
                      </span>
                    </div>
                  </div>
                  <Ladder
                    k={k}
                    meta={meta}
                    book={m}
                    refPx={ref}
                    refLabel={k === "fut" ? "SPOT" : "THEO"}
                    K={round.K}
                    size={size}
                    onOrder={order}
                    onCancel={cancelLevel}
                    disabled={deskLocked}
                    flash={flash[k] && now - flash[k] < 900}
                    neg={round.neg}
                    height={440}
                  />
                  <div className="tape">
                    {m.tape.slice(0, 6).map((t) => (
                      <span key={t.s} className={t.aggr === "B" ? "up" : "down"}>
                        {t.qty}@{bare(t.px)}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="col right">
          <RolePanel acct={acct} round={round} market={st.market} size={size} onQuick={(k, side, px) => px != null && order(k, side, px)} />
          <Portfolio acct={acct} round={round} onCancel={cancelId} onCancelAll={cancelAll} />
          <Boards boards={st.boards} mySeat={st.seat.id} myRole={acct.role} />
        </section>
      </main>
      <ShockOverlay shock={shock} onDone={closeShock} lockSec={acct.role === "mm" ? MM_NEWS_LAG : 0} />
      {common}
    </div>
  );
}
