import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, loadAdmin, saveAdmin } from "./api.js";
import { money, secsLeft, clock, ago, cx } from "./util.js";
import { useToasts, Toasts } from "./App.jsx";

const DRAW_TYPES = [
  ["d6x2", "Sum of 2 dice"],
  ["d6x10", "Sum of 10 dice"],
  ["u100", "Number from 1 to 100"],
  ["coins20", "Heads in 20 coin flips"],
  ["cards3", "Sum of 3 cards"],
];

export default function Admin() {
  const [token, setToken] = useState(loadAdmin);
  const [view, setView] = useState(null);
  const [health, setHealth] = useState(null);
  const [offline, setOffline] = useState(false);
  const [toasts, toast] = useToasts();
  const skew = useRef(0);
  const [, setTick] = useState(0);

  const apply = useCallback((v) => {
    if (!v?.room) return;
    skew.current = v.now - Date.now();
    setView(v);
  }, []);

  const logout = useCallback(() => {
    saveAdmin(null);
    setToken(null);
    setView(null);
  }, []);

  useEffect(() => {
    api.get("health").then(setHealth, () => {});
  }, []);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    let busy = false;
    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const v = await api.post("admin/state", { token });
        if (alive) {
          setOffline(false);
          apply(v);
        }
      } catch (e) {
        if (!alive) return;
        if (e.status === 401) logout();
        else setOffline(true);
      } finally {
        busy = false;
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    const clockId = setInterval(() => setTick((t) => t + 1), 250);
    return () => {
      alive = false;
      clearInterval(id);
      clearInterval(clockId);
    };
  }, [token, apply, logout]);

  const run = useCallback(
    async (route, body = {}, okText) => {
      try {
        const v = await api.post(`admin/${route}`, { ...body, token });
        apply(v);
        if (okText) toast(okText, "good");
        return v;
      } catch (e) {
        if (e.status === 401) logout();
        toast(e.message, "bad");
        return null;
      }
    },
    [token, apply, toast, logout]
  );

  if (!token) {
    return (
      <>
        <Login
          onToken={(t) => {
            saveAdmin(t);
            setToken(t);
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
        <p className="dim">{offline ? "Can't reach the server. Retrying…" : "Loading the control room…"}</p>
      </div>
    );
  }
  const now = Date.now() + skew.current;
  const online = view.players.filter((p) => p.online && !p.kicked).length;
  const total = view.players.filter((p) => !p.kicked).length;
  return (
    <div className="admin">
      <header className="admin-top">
        <div>
          <h1>{view.room.name}</h1>
          <div className="dim">
            Host controls · players join at <b>{location.host}/trade</b>
          </div>
        </div>
        <div className="admin-stats">
          <Stat label="Players" value={`${online} online / ${total}`} />
          <Stat label="Trades" value={view.tradeCount} />
          <Stat label="Open requests" value={view.pending} />
          <button className="btn" type="button" onClick={logout}>
            Lock
          </button>
        </div>
      </header>
      {health && !health.persistent && <div className="banner bad">Storage is not persistent on this server: the game will reset between requests. Check the Upstash settings in Vercel.</div>}
      {offline && <div className="banner warn">Connection lost. Retrying…</div>}

      <div className="admin-grid">
        <div className="col">
          <GameCard view={view} run={run} />
          <TotCard view={view} run={run} now={now} />
          <AssetsCard view={view} run={run} />
        </div>
        <div className="col">
          <PlayersCard view={view} run={run} now={now} />
          <TapeCard view={view} now={now} run={run} />
        </div>
      </div>
      <Toasts toasts={toasts} />
    </div>
  );
}

const Stat = ({ label, value }) => (
  <div className="stat">
    <div className="label">{label}</div>
    <div className="num">{value}</div>
  </div>
);

function Login({ onToken }) {
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const res = await api.post("admin/auth", { password });
      onToken(res.token);
    } catch (e2) {
      setErr(e2.message);
      setBusy(false);
    }
  };
  return (
    <form className="join" onSubmit={submit}>
      <h1>Host controls</h1>
      <p className="dim">DELTA Trading Floor</p>
      <input className="field big" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoFocus />
      {err && <p className="err">{err}</p>}
      <button className="cta" type="submit" disabled={busy || !password}>
        Open
      </button>
    </form>
  );
}

