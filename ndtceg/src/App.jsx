/**
 * The player's app: poll the server, route to the right screen, and run the
 * live floor (chart, wire, three ladders, role panel, book, boards).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, deviceId, loadPlayer, savePlayer, clearPlayer, withPlayer, loadPref, savePref } from "./api.js";
import { bare, clsx, useNow } from "./util.js";
import { sfx, unlock, setEnabled } from "./sfx.js";
import { Bursts, shake } from "./fx.jsx";
import SpotChart from "./components/SpotChart.jsx";
import Floor from "./components/Floor.jsx";
import Tutorial from "./components/Tutorial.jsx";
import { Hud, Headlines, ShockOverlay, RolePanel, Portfolio, Boards, Toasts } from "./components/Live.jsx";
import { Gate, SeatPicker, Lobby, Spin, Results, Final, Rules } from "./components/Screens.jsx";
import { BOOKS, BOOK_ORDER, ROLES, SCORING, GAME_VERSION } from "../shared/rules.js";

const MM_NEWS_LAG = SCORING.mmNewsLagSec;


export default function App() {
  const [player, setPlayer] = useState(loadPlayer);
  const [cfg, setCfg] = useState(null);
  const [st, setSt] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [size, setSize] = useState(() => loadPref("size", 5));
  const sound = true;
  const [rules, setRules] = useState(false);
  const [shock, setShock] = useState(null);
  const [spunFor, setSpunFor] = useState(null);
  const [flash, setFlash] = useState({});
  const [mTab, setMTab] = useState("books");
  // the flyover: everyone gets it when round 1 of a session is dealt (the
  // server holds the wheel for it); the lobby button replays it any time.
  const [tutorial, setTutorial] = useState(() => new URLSearchParams(location.search).has("tutorial"));
  const [tutDoneFor, setTutDoneFor] = useState(null);
  const tutRound = useRef(null);
  const closeTutorial = useCallback(() => {
    setTutorial(false);
    setTutDoneFor(tutRound.current);
    savePref("tutorialSeen", true);
  }, []);
  const skew = useRef(0);
  const since = useRef(0);
  const seenHeads = useRef(null);
  const bursts = useRef(null);
  const ladderEls = useRef({});
  const lastRound = useRef(null);
  const lastProduced = useRef(null);
  const now = useNow(250) + skew.current;

  useEffect(() => setEnabled(true), []);

  const closeShock = useCallback(() => setShock(null), []);
  const toast = useCallback((text, kind = "") => {
    const key = `${Date.now()}-${Math.random()}`;
    setToasts((t) => [...t.slice(-2), { key, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.key !== key)), 3200);
  }, []);

  // A newer build is deployed: reload between rounds; mid-round, just flag it.
  const [stale, setStale] = useState(false);
  const checkVersion = useCallback((r) => {
    // Only a NEWER server build triggers a reload, and at most once a minute,
    // so a page that is briefly ahead of the server can never loop.
    if (!r?.version || r.version <= GAME_VERSION) return;
    if (r.status === "live" || r.status === "spin") return setStale(true);
    let last = 0;
    try {
      last = Number(sessionStorage.getItem("ndtc:reloadAt") || 0);
    } catch {}
    if (Date.now() - last < 60_000) return setStale(true);
    try {
      sessionStorage.setItem("ndtc:reloadAt", String(Date.now()));
    } catch {}
    location.reload();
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
      if (r.selfCanceled) toast(`pulled your own ${side === "B" ? "offer" : "bid"} first — you can't trade with yourself`, "warn");
      if (r.canceled) toast(`${r.canceled} lots dropped — margin / order limit`, "warn");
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

  const roundNow = st?.round ?? cfg?.round;
  const statusNow = roundNow?.status;
  // the tutorial phase: round 1 dealt, wheel held until tutorialEndsAt
  const tutPhase = statusNow === "spin" && roundNow?.tutorialEndsAt > now;
  tutRound.current = tutPhase ? roundNow.id : null;
  useEffect(() => {
    if (!player || !st?.seat) return;
    if (tutPhase && tutDoneFor !== roundNow.id) setTutorial(true);
  }, [player, st?.seat, tutPhase, roundNow?.id, tutDoneFor]);
  useEffect(() => {
    if (tutorial && !tutPhase && (statusNow === "spin" || statusNow === "live") && !new URLSearchParams(location.search).has("tutorial")) {
      setTutorial(false);
      savePref("tutorialSeen", true);
    }
  }, [tutorial, tutPhase, statusNow]);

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
      {tutorial && <Tutorial onClose={closeTutorial} startsInMs={tutPhase ? roundNow.tutorialEndsAt - now : null} />}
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
  const hud = <Hud session={session} round={round} acct={status === "live" || status === "spin" ? acct : null} seat={st.seat} now={now} onRules={() => setRules(true)} />;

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
  if (tutPhase) {
    const left = Math.max(0, Math.ceil((round.tutorialEndsAt - now) / 1000));
    return (
      <div className="app">
        {hud}
        <div className="tutwait">
          <div className="tw-card">
            <i>ROUND 1</i>
            <h2>You're ready ✓</h2>
            <p>The wheel deals roles in</p>
            <b className="tw-clock">
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
            </b>
            <p className="tw-sub">Everyone's finishing the tutorial. Stay on this screen.</p>
            <button className="btn" onClick={() => setTutorial(true)}>
              ✈️ REPLAY THE TUTORIAL
            </button>
          </div>
        </div>
        {common}
      </div>
    );
  }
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
          <Lobby session={session} seat={st.seat} boards={st.boards} round={round} onTutorial={() => setTutorial(true)} />
        )}
        {common}
      </div>
    );
  }

  /* ── the live floor ── */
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
      <Floor
        round={round}
        acct={acct}
        market={st.market}
        boards={st.boards}
        seatId={st.seat.id}
        size={size}
        onSize={(n) => (setSize(n), savePref("size", n))}
        onOrder={order}
        onCancelLevel={cancelLevel}
        onCancelId={cancelId}
        onCancelAll={cancelAll}
        flash={flash}
        now={now}
        ladderEls={ladderEls}
        mTab={mTab}
        deskLocked={deskLocked}
      />
      <FinalCount endsAt={round.endsAt} now={now} />
      <ShockOverlay shock={shock} onDone={closeShock} lockSec={acct.role === "mm" ? MM_NEWS_LAG : 0} />
      {common}
    </div>
  );
}

/** The last ten seconds: a huge countdown over the floor (clicks pass through). */
function FinalCount({ endsAt, now }) {
  const left = Math.ceil((endsAt - now) / 1000);
  const last = useRef(null);
  useEffect(() => {
    if (left > 0 && left <= 10 && left !== last.current) {
      last.current = left;
      sfx.countdown();
    }
  }, [left]);
  if (!(left > 0 && left <= 10)) return null;
  return (
    <div className="final10" key={left}>
      <b>{left}</b>
      <small>{left <= 3 ? "LAST CALL" : "SECONDS TO THE BELL"}</small>
    </div>
  );
}
