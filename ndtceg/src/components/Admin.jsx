/**
 * /ndtceg/admin — the control room. Open a session, deal rounds, fire shocks,
 * flip negative prices on, tune the bots, and watch the future the players
 * can't see (the full path and every shock still to come).
 */
import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { px, bare, money, mmss, clsx, useNow } from "../util.js";
import SpotChart from "./SpotChart.jsx";
import { Boards } from "./Live.jsx";
import { ROLES, ROLE_ORDER, DEFAULTS } from "../../shared/rules.js";

const TOKEN_KEY = "ndtcAdmin";

const PRESETS = [
  { label: "▲ +$5 Supply scare", jump: 5, head: "Pipeline outage shuts 600k bbl/day", sub: "Operators declare force majeure.", sev: 1, cat: "supply" },
  { label: "▼ −$5 Inventory build", jump: -5, head: "Surprise inventory build of 9M barrels", sub: "Tanks are filling faster than expected.", sev: 1, cat: "demand" },
  { label: "▲ +$15 Cartel cut", jump: 15, head: "OPAX+ SLASHES OUTPUT BY 3M BBL/DAY", sub: "The deepest cut in the cartel's history.", sev: 2, cat: "cartel" },
  { label: "▼ −$15 Demand shock", jump: -15, head: "GLOBAL GROWTH FORECASTS SLASHED", sub: "Factories idle across three continents.", sev: 2, cat: "demand" },
  { label: "▲ +$30 WAR", jump: 30, head: "WAR: VALDORIA BLOCKADES THE KESSRA STRAIT", sub: "Seventeen million barrels a day trapped.", sev: 3, cat: "war" },
  { label: "▼ −$30 PANDEMIC", jump: -30, head: "PANDEMIC: WORLD ENTERS LOCKDOWN", sub: "Jet fuel demand collapses 90%.", sev: 3, cat: "pandemic" },
  { label: "☠ Crash to −$30", to: -30, head: "NO STORAGE LEFT — LONGS DUMP AT ANY PRICE", sub: "Holders pay buyers to take barrels away.", sev: 3, cat: "negative", needsNeg: true },
];

