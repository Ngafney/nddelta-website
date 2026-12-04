/**
 * /ndtceg/board — the projector. Giant chart, the wire, the three books'
 * touch, the role tables and the session table. No controls, sound on.
 */
import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { px, bare, mmss, clsx, useNow, useTween } from "../util.js";
import { sfx, unlock } from "../sfx.js";
import { Confetti, shake } from "../fx.jsx";
import SpotChart from "./SpotChart.jsx";
import { Headlines, ShockOverlay, Boards } from "./Live.jsx";
import { Logo, RoleArt } from "../art.jsx";
import { BOOKS, BOOK_ORDER, ROLES, ROLE_ORDER, GAME_VERSION } from "../../shared/rules.js";

export default function Board() {
  const [d, setD] = useState(null);
  const [shock, setShock] = useState(null);
  const seen = useRef(null);
  const roundId = useRef(null);
  const skew = useRef(0);
  const now = useNow(250) + skew.current;
  useEffect(() => {
    let stop = false;
    let t;
    const loop = async () => {
      try {
        const r = await api.get("board");
        skew.current = r.round.serverNow - Date.now();
        if (r.round.version && r.round.version > GAME_VERSION && r.round.status !== "live" && r.round.status !== "spin") {
          let last = 0;
          try {
            last = Number(sessionStorage.getItem("ndtc:reloadAt") || 0);
          } catch {}
          if (Date.now() - last > 60_000) {
            try {
              sessionStorage.setItem("ndtc:reloadAt", String(Date.now()));
            } catch {}
            location.reload();
          }
        }
        if (r.round.id !== roundId.current) {
          roundId.current = r.round.id;
          seen.current = null;
        }
        const heads = r.round.headlines ?? [];
        if (seen.current === null) seen.current = new Set(heads.map((h) => h.id));
        else {
          const fresh = heads.filter((h) => !seen.current.has(h.id));
          fresh.forEach((h) => seen.current.add(h.id));
          const h = fresh[fresh.length - 1];
          if (h) {
            setShock(h);
            h.unlockNeg ? sfx.negative() : sfx.shock(h.dir, h.sev);
            shake(h.sev);
          }
        }
        setD(r);
      } catch {}
      if (!stop) t = setTimeout(loop, 700);
    };
    loop();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, []);
  const round = d?.round;
  const session = d?.session;
  const status = round?.status ?? "idle";
  const spotT = useTween(round?.spotC ?? 0, 500);
  const url = `${location.host}/ndtceg`;

  return (
    <div className={clsx("app board", round?.neg && "negmode")} onClick={unlock}>
      <header className="bd-head">
        <Logo size={56} />
        <div className="bd-title">
          <b>NDTC · CRUDE</b>
          <small>{session?.name}</small>
        </div>
        <div className="bd-round">
          ROUND <b>{round?.no ?? session?.roundNo ?? 0}</b>/{session?.rounds ?? "—"}
        </div>
        <div className="bd-status">{round?.phase ?? "WAITING"}</div>
        {status === "live" && <div className={clsx("bd-timer", (round.endsAt - now) / 1000 < 30 && "hot")}>{mmss((round.endsAt - now) / 1000)}</div>}
        {round?.spotC != null && status !== "lobby" && (
          <div className={clsx("bd-spot", round.spotC >= round.s0 ? "up" : "down", round.spotC < 0 && "below")}>
            <i>SPOT</i>
            <b>{`${spotT < 0 ? "−" : ""}$${Math.abs(spotT / 100).toFixed(2)}`}</b>
          </div>
        )}
        <div className="bd-join">
          JOIN <b>{url}</b>
        </div>
      </header>

      {(status === "lobby" || status === "idle" || !round?.id) && (
        <div className="bd-lobby">
          <h1 className="title-glow">{session ? `ROUND ${(session.roundNo ?? 0) + 1} DEALS SOON` : "STAND BY"}</h1>
          <p className="kicker">
            Go to <b>{url}</b> · {session?.players ?? 0} traders · {session?.seats ?? 0} seats
          </p>
          <div className="bd-roles">
            {ROLE_ORDER.map((r) => (
              <div key={r} className="bd-role" style={{ "--rc": ROLES[r].color }}>
                <RoleArt role={r} size={180} />
                <b>{ROLES[r].name}</b>
                <small>{ROLES[r].tagline}</small>
              </div>
            ))}
          </div>
          {d?.boards && <Boards boards={d.boards} initialTab="overall" big limit={15} fixed />}
        </div>
      )}

      {status === "spin" && (
        <div className="bd-spin">
          <h1 className="title-glow">{now < (round.tutorialEndsAt ?? 0) ? "✈️ TUTORIAL ON YOUR SCREEN — ROLES DEALT IN" : now < (round.spinEndsAt ?? round.liveAt) ? "DEALING ROLES" : "READ YOUR ROLE — PIT OPENS IN"}</h1>
          <div className="bd-roles">
            {ROLE_ORDER.map((r) => (
              <div key={r} className="bd-role spinning" style={{ "--rc": ROLES[r].color }}>
                <RoleArt role={r} size={200} />
                <b>{ROLES[r].name}</b>
                <em>{d.boards.byRole[r]?.length ?? 0} seats</em>
              </div>
            ))}
          </div>
          <div className="bd-count">
            {now < (round.tutorialEndsAt ?? 0)
              ? (() => {
                  const l = Math.ceil((round.tutorialEndsAt - now) / 1000);
                  return `${Math.floor(l / 60)}:${String(l % 60).padStart(2, "0")}`;
                })()
              : Math.max(0, Math.ceil((round.liveAt - now) / 1000))}
          </div>
        </div>
      )}

      {status === "live" && (
        <div className="bd-live">
          <div className="bd-main">
            <SpotChart round={round} height={Math.max(320, Math.round(innerHeight * 0.48))} big />
            <div className="bd-books">
              {BOOK_ORDER.map((k) => {
                const m = d.market[k];
                return (
                  <div key={k} className="bd-book" style={{ "--book": BOOKS[k].color }}>
                    <b>{BOOKS[k].name}</b>
                    <span className="q">
                      <em className="b">{bare(m.bestBid)}</em> / <em className="a">{bare(m.bestAsk)}</em>
                    </span>
                    <small>
                      last {bare(m.last)} · vol {m.volume} {k !== "fut" && round.theo ? `· theo ${bare(round.theo[k])}` : ""}
                    </small>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="bd-side">
            <Headlines round={round} compact />
          </div>
          <div className="bd-boards">
            {ROLE_ORDER.map((r) => (
              <Boards key={r} boards={d.boards} initialTab={r} limit={6} fixed />
            ))}
          </div>
        </div>
      )}

      {status === "settled" && (
        <div className="bd-settled">
          <div className="settle big">
            <i>ROUND {round.no} SETTLED AT</i>
            <b className={round.settleS < 0 ? "below" : round.settleS > round.s0 ? "up" : "down"}>{px(round.settleS)}</b>
            <em>
              {round.scenario?.name} · opened {px(round.s0)}
            </em>
          </div>
          <SpotChart round={round} height={260} big />
          <div className="bd-boards">
            {ROLE_ORDER.map((r) => (
              <Boards key={r} boards={d.boards} initialTab={r} limit={6} fixed />
            ))}
            <Boards boards={d.boards} initialTab="overall" limit={10} fixed />
          </div>
          <Confetti fire={round.id} />
        </div>
      )}

      {status === "final" && (
        <div className="bd-lobby">
          <h1 className="title-glow">{session?.name} · FINAL STANDINGS</h1>
          <div className="podium">
            {[1, 0, 2].map((i) =>
              d.boards.overall[i] ? (
                <div key={i} className={clsx("pod", `p${i + 1}`)}>
                  <span className="medal">{["🥇", "🥈", "🥉"][i]}</span>
                  <b>{d.boards.overall[i].name}</b>
                  <em>{d.boards.overall[i].points} pts</em>
                  <div className="block">{i + 1}</div>
                </div>
              ) : null
            )}
          </div>
          <Boards boards={d.boards} initialTab="overall" big limit={20} fixed />
          <Confetti fire={session?.id} count={320} />
        </div>
      )}
      <ShockOverlay shock={shock} onDone={() => setShock(null)} />
    </div>
  );
}
