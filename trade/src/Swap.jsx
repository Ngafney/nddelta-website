/**
 * The "you get / you give" trade screen from the trading competition:
 * pick a person, tap what you get, tap what you give, confirm.
 * The host turns it on with the "Trade screen" setting.
 */
import React, { useState } from "react";
import { money, cents, secsLeft, clock, cx } from "./util.js";

const MAX_UNITS = 1_000_000;
const emptyDraft = () => ({ pos: {}, cash: "" });
const cashText = (c) => (c ? (c % 100 ? (c / 100).toFixed(2) : String(c / 100)) : "");
const draftOf = (leg) => (leg ? { pos: { ...leg.pos }, cash: cashText(leg.cashC) } : emptyDraft());
/** A draft (cash as typed) as a leg (cash in cents). `cashC` is null when the cash box doesn't parse. */
const legOf = (d) => ({ pos: d.pos, cashC: d.cash.trim() === "" ? 0 : cents(d.cash) });
const isEmpty = (leg) => !leg.cashC && Object.keys(leg.pos).length === 0;

/** One asset for cash and nothing else: the price per unit, in cents (may not be a whole cent). */
export function eachPrice(get, give) {
  const g = Object.entries(get.pos);
  const v = Object.entries(give.pos);
  if (g.length === 1 && v.length === 0 && !get.cashC && give.cashC > 0) return { side: "give", c: give.cashC / g[0][1] };
  if (v.length === 1 && g.length === 0 && !give.cashC && get.cashC > 0) return { side: "get", c: get.cashC / v[0][1] };
  return null;
}
const eachText = (e) => `${Number.isInteger(e.c) ? "" : "about "}${money(Math.round(e.c))} each`;

function legLines(leg, assets, sign) {
  const lines = Object.entries(leg.pos).map(([id, q]) => `${sign}${q.toLocaleString()} ${assets[id]?.name ?? "?"}`);
  if (leg.cashC) lines.push(`${sign}${money(leg.cashC)}`);
  return lines;
}
export const legLine = (leg, assets, sign = "") => legLines(leg, assets, sign).join(", ") || "Nothing";

/** The two blocks every offer and trade is shown as. Green is what comes to you, red is what leaves. */
export function Legs({ get, give, assets, big }) {
  const each = eachPrice(get, give);
  const block = (leg, side) => {
    const lines = legLines(leg, assets, side === "get" ? "+" : "−");
    return (
      <div className={cx("leg", side)}>
        <div className="label">{side === "get" ? "You get" : "You give"}</div>
        <div className="leg-v">{lines.length ? lines.map((l) => <div key={l}>{l}</div>) : <div className="faint">Nothing</div>}</div>
        {each && each.side === side && <div className="each">@ {eachText(each)}</div>}
      </div>
    );
  };
  return (
    <div className={cx("legs", big && "big")}>
      {block(get, "get")}
      {block(give, "give")}
    </div>
  );
}