export default function Admin() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [pw, setPw] = useState("");
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState(null);
  const [scen, setScen] = useState("");
  const [custom, setCustom] = useState({ jump: 8, head: "", sub: "", glide: 4, sev: 2 });
  const now = useNow(300);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const r = await api.get("admin/inspect", { token });
      setD(r);
      setForm((f) => f ?? formFrom(r.session));
    } catch (e) {
      if (e.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
      } else setMsg(e.message);
    }
  }, [token]);
  useEffect(() => {
    load();
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (route, body = {}, ok) => {
    try {
      const r = await api.post(route, { token, ...body });
      setMsg(ok ?? `✓ ${route}`);
      load();
      return r;
    } catch (e) {
      setMsg(`✗ ${e.message}`);
    }
  };

  if (!token) {
    return (
      <div className="app admin">
        <form
          className="gate-card"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await api.post("admin/auth", { password: pw });
              localStorage.setItem(TOKEN_KEY, r.token);
              setToken(r.token);
            } catch (er) {
              setMsg(er.message);
            }
          }}
        >
          <h2 className="title-glow">CONTROL ROOM</h2>
          <input type="password" placeholder="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          <button className="btn go">ENTER</button>
          {msg && <div className="err">{msg}</div>}
        </form>
      </div>
    );
  }

  const round = d?.round;
  const status = round?.status ?? "idle";
  const ss = d?.session;
  const w = d?.world;
  const t = round?.t ?? 0;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setMix = (k, v) => setForm((f) => ({ ...f, mix: { ...f.mix, [k]: v } }));
  const setBot = (k, v) => setForm((f) => ({ ...f, bots: { ...f.bots, [k]: v } }));

  return (
    <div className="app admin">
      <header className="adm-head">
        <b>NDTC · CRUDE — CONTROL ROOM</b>
        <span className={clsx("pill", status)}>{round?.phase ?? "NO SESSION"}</span>
        {ss && (
          <span>
            {ss.name} · round {round?.no ?? ss.roundNo}/{ss.rounds} · {ss.players} players · {ss.seats} seats
          </span>
        )}
        {!d?.persistent && <span className="pill warn">⚠ storage not persistent</span>}
        <a href="./board" target="_blank" rel="noreferrer" className="chip">
          OPEN BOARD ↗
        </a>
        <a href="./" target="_blank" rel="noreferrer" className="chip">
          PLAYER VIEW ↗
        </a>
        <button className="chip" onClick={() => (localStorage.removeItem(TOKEN_KEY), setToken(null))}>
          LOG OUT
        </button>
      </header>
      {msg && (
        <div className="adm-msg" onClick={() => setMsg(null)}>
          {msg}
        </div>
      )}

      <div className="adm-grid">
        {/* ── round control ── */}
        <section className="panel">
          <div className="panel-title">
            <span>🎛 ROUND CONTROL</span>
          </div>
          {!ss && <p className="muted">No session. Configure one below and open it.</p>}
          {ss && (
            <>
              <div className="adm-row">
                <select value={scen} onChange={(e) => setScen(e.target.value)}>
                  <option value="">scenario: session default ({ss.scenario})</option>
                  <option value="random">random — all 5 scenarios before any repeat</option>
                  {d.scenarios.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name} — {s.blurb}
                    </option>
                  ))}
                </select>
                <button className="btn go" disabled={!(status === "lobby" || status === "settled")} onClick={() => act("admin/deal", { scenario: scen || undefined, extra: ss.roundNo >= ss.rounds }, "dealt — wheel spinning")}>
                  🎰 DEAL ROUND {(ss.roundNo ?? 0) + 1}
                </button>
              </div>
              <div className="adm-row">
                <button className="btn red" disabled={!(status === "live" || status === "spin")} onClick={() => confirm(status === "spin" ? "Abort this deal?" : "Settle the round NOW at current spot?") && act("admin/end")}>
                  {status === "spin" ? "ABORT DEAL" : "⏹ END ROUND NOW"}
                </button>
                <button className="btn" disabled={status !== "settled"} onClick={() => act("admin/lobby", { final: false }, "back to lobby")}>
                  ↩ LOBBY
                </button>
                <button className="btn" disabled={status !== "settled"} onClick={() => confirm("Close the session and show the final podium?") && act("admin/lobby", { final: true })}>
                  🏁 FINISH SESSION
                </button>
                <button className="btn" disabled={status !== "final"} onClick={() => act("admin/reopen")}>
                  REOPEN
                </button>
              </div>
              {status === "live" && (
                <div className="adm-live">
                  <b>{mmss((round.endsAt - now) / 1000)}</b> left · spot <b>{px(round.spotC)}</b> · settles at <b className="secret">{px(w?.S)}</b> ({w?.scenarioName})
                </div>
              )}
            </>
          )}
        </section>

        {/* ── the future ── */}
        <section className="panel wide">
          <div className="panel-title">
            <span>🔮 THE FUTURE (host only)</span>
            <em>{w ? `${w.scenarioName} · K ${bare(round.K, 0)} · opens ${px(w.s0)} · settles ${px(w.S)}` : "no round"}</em>
          </div>
          {w && round && <SpotChart round={{ ...round, spotHist: w.path, neg: round.neg || w.path.some((p) => p < 0) }} path={w.path} shocks={w.shocks.map((s) => ({ ...s, dir: (s.jumpC ?? s.targetC ?? 0) > 0 ? 1 : -1 }))} height={200} />}
          {w && (
            <div className="shocklist">
              {w.shocks.map((s) => (
                <div key={s.id} className={clsx("sh", s.t <= t && "done", s.unlockNeg && "neg")}>
                  <em>{mmss(s.t)}</em>
                  <b>{s.head}</b>
                  <span>{s.targetC != null ? `→ ${px(s.targetC)}` : px(s.jumpC, { sign: true })}</span>
                  <i>{s.t > t ? `in ${mmss(s.t - t)}` : "✓"}</i>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ── live shocks ── */}
        <section className="panel">
          <div className="panel-title">
            <span>⚡ FIRE A SHOCK</span>
          </div>
          <div className="presets">
            {PRESETS.map((p) => (
              <button key={p.label} className={clsx("btn small", p.jump > 0 ? "buy" : "sell")} disabled={status !== "live" || (p.needsNeg && !round.neg)} onClick={() => act("admin/shock", p, `fired: ${p.head}`)}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="custom">
            <input placeholder="headline" value={custom.head} onChange={(e) => setCustom({ ...custom, head: e.target.value })} />
            <input placeholder="sub-line (optional)" value={custom.sub} onChange={(e) => setCustom({ ...custom, sub: e.target.value })} />
            <label>
              jump $ <input type="number" value={custom.jump} onChange={(e) => setCustom({ ...custom, jump: e.target.value })} />
            </label>
            <label>
              glide s <input type="number" value={custom.glide} onChange={(e) => setCustom({ ...custom, glide: e.target.value })} />
            </label>
            <label>
              severity <input type="number" min="1" max="3" value={custom.sev} onChange={(e) => setCustom({ ...custom, sev: e.target.value })} />
            </label>
            <button className="btn" disabled={status !== "live"} onClick={() => act("admin/shock", custom, "custom shock fired")}>
              FIRE CUSTOM
            </button>
          </div>
          <button className="btn red full" disabled={status !== "live" || round?.neg} onClick={() => confirm("Enable negative prices for the rest of this round?") && act("admin/negative", {}, "negative prices enabled")}>
            ☠ ENABLE NEGATIVE PRICES
          </button>
        </section>

        {/* ── standings ── */}
        <section className="panel">
          <Boards boards={d?.boards} initialTab="overall" limit={30} />
        </section>

        {/* ── seats ── */}
        <section className="panel">
          <div className="panel-title">
            <span>🪑 SEATS ({d?.seats?.length ?? 0})</span>
            <em>{d?.audit?.length ? `⚠ ${d.audit.join("; ")}` : "audit clean"}</em>
          </div>
          <div className="adm-row">
            <button className="btn small go" disabled={!ss} onClick={() => act("admin/sims", { count: 8 }, "8 test teams joined — they'll be dealt in like everyone")}>
              🤖 ADD 8 TEST TEAMS
            </button>
            <button className="btn small" disabled={!d?.sims} onClick={() => act("admin/sims", { count: 0 }, "test teams removed")}>
              REMOVE TEST TEAMS ({d?.sims ?? 0})
            </button>
          </div>
          <div className="seatlist">
            {d?.seats?.map((s) => (
              <div key={s.id} className="seatrow">
                <b>{s.name}</b>
                {s.role && <span style={{ color: ROLES[s.role].color }}>{ROLES[s.role].name}</span>}
                <small>
                  {s.members.join(", ")} {ss?.seatSize > 1 ? `· ${s.code}` : ""}
                </small>
                <em>{Object.values(s.points).reduce((a, b) => a + b, 0)} pts</em>
              </div>
            ))}
          </div>
          <details>
            <summary>players ({d?.players?.length ?? 0}) — kick</summary>
            {d?.players?.map((p) => (
              <div key={p.id} className="seatrow">
                {p.name} <small>{p.seat}</small>
                <button className="chip red" onClick={() => confirm(`Kick ${p.name}?`) && act("admin/kick", { playerId: p.id })}>
                  kick
                </button>
              </div>
            ))}
          </details>
        </section>

        {/* ── session settings ── */}
        {form && (
          <section className="panel wide">
            <div className="panel-title">
              <span>⚙️ SESSION</span>
              <em>Open a new session (wipes points) or apply settings to this one</em>
            </div>
            <div className="formgrid">
              <label>
                name <input value={form.name} onChange={(e) => set("name", e.target.value)} />
              </label>
              <label>
                rounds <input type="number" value={form.rounds} onChange={(e) => set("rounds", e.target.value)} />
              </label>
              <label>
                seat size (1 = individuals) <input type="number" min="1" max="4" value={form.seatSize} onChange={(e) => set("seatSize", e.target.value)} />
              </label>
              <label>
                round length (s) <input type="number" value={form.roundSeconds} onChange={(e) => set("roundSeconds", e.target.value)} />
              </label>
              <label>
                spin (s) <input type="number" value={form.spinSeconds} onChange={(e) => set("spinSeconds", e.target.value)} />
              </label>
              <label>
                role read time (s) <input type="number" value={form.revealSeconds} onChange={(e) => set("revealSeconds", e.target.value)} />
              </label>
              <label title="When you deal round 1, every screen plays the tutorial for this long, then the wheel spins. 0 = skip.">
                tutorial before round 1 (s) <input type="number" value={form.tutorialSeconds} onChange={(e) => set("tutorialSeconds", e.target.value)} />
              </label>
              <label>
                default scenario
                <select value={form.scenario} onChange={(e) => set("scenario", e.target.value)}>
                  <option value="random">random — all 5 scenarios before any repeat</option>
                  {d?.scenarios?.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                implied 1-sd move ($/round) <input type="number" value={form.impliedSd} onChange={(e) => set("impliedSd", e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={form.showTheo} onChange={(e) => set("showTheo", e.target.checked)} /> show option theo
              </label>
              <label className="check">
                <input type="checkbox" checked={form.lateEntry} onChange={(e) => set("lateEntry", e.target.checked)} /> late entry mid-round
              </label>
              {ROLE_ORDER.map((r) => (
                <label key={r}>
                  mix: {ROLES[r].name.toLowerCase()} <input type="number" min="0" max="10" value={form.mix[r]} onChange={(e) => setMix(r, e.target.value)} />
                </label>
              ))}
              {[
                ["makers", "house makers (0–6)"],
                ["makerEverySec", "maker refresh (s)"],
                ["makerLagSec", "maker lag (s)"],
                ["takers", "flow desks (0–6)"],
                ["takerEverySec", "flow every (s)"],
                ["takerMaxLots", "flow max lots"],
              ].map(([k, label]) => (
                <label key={k}>
                  {label} <input type="number" value={form.bots[k]} onChange={(e) => setBot(k, e.target.value)} />
                </label>
              ))}
            </div>
            <div className="adm-row">
              <button className="btn go" onClick={() => confirm("Open a NEW session? Points reset.") && act("admin/session", { ...form, keepPlayers: true }, "new session open (players kept)")}>
                🆕 NEW SESSION (keep players)
              </button>
              <button className="btn" onClick={() => confirm("Open a NEW session and clear everyone?") && act("admin/session", form, "new session open")}>
                NEW SESSION (empty)
              </button>
              <button className="btn" disabled={!ss} onClick={() => act("admin/settings", form, "settings applied")}>
                APPLY TO CURRENT
              </button>
              <button className="btn red" onClick={() => confirm("Wipe everything?") && act("admin/reset", {}, "wiped").then(() => setForm(formFrom(null)))}>
                RESET ALL
              </button>
            </div>
            <div className="adm-row">
              <input type="password" placeholder="new admin password" id="newpw" />
              <button
                className="btn small"
                onClick={async () => {
                  const v = document.getElementById("newpw").value;
                  const r = await act("admin/password", { password: v }, "password changed");
                  if (r?.token) {
                    localStorage.setItem(TOKEN_KEY, r.token);
                    setToken(r.token);
                  }
                }}
              >
                CHANGE PASSWORD
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function formFrom(ss) {
  const b = ss ?? {};
  return {
    name: b.name ?? DEFAULTS.sessionName,
    rounds: b.rounds ?? DEFAULTS.rounds,
    seatSize: b.seatSize ?? DEFAULTS.seatSize,
    roundSeconds: b.roundSeconds ?? DEFAULTS.roundSeconds,
    spinSeconds: b.spinSeconds ?? DEFAULTS.spinSeconds,
    revealSeconds: b.revealSeconds ?? DEFAULTS.revealSeconds,
    tutorialSeconds: b.tutorialSeconds ?? DEFAULTS.tutorialSeconds,
    scenario: b.scenario ?? DEFAULTS.scenario,
    impliedSd: (b.impliedSdC ?? DEFAULTS.impliedSdC) / 100,
    showTheo: b.showTheo ?? DEFAULTS.showTheo,
    lateEntry: b.lateEntry ?? DEFAULTS.lateEntry,
    mix: { ...(b.mix ?? DEFAULTS.mix) },
    bots: { ...(b.bots ?? DEFAULTS.bots) },
  };
}