/** First click arms it, second click does it. Nothing irreversible happens on one click. */
function Confirm({ label, sure = "Click again to confirm", onConfirm, className = "btn", disabled }) {
  // `armed` is the time of the first click; a second click only counts after a pause, so a double-click can't do it
  const [armed, setArmed] = useState(0);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(0), 5000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <button
      type="button"
      className={cx(className, armed > 0 && "armed")}
      disabled={disabled}
      onClick={() => {
        if (!armed) return setArmed(Date.now());
        if (Date.now() - armed < 700) return;
        setArmed(0);
        onConfirm();
      }}
    >
      {armed ? sure : label}
    </button>
  );
}

const Toggle = ({ label, checked, onChange, hint }) => (
  <label className="toggle">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span>
      {label}
      {hint && <small>{hint}</small>}
    </span>
  </label>
);

function Field({ label, children, wide }) {
  return (
    <label className={cx("f", wide && "wide")}>
      <div className="label">{label}</div>
      {children}
    </label>
  );
}

/* ── game ─────────────────────────────────────────────────────────────── */

function GameCard({ view, run }) {
  const r = view.room;
  const [name, setName] = useState(r.name);
  const [cash, setCash] = useState(String(r.startCashC / 100));
  const [ttl, setTtl] = useState(String(r.offerTtlSec));
  const [keepAssets, setKeepAssets] = useState(true);
  useEffect(() => {
    setName(r.name);
    setCash(String(r.startCashC / 100));
    setTtl(String(r.offerTtlSec));
  }, [r.id, r.name, r.startCashC, r.offerTtlSec]);
  const dirty = name !== r.name || cash !== String(r.startCashC / 100) || ttl !== String(r.offerTtlSec);
  return (
    <section className="card">
      <h2>Game</h2>
      <div className="form">
        <Field label="Name" wide>
          <input className="field" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Starting cash ($)">
          <input className="field" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
        </Field>
        <Field label="Request expires after (s)">
          <input className="field" inputMode="numeric" value={ttl} onChange={(e) => setTtl(e.target.value)} />
        </Field>
      </div>
      {dirty && (
        <button className="btn go" type="button" onClick={() => run("settings", { name, startCash: cash, offerTtlSec: ttl }, "Saved")}>
          Save
        </button>
      )}
      <p className="hint left">Starting cash applies to people who join from now on, and to everyone when you restart the round.</p>
      <Field label="Trade screen players use" wide>
        <select className="field" value={view.room.tradeUi ?? "price"} onChange={(e) => run("settings", { tradeUi: e.target.value }, "Trade screen changed")}>
          <option value="price">Buy or sell at a price (default)</option>
          <option value="swap">You get / You give (the trading competition screen; any mix of assets and cash)</option>
        </select>
      </Field>
      <div className="toggles">
        <Toggle label="Trading open" checked={r.tradingOpen} onChange={(v) => run("settings", { tradingOpen: v })} />
        <Toggle label="People can join" checked={r.joinOpen} onChange={(v) => run("settings", { joinOpen: v })} />
        <Toggle label="Margin for everyone" hint="Lets players go below $0 and sell what they don't hold. Needed for Fermi games with no starting units." checked={r.margin} onChange={(v) => run("settings", { margin: v })} />
        <Toggle label="Players see standings" checked={r.showBoard} onChange={(v) => run("settings", { showBoard: v })} />
      </div>
      <div className="danger-zone">
        <Confirm label="Restart round" sure="Yes, restart" onConfirm={() => run("restart", {}, "Round restarted")} />
        <Confirm label="New game" sure="Yes, wipe" className="btn danger" onConfirm={() => run("new", { keepAssets }, "New game ready")} />
        <label className="toggle inline">
          <input type="checkbox" checked={keepAssets} onChange={(e) => setKeepAssets(e.target.checked)} />
          <span>keep the assets</span>
        </label>
      </div>
      <p className="hint left">Restart keeps the players and assets and wipes trades. New game also removes the players, who join again.</p>
    </section>
  );
}

