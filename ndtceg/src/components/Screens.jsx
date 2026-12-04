/**
 * The full-screen moments: the gate, the seat picker, the lobby, the role
 * slot machine, the round results and the final podium.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { px, bare, money, clsx, md } from "../util.js";
import { sfx } from "../sfx.js";
import { Confetti, Roll } from "../fx.jsx";
import { RoleArt, Logo, Pumpjack, Terminal, Radar } from "../art.jsx";
import { ROLES, ROLE_ORDER, RULES_TEXT, STARTING_VALUE_C } from "../../shared/rules.js";
import { Boards } from "./Live.jsx";

export function Gate({ session, onJoin, busy, err }) {
  const [name, setName] = useState("");
  return (
    <div className="screen gate">
      <div className="gate-bg">
        <span className="orb o1" />
        <span className="orb o2" />
        <span className="orb o3" />
      </div>
      <div className="gate-card">
        <Logo size={88} />
        <h1 className="title-glow">
          NDTC <span>CRUDE</span>
        </h1>
        <p className="kicker">Notre Dame Trading Competition · electronic game</p>
        <div className="gate-roles">
          <div style={{ "--rc": ROLES.producer.color }}>
            <Pumpjack size={96} />
            <b>OPERATOR</b>
          </div>
          <div style={{ "--rc": ROLES.mm.color }}>
            <Terminal size={96} />
            <b>MARKET MAKER</b>
          </div>
          <div style={{ "--rc": ROLES.analyst.color }}>
            <Radar size={96} />
            <b>ANALYST</b>
          </div>
        </div>
        {session ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onJoin(name);
            }}
          >
            <input autoFocus maxLength={18} placeholder="your name" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn big go" disabled={busy || name.trim().length < 2}>
              {busy ? "…" : "ENTER THE PIT ▶"}
            </button>
            {err && <div className="err">{err}</div>}
            <small className="muted">
              {session.name} · {session.rounds} rounds · {session.seatSize > 1 ? `teams of up to ${session.seatSize}` : "individuals"} · {session.players} joined
            </small>
          </form>
        ) : (
          <div className="waiting">
            <div className="spinner" />
            Waiting for the host to open a session…
          </div>
        )}
      </div>
    </div>
  );
}

export function SeatPicker({ session, onCreate, onJoin, busy, err }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  return (
    <div className="screen seatpick">
      <div className="gate-card">
        <h2 className="title-glow">FORM YOUR DESK</h2>
        <p className="muted">Teams of up to {session.seatSize} share one account and one role each round.</p>
        <div className="seat-grid">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onCreate(name);
            }}
          >
            <b>NEW TEAM</b>
            <input maxLength={20} placeholder="team name" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn go" disabled={busy || name.trim().length < 2}>
              CREATE
            </button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onJoin(code);
            }}
          >
            <b>JOIN WITH CODE</b>
            <input maxLength={4} placeholder="ABCD" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="code" />
            <button className="btn" disabled={busy || code.length < 4}>
              JOIN
            </button>
          </form>
        </div>
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  );
}

export function Lobby({ session, seat, boards, round, onTutorial }) {
  const next = (session?.roundNo ?? 0) + 1;
  return (
    <div className="screen lobby">
      <div className="lobby-hero">
        <h2 className="title-glow">ROUND {next} OF {session.rounds}</h2>
        <p className="kicker">{round?.status === "settled" ? "Catch your breath — the next deal is coming." : "Waiting for the host to deal the roles…"}</p>
        {seat && (
          <div className="seatcard">
            <b>{seat.name}</b>
            {session.seatSize > 1 && (
              <span>
                code <code>{seat.code}</code> · {seat.members.join(", ")}
              </span>
            )}
            <span>{seat.total} pts banked</span>
          </div>
        )}
        {onTutorial && (
          <div className="tut-open">
            <button className="btn go" onClick={onTutorial}>
              ✈️ WATCH THE 1-MIN TUTORIAL
            </button>
          </div>
        )}
      </div>
      <div className="role-cards">
        {ROLE_ORDER.map((r) => (
          <RoleCard key={r} role={r} />
        ))}
      </div>
      <div className="lobby-boards">
        <Boards boards={boards} mySeat={seat?.id} initialTab="overall" />
      </div>
    </div>
  );
}

export function RoleCard({ role, big = false, acct = null, round = null }) {
  const r = ROLES[role];
  return (
    <div className={clsx("rolecard", big && "big")} style={{ "--rc": r.color, "--ra": r.accent }}>
      <div className="rc-art">
        <RoleArt role={role} size={big ? 200 : 130} />
      </div>
      <h3>{r.name}</h3>
      <i>{r.title}</i>
      <p className="tag">“{r.tagline}”</p>
      <div className="rc-row">
        <b>GOAL</b>
        <span>{r.goal}</span>
      </div>
      <div className="rc-row">
        <b>EDGE</b>
        <span>{r.edge}</span>
      </div>
      <div className="rc-row">
        <b>SCORE</b>
        <span>{r.score}</span>
      </div>
      {big && acct && (
        <div className="kit">
          <span>
            Start: <b>{money(acct.startC)}</b>
          </span>
          {acct.pos.phys ? (
            <span>
              🛢️ <b>{(acct.pos.phys * 100).toLocaleString()} bbl</b> {acct.role === "producer" ? "in the tank, ~10,000 coming by truck" : `@ ${bare(round?.s0)}`}
            </span>
          ) : null}
          <span>
            Cash <b>{money(acct.cashC)}</b>
          </span>
          {acct.creditC ? (
            <span>
              Credit <b>{money(acct.creditC)}</b>
            </span>
          ) : null}
        </div>
      )}
      {big && (
        <ul className="tips">
          {r.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The slot machine. A reel of role cards spins and slows to land on yours,
 * timed to finish a beat before the pit opens.
 */