export function SwapIncoming({ o, assets, now, run, onCounter }) {
  const [busy, setBusy] = useState(false);
  const go = async (route, human) => {
    if (busy) return;
    setBusy(true);
    await run(route, { oid: o.id }, { human });
    setBusy(false);
  };
  return (
    <div className="card offer">
      <div className="offer-head swap-head">
        <b>{o.fromName}</b>
        <span className="num dim">{clock(secsLeft(o.exp, now))}</span>
      </div>
      <Legs get={o.get} give={o.give} assets={assets} />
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

function Tiles({ side, draft, other, live, me, margin, onChange, onHint }) {
  const set = (id, n) => {
    const pos = { ...draft.pos };
    if (n > 0) pos[id] = n;
    else delete pos[id];
    onChange({ ...draft, pos });
  };
  return (
    <div className="tiles">
      {live.map((a) => {
        const n = draft.pos[a.id] ?? 0;
        const have = me.pos[a.id] ?? 0;
        const max = side === "give" && !margin ? Math.max(0, have) : MAX_UNITS;
        const tap = () => {
          if (other.pos[a.id]) return onHint(`${a.name} is on the ${side === "get" ? "give" : "get"} side`);
          if (n >= max) return onHint(side === "give" ? `You have ${have.toLocaleString()} ${a.name}` : "That's the most you can ask for");
          onHint("");
          set(a.id, n + 1);
        };
        return (
          <div
            key={a.id}
            role="button"
            tabIndex={0}
            className={cx("tile", side, n > 0 && "sel", side === "give" && max === 0 && "dis")}
            onClick={tap}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), tap())}
          >
            {n > 0 && (
              <button
                className="dec"
                type="button"
                aria-label="One fewer"
                onClick={(e) => {
                  e.stopPropagation();
                  onHint("");
                  set(a.id, n - 1);
                }}
              >
                {n >= 2 ? "−" : "×"}
              </button>
            )}
            {n > 0 && (
              <span className="cnt">
                {side === "get" ? "+" : "−"}
                {n}
              </span>
            )}
            <div className="nm">{a.name}</div>
            {a.kind === "option" && <div className="tag">{a.optType}</div>}
            <div className="px">
              {side === "give"
                ? margin
                  ? `you hold ${have.toLocaleString()}`
                  : `${(max - n).toLocaleString()} left`
                : a.markC != null
                  ? money(a.markC)
                  : ""}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function SwapSheet({ view, assets, prefill, run, onClose }) {
  const { me, room } = view;
  const live = view.assets.filter((a) => a.status === "live");
  const [to, setTo] = useState(prefill.to ?? null);
  const [step, setStep] = useState(prefill.to ? 2 : 1);
  const [find, setFind] = useState("");
  const [get, setGet] = useState(() => draftOf(prefill.get));
  const [give, setGive] = useState(() => draftOf(prefill.give));
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);

  const other = view.players.find((x) => x.id === to) ?? null;
  const g = legOf(get);
  const v = legOf(give);
  const shown = view.players.filter((x) => x.name.toLowerCase().includes(find.trim().toLowerCase()));

  let getProblem = "";
  if (g.cashC == null) getProblem = "Type a dollar amount.";
  else if (g.cashC && v.cashC) getProblem = "Cash can only be on one side.";
  let giveProblem = "";
  if (v.cashC == null) giveProblem = "Type a dollar amount.";
  else if (g.cashC && v.cashC) giveProblem = "Cash can only be on one side.";
  else if (!room.margin && v.cashC > me.cashC) giveProblem = "Not enough cash.";
  const gone = to && !other ? "That player left." : "";

  const go = (n) => {
    setHint("");
    setStep(n);
  };
  const back = () => (step === 1 ? onClose() : go(step - 1));

  const send = async () => {
    if (busy) return;
    setBusy(true);
    const leg = (d, l) => ({ cash: l.cashC ? d.cash.trim() : "", pos: d.pos });
    const res = await run("offer", { to, get: leg(get, g), give: leg(give, v) }, { human: true });
    // a counter replaces the request it answers; otherwise both could be accepted
    if (res && prefill.counter) await run("decline", { oid: prefill.counter.id }, { quiet: true });
    setBusy(false);
    if (res) onClose();
  };

  let nextLabel = "Next";
  let nextOff = false;
  let onNext = () => {};
  if (step === 2) {
    nextOff = g.cashC == null || isEmpty(g) || !!getProblem;
    onNext = () => go(3);
  } else if (step === 3) {
    nextOff = v.cashC == null || isEmpty(v) || !!giveProblem;
    onNext = () => go(4);
  } else if (step === 4) {
    nextLabel = busy ? "Sending…" : `Send to ${other?.name ?? "…"}`;
    nextOff = busy || !!gone || !!getProblem || !!giveProblem || isEmpty(g) || isEmpty(v);
    onNext = send;
  }
  const each = g.cashC != null && v.cashC != null ? eachPrice(g, v) : null;
  const cashBox = (draft, setDraft, id) => (
    <label className="cashbox" htmlFor={id}>
      <span className="k">Cash</span>
      <span className="cur">$</span>
      <input id={id} inputMode="decimal" placeholder="0" autoComplete="off" value={draft.cash} onChange={(e) => setDraft({ ...draft, cash: e.target.value.replace(/[^\d.]/g, "").slice(0, 12) })} />
    </label>
  );

  return (
    <div className="layer" role="dialog" aria-modal="true" aria-label="Trade">
      <div className="lhead">
        <button className="back" type="button" aria-label={step === 1 ? "Close" : "Back"} onClick={back}>
          {step === 1 ? "×" : "‹"}
        </button>
        <div className="dots">
          {[1, 2, 3, 4].map((n) => (
            <i key={n} className={cx(n <= step && "on")} />
          ))}
        </div>
        <button className="back" type="button" aria-label="Close" onClick={onClose}>
          {step === 1 ? "" : "×"}
        </button>
      </div>

      <div className="lbody">
        {step === 1 && (
          <>
            <h1 className="lh1">Trade with</h1>
            <input className="field" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" autoComplete="off" />
            <div className="tlist">
              {shown.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => {
                    setTo(x.id);
                    go(2);
                  }}
                >
                  <span className={cx("online", x.online && "yes")} />
                  {x.name}
                </button>
              ))}
              {shown.length === 0 && <p className="empty">{view.players.length === 0 ? "Nobody else has joined yet." : "Nobody by that name."}</p>}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h1 className="lh1 dir get">
              <span className="arr">↓</span>
              <span>
                Get from <b>{other?.name ?? "…"}</b>
              </span>
            </h1>
            <Tiles side="get" draft={get} other={give} live={live} me={me} margin={room.margin} onChange={setGet} onHint={setHint} />
            {cashBox(get, setGet, "cash-get")}
            <p className={cx("lhint", (hint || getProblem) && "err")}>{hint || getProblem || "Tap an asset to add one. Tap again for more."}</p>
          </>
        )}

        {step === 3 && (
          <>
            <h1 className="lh1 dir give">
              <span className="arr">↑</span>
              <span>
                Give to <b>{other?.name ?? "…"}</b>
              </span>
            </h1>
            <Tiles side="give" draft={give} other={get} live={live} me={me} margin={room.margin} onChange={setGive} onHint={setHint} />
            {cashBox(give, setGive, "cash-give")}
            <p className={cx("lhint", (hint || giveProblem) && "err")}>{hint || giveProblem || `You have ${money(me.cashC)} cash`}</p>
          </>
        )}

        {step === 4 && (
          <>
            <h1 className="lh1">Confirm</h1>
            <div className="sum">
              <div className="with">
                <div className="label">With</div>
                <div className="leg-v">{other?.name ?? "…"}</div>
              </div>
              <Legs get={{ pos: g.pos, cashC: g.cashC ?? 0 }} give={{ pos: v.pos, cashC: v.cashC ?? 0 }} assets={assets} big />
            </div>
            {each && (
              <p className="eachline">
                Price: <b>{eachText(each)}</b>
              </p>
            )}
            <p className={cx("lhint", (gone || getProblem || giveProblem) && "err")}>
              {gone || getProblem || giveProblem || `They have ${Math.round(room.offerTtlSec / 60) >= 1 ? `${Math.round(room.offerTtlSec / 60)} min` : `${room.offerTtlSec}s`} to accept. ${me.sendsLeft} of ${room.sendsPerMin} requests left this minute.`}
            </p>
          </>
        )}
      </div>

      {step > 1 && (
        <div className="lfoot">
          {step < 4 && (
            <div className="bundle">
              <button type="button" className={cx("get", step === 2 && "on")} onClick={() => go(2)}>
                <span className="k">You get</span>
                <span className="l">{g.cashC == null ? "…" : legLine({ pos: g.pos, cashC: g.cashC }, assets, "+")}</span>
                {each && each.side === "get" && <span className="v">@ {eachText(each)}</span>}
              </button>
              <button type="button" className={cx("give", step === 3 && "on")} onClick={() => go(3)} disabled={step === 2 && nextOff}>
                <span className="k">You give</span>
                <span className="l">{v.cashC == null ? "…" : legLine({ pos: v.pos, cashC: v.cashC }, assets, "−")}</span>
                {each && each.side === "give" && <span className="v">@ {eachText(each)}</span>}
              </button>
            </div>
          )}
          <button className="cta" type="button" disabled={nextOff} onClick={onNext}>
            {nextLabel}
          </button>
        </div>
      )}
    </div>
  );
}