/* ── assets ───────────────────────────────────────────────────────────── */

function AssetsCard({ view, run }) {
  const [mode, setMode] = useState("stock");
  const stocks = view.assets.filter((a) => a.kind === "stock" && a.status === "live");
  return (
    <section className="card">
      <h2>
        Assets <span className="count">{view.assets.length}</span>
      </h2>
      {view.assets.length === 0 && <p className="empty">No assets yet. Add one below; you can add more at any time, mid-round too.</p>}
      {view.assets.map((a) => (
        <AssetRow key={a.id} a={a} view={view} run={run} />
      ))}

      <h3>Add an asset</h3>
      <div className="seg small">
        {[
          ["stock", "Custom"],
          ["option", "Option"],
          ["fermi", "Fermi question"],
          ["draw", "Random draw"],
        ].map(([id, label]) => (
          <button key={id} type="button" className={cx(mode === id && "on")} onClick={() => setMode(id)}>
            {label}
          </button>
        ))}
      </div>
      {mode === "stock" && <AddStock run={run} />}
      {mode === "option" && <AddOption run={run} stocks={stocks} />}
      {mode === "fermi" && <AddFermi run={run} />}
      {mode === "draw" && <AddDraw run={run} />}
    </section>
  );
}

function AssetRow({ a, view, run }) {
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const under = a.kind === "option" ? view.assets.find((x) => x.id === a.underlying) : null;
  const dollars = (c) => String(c / 100);
  const settleAt = value.trim() !== "" ? value.trim() : a.secretC != null ? dollars(a.secretC) : "";
  return (
    <div className={cx("asset", a.status)}>
      <div className="asset-head">
        <div>
          <b>{a.name}</b>
          {a.kind === "option" && (
            <span className="tag">
              {a.optType} on {under?.name} @ {money(a.strikeC)}
            </span>
          )}
          {a.source === "fermi" && <span className="tag">fermi</span>}
          {a.source === "draw" && <span className="tag">random</span>}
          {a.status === "settled" && <span className="tag gray">settled at {money(a.settleC)}</span>}
        </div>
        <div className="dim small">
          {a.lastC != null ? `last ${money(a.lastC)}` : "no trades yet"} · {a.trades} {a.trades === 1 ? "trade" : "trades"} · long {a.long.toLocaleString()} / short {a.short.toLocaleString()}
          {a.startQty > 0 && ` · ${a.startQty} each to start`}
        </div>
      </div>
      {a.note && <div className="dim small">{a.note}</div>}
      {a.status === "live" && (
        <div className="asset-acts">
          {a.secretC != null && (
            <button type="button" className="secret" onClick={() => setShow(!show)} title="Only you see this. Hidden by default in case your screen is on a projector.">
              Hidden answer: <b>{show ? money(a.secretC) : "click to show"}</b>
            </button>
          )}
          {a.kind === "option" ? (
            <span className="dim small">Settles by itself when {under?.name} settles.</span>
          ) : (
            <>
              <div className="money-in small">
                <span>$</span>
                <input className="field" inputMode="decimal" placeholder={a.secretC != null ? "the answer" : "settle at"} value={value} onChange={(e) => setValue(e.target.value)} />
              </div>
              <Confirm label="Settle" sure={value.trim() === "" ? "Confirm: the answer" : `Confirm $${settleAt}`} className="btn go" disabled={settleAt === ""} onConfirm={() => run("settle", { id: a.id, value: settleAt }, `${a.name} settled`)} />
            </>
          )}
          {a.trades === 0 && <Confirm label="Remove" sure="Remove it?" onConfirm={() => run("asset/remove", { id: a.id })} />}
        </div>
      )}
    </div>
  );
}