/**
 * `spinMs`: how long the reel turns. Then the role card holds: until
 * `openAt` (the deal — everyone reads together, with a countdown), or, for a
 * seat dealt in mid-round, until they hit START TRADING (or 15 s pass).
 */
export function Spin({ role, spinMs, openAt = null, readMs = 15000, now = Date.now(), onDone, acct, round }) {
  const reel = useMemo(() => {
    const seq = [];
    const n = 34;
    // a shuffled cycle, so neighbours always differ and every role flashes past
    let prev = null;
    for (let i = 0; i < n; i++) {
      const opts = ROLE_ORDER.filter((r) => r !== prev && !(i === n - 1 && r === role));
      prev = opts[(i * 7 + (i >> 1)) % opts.length];
      seq.push(prev);
    }
    seq.push(role);
    seq.push(ROLE_ORDER[(ROLE_ORDER.indexOf(role) + 1) % 3]);
    return seq;
  }, [role]);
  const [phase, setPhase] = useState("spin");
  const [y, setY] = useState(0);
  const CARD = 132;
  const dur = Math.max(1800, spinMs);
  useEffect(() => {
    const target = (reel.length - 2) * CARD;
    const raf = requestAnimationFrame(() => setY(target));
    // ticks that slow down with the reel
    const timers = [];
    let t = 0;
    let k = 0;
    while (t < dur - 120) {
      const prog = t / dur;
      timers.push(setTimeout(() => sfx.spinTick(k % 6), t));
      t += 40 + Math.pow(prog, 2.4) * 420;
      k++;
    }
    timers.push(
      setTimeout(() => {
        setPhase("landed");
        sfx.land();
      }, dur)
    );
    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const r = ROLES[role];
  return (
    <div className={clsx("screen spin", phase)} style={{ "--rc": r.color, "--ra": r.accent }}>
      <div className="rays" />
      <h2 className="title-glow">{phase === "spin" ? "DEALING ROLES…" : "YOU ARE THE"}</h2>
      {phase === "spin" ? (
        <div className="slot">
          <div className="slot-window">
            <div className="slot-reel" style={{ transform: `translateY(${-y + CARD}px)`, transition: `transform ${dur}ms cubic-bezier(0.12, 0.72, 0.14, 1)` }}>
              {reel.map((rk, i) => (
                <div key={i} className="slot-card" style={{ "--rc": ROLES[rk].color, height: CARD }}>
                  <RoleArt role={rk} size={110} live={false} />
                  <b>{ROLES[rk].name}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="slot-glass" />
          <div className="slot-pointer l">▶</div>
          <div className="slot-pointer r">◀</div>
        </div>
      ) : (
        <div className="landed-card">
          <RoleCard role={role} big acct={acct} round={round} />
        </div>
      )}
      {phase === "landed" && (
        <div className="reveal-bar">
          {openAt ? (
            <>
              <div className="rb-text">
                Read your role · the pit opens in <b>{Math.max(0, Math.ceil((openAt - now) / 1000))}s</b>
              </div>
              <div className="rb-track">
                <i style={{ width: `${Math.max(0, Math.min(100, ((openAt - now) / Math.max(1000, readMs)) * 100))}%` }} />
              </div>
            </>
          ) : (
            <button className="btn big go" onClick={onDone}>
              START TRADING ▶
            </button>
          )}
        </div>
      )}
      {phase === "landed" && <Confetti fire={role} count={160} />}
    </div>
  );
}

export function Results({ round, acct, seat, boards, session }) {
  const row = useMemo(() => Object.values(boards?.byRole ?? {}).flat().find((r) => r.seatId === seat?.id), [boards, seat]);
  const fired = useRef(false);
  const [boom, setBoom] = useState(null);
  useEffect(() => {
    if (fired.current || !row) return;
    fired.current = true;
    sfx.bell();
    if (row.points >= 70) setTimeout(() => setBoom(Date.now()), 700);
  }, [row]);
  const S = round.settleS;
  const role = acct ? ROLES[acct.role] : null;
  return (
    <div className="screen results">
      <Confetti fire={boom} />
      <div className="res-top">
        <div className="settle">
          <i>SETTLED AT</i>
          <b className={S < 0 ? "below" : S > round.s0 ? "up" : "down"}>{px(S)}</b>
          <em>
            opened {px(round.s0)} · {round.scenario?.name ?? ""}
          </em>
          {round.scenario?.blurb && <small>“{round.scenario.blurb}”</small>}
        </div>
        {acct && row && (
          <div className="myres" style={{ "--rc": role.color, "--ra": role.accent }}>
            <RoleArt role={acct.role} size={110} />
            <div>
              <i>{role.name}</i>
              <div className="pts-earned">
                +<Roll value={row.points} ms={1400} fmt={(v) => String(v)} />
                <small>pts</small>
              </div>
              <span>
                #{row.rank} of {row.of} in role · score {money(row.scoreC, { sign: true })}
              </span>
              <div className="score-line">
                {acct.role !== "producer" && (
                  <span>
                    P&amp;L <b className={acct.pnlC >= 0 ? "up" : "down"}>{money(acct.pnlC, { sign: true })}</b>
                  </span>
                )}
                {acct.role === "producer" ? (
                  <span>
                    execution <b className={(acct.producer?.execC ?? 0) >= 0 ? "up" : "down"}>{money(acct.producer?.execC ?? 0, { sign: true })}</b> · band <b className={acct.riskC ? "down" : "up"}>{acct.riskC ? `−${money(acct.riskC)}` : "$0"}</b> · in band {acct.producer?.inBandPct ?? 0}%
                  </span>
                ) : (
                  <span>
                    {acct.role === "mm" ? "rebates" : "bonus"} <b className="up">+{money(acct.bonusC)}</b>
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="res-boards">
        {ROLE_ORDER.map((r) => (
          <Boards key={r} boards={boards} mySeat={seat?.id} initialTab={r} limit={10} fixed />
        ))}
        <Boards boards={boards} mySeat={seat?.id} initialTab="overall" limit={10} fixed />
      </div>
      <p className="muted center">
        Round {round.no} of {session.rounds} complete · waiting for the host
      </p>
    </div>
  );
}

export function Final({ boards, seat, session }) {
  const top = boards?.overall?.slice(0, 3) ?? [];
  const [fire, setFire] = useState(null);
  useEffect(() => {
    setFire(Date.now());
    sfx.bell();
    const t = setInterval(() => setFire(Date.now()), 6000);
    return () => clearInterval(t);
  }, []);
  const mine = boards?.overall?.find((r) => r.seatId === seat?.id);
  return (
    <div className="screen final">
      <Confetti fire={fire} count={300} />
      <h1 className="title-glow">{session?.name} · FINAL</h1>
      <div className="podium">
        {[1, 0, 2].map((i) =>
          top[i] ? (
            <div key={i} className={clsx("pod", `p${i + 1}`)}>
              <span className="medal">{["🥇", "🥈", "🥉"][i]}</span>
              <b>{top[i].name}</b>
              <em>{top[i].points} pts</em>
              <div className="block">{i + 1}</div>
            </div>
          ) : null
        )}
      </div>
      {mine && (
        <p className="kicker">
          You finished #{mine.place} with {mine.points} points
        </p>
      )}
      <div className="final-board">
        <Boards boards={boards} mySeat={seat?.id} initialTab="overall" limit={40} fixed />
      </div>
    </div>
  );
}

export function Rules({ onClose }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h2>HOW IT WORKS</h2>
        {md(RULES_TEXT).map((l) => (
          <p key={l.i}>{l.parts.map((p) => (p.b ? <b key={p.j}>{p.b}</b> : <span key={p.j}>{p.t}</span>))}</p>
        ))}
        <p className="muted">Every role starts worth {money(STARTING_VALUE_C)}.</p>
        <button className="btn" onClick={onClose}>
          GOT IT
        </button>
      </div>
    </div>
  );
}