function AddStock({ run }) {
  const [f, setF] = useState({ name: "", note: "", startQty: "", ref: "", answer: "" });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const add = async (e) => {
    e.preventDefault();
    if (await run("asset", f, `${f.name} added`)) setF({ name: "", note: "", startQty: "", ref: "", answer: "" });
  };
  return (
    <form className="form" onSubmit={add}>
      <Field label="Name">
        <input className="field" value={f.name} maxLength={32} placeholder="ACME" onChange={set("name")} />
      </Field>
      <Field label="Units each player starts with">
        <input className="field" inputMode="numeric" value={f.startQty} placeholder="0" onChange={set("startQty")} />
      </Field>
      <Field label="Description or question (players see this)" wide>
        <input className="field" value={f.note} maxLength={240} placeholder="How many piano tuners are there in Chicago?" onChange={set("note")} />
      </Field>
      <Field label="Reference price ($, optional)">
        <input className="field" inputMode="decimal" value={f.ref} placeholder="shown until it trades" onChange={set("ref")} />
      </Field>
      <Field label="Hidden answer ($, optional)">
        <input className="field" inputMode="decimal" value={f.answer} placeholder="only you see it" onChange={set("answer")} />
      </Field>
      <button className="btn go" type="submit" disabled={!f.name.trim()}>
        Add asset
      </button>
    </form>
  );
}

function AddOption({ run, stocks }) {
  const [f, setF] = useState({ underlying: "", optType: "call", strike: "", startQty: "", name: "" });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const under = f.underlying || stocks[0]?.id || "";
  if (!stocks.length) return <p className="empty">Add a custom asset first; options are written on one.</p>;
  const add = async (e) => {
    e.preventDefault();
    if (await run("option", { ...f, underlying: under }, "Option added")) setF((x) => ({ ...x, strike: "", name: "" }));
  };
  return (
    <form className="form" onSubmit={add}>
      <Field label="On">
        <select className="field" value={under} onChange={set("underlying")}>
          {stocks.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Type">
        <select className="field" value={f.optType} onChange={set("optType")}>
          <option value="call">Call (pays above the strike)</option>
          <option value="put">Put (pays below the strike)</option>
        </select>
      </Field>
      <Field label="Strike ($)">
        <input className="field" inputMode="decimal" value={f.strike} onChange={set("strike")} />
      </Field>
      <Field label="Units each player starts with">
        <input className="field" inputMode="numeric" value={f.startQty} placeholder="0" onChange={set("startQty")} />
      </Field>
      <Field label="Name (optional)" wide>
        <input className="field" value={f.name} maxLength={32} placeholder="made from the stock, strike and type" onChange={set("name")} />
      </Field>
      <button className="btn go" type="submit" disabled={!f.strike.trim()}>
        Add option
      </button>
      <p className="hint left wide">It pays out by itself when you settle the asset it is written on.</p>
    </form>
  );
}

function AddFermi({ run }) {
  const [startQty, setStartQty] = useState("");
  return (
    <div className="form">
      <p className="hint left wide">Adds a random question from the built-in deck as an asset that settles at the answer. Only you see the answer; check it before you settle.</p>
      <Field label="Units each player starts with">
        <input className="field" inputMode="numeric" value={startQty} placeholder="0" onChange={(e) => setStartQty(e.target.value)} />
      </Field>
      <button className="btn go" type="button" onClick={() => run("fermi", { startQty }, "Question added")}>
        Add a random question
      </button>
    </div>
  );
}

function AddDraw({ run }) {
  const [type, setType] = useState("d6x2");
  const [name, setName] = useState("");
  const [startQty, setStartQty] = useState("");
  return (
    <div className="form">
      <p className="hint left wide">The server draws the number now and keeps it hidden. It shows up as the hidden answer; settle when you want to reveal it.</p>
      <Field label="Draw">
        <select className="field" value={type} onChange={(e) => setType(e.target.value)}>
          {DRAW_TYPES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Name (optional)">
        <input className="field" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Units each player starts with">
        <input className="field" inputMode="numeric" value={startQty} placeholder="0" onChange={(e) => setStartQty(e.target.value)} />
      </Field>
      <button className="btn go" type="button" onClick={async () => (await run("draw", { type, name, startQty }, "Random asset added")) && setName("")}>
        Add random asset
      </button>
    </div>
  );
}

/* ── trade or tighten ─────────────────────────────────────────────────── */

function TotCard({ view, run, now }) {
  const live = view.assets.filter((a) => a.status === "live");
  const [f, setF] = useState({ asset: "", lot: "1", bidSec: "60", quoteSec: "45", tradeSec: "30", maxWidth: "" });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const tot = view.tot;
  if (!tot) {
    const asset = f.asset && live.some((a) => a.id === f.asset) ? f.asset : live[0]?.id ?? "";
    return (
      <section className="card">
        <h2>Trade or tighten</h2>
        <p className="hint left">
          Everyone goes to an auction screen and bids how tight a market they would make. Bids are public. The tightest bidder quotes a bid and an ask, and everyone else must buy or sell the size you set. Regular trading pauses while it runs.
        </p>
        {live.length === 0 ? (
          <p className="empty">Add an asset first.</p>
        ) : (
          <div className="form">
            <Field label="Asset">
              <select className="field" value={asset} onChange={set("asset")}>
                {live.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Units each player must trade">
              <input className="field" inputMode="numeric" value={f.lot} onChange={set("lot")} />
            </Field>
            <Field label="Bidding timer (s, 0 = until you stop it)">
              <input className="field" inputMode="numeric" value={f.bidSec} onChange={set("bidSec")} />
            </Field>
            <Field label="Widest opening bid ($, optional)">
              <input className="field" inputMode="decimal" value={f.maxWidth} onChange={set("maxWidth")} />
            </Field>
            <Field label="Time to quote (s, 0 = no limit)">
              <input className="field" inputMode="numeric" value={f.quoteSec} onChange={set("quoteSec")} />
            </Field>
            <Field label="Time to pick a side (s, 0 = until you close)">
              <input className="field" inputMode="numeric" value={f.tradeSec} onChange={set("tradeSec")} />
            </Field>
            <button className="btn go" type="button" onClick={() => run("tot/start", { ...f, asset }, "Auction started")}>
              Start the auction
            </button>
          </div>
        )}
      </section>
    );
  }
  const a = view.assets.find((x) => x.id === tot.asset);
  const until = tot.phase === "bidding" ? tot.bidEndsAt : tot.phase === "quoting" ? tot.quoteEndsAt : tot.phase === "trading" ? tot.tradeEndsAt : null;
  const title = { bidding: "Bidding is open", quoting: `${tot.winnerName} is quoting`, trading: "The room is trading", done: "Finished" }[tot.phase];
  return (
    <section className="card live">
      <h2>
        Trade or tighten · {a?.name} <span className="tag">{title}</span>
      </h2>
      <div className="tot-admin">
        <Stat label="Size each" value={tot.lot.toLocaleString()} />
        <Stat label={tot.phase === "bidding" ? "Tightest bid" : "Winning width"} value={tot.phase === "bidding" ? (tot.bestC != null ? `${money(tot.bestC)} · ${tot.bids[0]?.name}` : "none yet") : tot.widthC != null ? money(tot.widthC) : "–"} />
        <Stat label="Clock" value={until ? clock(secsLeft(until, now)) : tot.phase === "done" ? "–" : "no timer"} />
        {tot.quote && <Stat label="Market" value={`${money(tot.quote.bidC)} / ${money(tot.quote.askC)}`} />}
        {tot.quote && <Stat label="Bought / sold / waiting" value={`${tot.buys} / ${tot.sells} / ${Math.max(0, tot.eligibleCount - tot.choices.length)}`} />}
      </div>
      {tot.phase === "done" && !tot.quote && <p className="hint left">{tot.result === "nobids" ? "Nobody bid." : tot.result === "noquote" ? "Nobody who bid posted a market." : "Nobody was there to trade."}</p>}
      <div className="asset-acts">
        {tot.phase === "bidding" && (
          <button className="btn go" type="button" onClick={() => run("tot/stop")}>
            Stop bidding
          </button>
        )}
        {tot.phase === "quoting" && <Confirm label={`Skip ${tot.winnerName}`} sure="Pass it to the next bidder?" onConfirm={() => run("tot/pass")} />}
        {tot.phase === "trading" && <Confirm label="Close trading now" sure="Flip a coin for everyone left?" className="btn go" onConfirm={() => run("tot/close")} />}
        {tot.phase === "done" ? (
          <button className="btn go" type="button" onClick={() => run("tot/end", {}, "Back to regular trading")}>
            Back to regular trading
          </button>
        ) : (
          <Confirm label="Cancel it" sure="End it now? Trades already made stay" className="btn danger" onConfirm={() => run("tot/end")} />
        )}
      </div>
      {tot.phase !== "trading" && tot.phase !== "done" && (
        <div className="mini-list">
          {tot.bids.slice(0, 12).map((b) => (
            <div key={`${b.pid}-${b.t}`}>
              <span>{b.name}</span>
              <b>{money(b.widthC)} wide</b>
            </div>
          ))}
          {tot.bids.length === 0 && <p className="empty">No bids yet.</p>}
        </div>
      )}
      {tot.quote && (
        <div className="mini-list">
          {tot.choices.map((c) => (
            <div key={c.pid}>
              <span>
                {c.name}
                {c.forced && " (coin flip)"}
              </span>
              <b className={c.side === "buy" ? "up" : "down"}>{c.side === "buy" ? "bought" : "sold"}</b>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ── players ──────────────────────────────────────────────────────────── */

function PlayersCard({ view, run, now }) {
  const [open, setOpen] = useState(null);
  const active = view.players.filter((p) => !p.kicked);
  const names = Object.fromEntries(view.assets.map((a) => [a.id, a.name]));
  return (
    <section className="card">
      <h2>
        Players <span className="count">{active.length}</span>
      </h2>
      <AdjustAll view={view} run={run} />
      {active.length === 0 && <p className="empty">Nobody has joined yet.</p>}
      <div className="players">
        {active.map((p, i) => {
          const banned = p.bannedUntil > now ? secsLeft(p.bannedUntil, now) : 0;
          const pos = Object.entries(p.pos)
            .map(([id, q]) => `${q.toLocaleString()} ${names[id] ?? "?"}`)
            .join(", ");
          return (
            <div key={p.id} className={cx("player", banned && "banned")}>
              <button type="button" className="player-main" onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="rank">{i + 1}</span>
                <span className={cx("online", p.online && "yes")} />
                <span className="grow">
                  <b>{p.name}</b>
                  {banned > 0 && <span className="tag bad">blocked {clock(banned)}</span>}
                  {!banned && p.flagged && (
                    <span className="tag warn">
                      spam flag · {p.reports} report{p.reports === 1 ? "" : "s"}
                    </span>
                  )}
                  {p.banCount > 0 && <span className="tag gray">{p.banCount}× blocked</span>}
                  <small>
                    {money(p.cashC)} cash{pos && ` · ${pos}`} · {p.sent}/{view.limits.sendsPerMin} requests this minute
                  </small>
                </span>
                <span className={cx("px", p.pnlC > 0 && "up", p.pnlC < 0 && "down")}>{money(p.pnlC, { sign: true })}</span>
              </button>
              {open === p.id && <PlayerTools p={p} view={view} run={run} banned={banned} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function AdjustForm({ view, onGo, label }) {
  const live = view.assets.filter((a) => a.status === "live");
  const [cash, setCash] = useState("");
  const [asset, setAsset] = useState("");
  const [qty, setQty] = useState("");
  return (
    <div className="form tight">
      <Field label="Cash (+ or -)">
        <input className="field" value={cash} placeholder="0" onChange={(e) => setCash(e.target.value)} />
      </Field>
      <Field label="Units (+ or -)">
        <input className="field" value={qty} placeholder="0" onChange={(e) => setQty(e.target.value)} />
      </Field>
      <Field label="of">
        <select className="field" value={asset} onChange={(e) => setAsset(e.target.value)}>
          <option value="">(no asset)</option>
          {live.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <button
        className="btn go"
        type="button"
        disabled={!cash.trim() && !(qty.trim() && asset)}
        onClick={async () => {
          if (await onGo({ cash: cash.trim(), qty: asset ? qty.trim() : "", asset })) {
            setCash("");
            setQty("");
          }
        }}
      >
        {label}
      </button>
    </div>
  );
}

function AdjustAll({ view, run }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="adjust-all">
      <button className="btn" type="button" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Give everyone cash or units"}
      </button>
      {open && <AdjustForm view={view} label="Apply to everyone" onGo={(b) => run("adjust", { ...b, pid: "all" }, "Applied to everyone")} />}
    </div>
  );
}

function PlayerTools({ p, view, run, banned }) {
  return (
    <div className="player-tools">
      <AdjustForm view={view} label={`Apply to ${p.name}`} onGo={(b) => run("adjust", { ...b, pid: p.id }, "Adjusted")} />
      <div className="asset-acts">
        {(banned > 0 || p.flagged) && (
          <button className="btn" type="button" onClick={() => run("unban", { pid: p.id }, "Unblocked")}>
            Clear the spam block
          </button>
        )}
        <Confirm label="Strike all their trades" sure="Undo every trade?" className="btn" onConfirm={() => run("strike", { pid: p.id }, `Struck ${p.name}'s trades`)} />
        <Confirm label="Remove from the game" sure={`Remove ${p.name}?`} className="btn danger" onConfirm={() => run("kick", { pid: p.id }, "Removed")} />
      </div>
    </div>
  );
}

const legName = (leg, names) => [...Object.entries(leg.pos).map(([id, q]) => `${q.toLocaleString()} ${names[id] ?? "?"}`), ...(leg.cashC ? [money(leg.cashC)] : [])].join(" + ") || "nothing";

function TapeCard({ view, now, run }) {
  const names = Object.fromEntries(view.assets.map((a) => [a.id, a.name]));
  return (
    <section className="card">
      <h2>Trades</h2>
      {view.tape.length === 0 && <p className="empty">No trades yet.</p>}
      <div className="mini-list tape">
        {view.tape.map((t) => (
          <div key={t.id} className={cx(t.struck && "struck")}>
            <span>
              {t.kind === "swap"
                ? `${t.fromName} got ${legName(t.get, names)} from ${t.toName} for ${legName(t.give, names)}`
                : `${t.buyerName} bought ${t.qty.toLocaleString()} ${names[t.asset] ?? "?"} from ${t.sellerName}`}
              {t.via === "tot" && " (trade or tighten)"}
            </span>
            <b>
              {t.kind === "swap" ? "" : money(t.priceC)} <small className="dim">{ago(t.t, now)}</small>{" "}
              {t.struck ? <small className="dim">struck</small> : <Confirm label="Strike" sure="Undo it?" className="btn tiny" onConfirm={() => run("strike", { tid: t.id }, "Trade struck")} />}
            </b>
          </div>
        ))}
      </div>
      <h3>Host log</h3>
      <div className="mini-list tape">
        {view.log.map((l, i) => (
          <div key={`${l.t}-${i}`}>
            <span>{l.text}</span>
            <small className="dim">{ago(l.t, now)}</small>
          </div>
        ))}
        {view.log.length === 0 && <p className="empty">Nothing yet.</p>}
      </div>
    </section>
  );
}
