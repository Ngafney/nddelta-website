import React from "react";
import { Die, Ring, Payoff } from "./Art.jsx";

export const blank = (q) => (q.type === "faces" ? [] : ["scale", "count", "choice", "book"].includes(q.type) ? null : "");
const toggle = (v, n) => (v.includes(n) ? v.filter((x) => x !== n) : [...v, n]);
const usd = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The live book at `elapsed` ms: nothing happens except someone lifting the ask, level after level. */
export function bookAt(q, elapsed) {
  const asks = q.asks.map(([p, n]) => ({ p, n, full: n }));
  const hits = elapsed < q.firstMs ? 0 : Math.floor((elapsed - q.firstMs) / q.everyMs) + 1;
  const tape = [];
  let done = 0;
  for (let h = 0; h < hits; h++) {
    const a = asks.find((x) => x.n > 0 && x !== asks[asks.length - 1]);
    if (!a) break;
    // two bites a level: part of it, then the rest, so the price walks up
    const take = a.n === a.full && a.full > 40 ? Math.round(a.full * 0.6) : a.n;
    a.n -= take;
    tape.push({ p: a.p, n: take, h });
    done = h + 1;
  }
  const live = asks.filter((a) => a.n > 0);
  const last = tape[tape.length - 1] ?? null;
  return { asks: live.slice(0, 5), bids: q.bids.map(([p, n]) => ({ p, n })), mid: (live[0].p + q.bids[0][0]) / 2, last, tape: tape.slice(-4).reverse(), hits: done, hitAge: done ? elapsed - (q.firstMs + (done - 1) * q.everyMs) : Infinity };
}

function Book({ q, elapsed }) {
  const b = bookAt(q, elapsed);
  const max = Math.max(...q.asks.map((a) => a[1]), ...q.bids.map((x) => x[1]));
  const hot = b.hitAge < 500;
  const lifted = hot && b.last && b.asks[0].p === b.last.p; // the best ask was just hit and still stands
  return (
    <div className="book">
      <div className="book-ladder">
        <div className="book-head">
          <span>Bid size</span>
          <span>Price</span>
          <span>Ask size</span>
        </div>
        {[...b.asks].reverse().map((a, i, all) => (
          <div key={a.p} className={`lvl ask${i === all.length - 1 ? " best" : ""}${i === all.length - 1 && lifted ? " hit" : ""}`}>
            <span />
            <b>{usd(a.p)}</b>
            <span className="size">
              <i style={{ width: `${(a.n / max) * 100}%` }} />
              <em>{a.n}</em>
              {i === all.length - 1 && b.hits > 0 && (
                <span className="sparks" key={b.hits} aria-hidden="true">
                  {Array.from({ length: 14 }, (_, k) => (
                    <i key={k} style={{ "--a": `${k * 26 + (b.hits % 3) * 11}deg`, "--d": `${34 + ((k * 13 + b.hits * 7) % 40)}px` }} />
                  ))}
                </span>
              )}
            </span>
          </div>
        ))}
        <div className={`book-mid${hot ? " up" : ""}`}>
          <span>Midprice</span>
          <b>{usd(b.mid)}</b>
          <span className="last">
            {b.last ? `Last ${usd(b.last.p)}` : "No trades yet"}
          </span>
        </div>
        {b.bids.map((x, i) => (
          <div key={x.p} className={`lvl bid${i === 0 ? " best" : ""}`}>
            <span className="size">
              <em>{x.n}</em>
              <i style={{ width: `${(x.n / max) * 100}%` }} />
            </span>
            <b>{usd(x.p)}</b>
            <span />
          </div>
        ))}
      </div>
      <div className="book-tape">
        <h4>Trades</h4>
        {b.tape.length === 0 && <p className="dim">Waiting…</p>}
        {b.tape.map((t, i) => (
          <p key={t.h} className={i === 0 ? "new" : ""}>
            <b>{t.n}</b> lots at <b>{usd(t.p)}</b>
            <small>traded at the ask</small>
          </p>
        ))}
      </div>
    </div>
  );
}

function Money({ value, onChange, label, replay }) {
  return (
    <label className="money">
      <span className="money-label">{label}</span>
      <span className="money-box">
        <i>$</i>
        <input value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9./]/g, "").slice(0, 10))} inputMode="decimal" autoFocus={!replay} readOnly={replay} autoComplete="off" placeholder="0" aria-label={label} />
      </span>
    </label>
  );
}

/**
 * One question on screen. No clocks or network in here: the live page and the host's replay
 * both draw with this, so a replay shows exactly what the applicant saw.
 *   left: ms left on the main clock; below zero means overtime.
 */
export function QuestionView({ q, value, setValue, left, busy, note, onSubmit, replay }) {
  const overtime = left <= 0 && q.overMs > 0;
  const overLeft = q.overMs + left;
  const elapsed = q.limitMs - left;
  const pick = replay ? () => {} : setValue;
  if (q.type === "review")
    return (
      <div className="quiz review">
        <div className="bar" aria-hidden="true">
          <i style={{ width: `${Math.max(0, left / q.limitMs) * 100}%` }} />
        </div>
        <div className="q-head">
          <div>
            <span className="count">Before the last question</span>
            <h2 className="prompt">{q.wrong.length ? q.prompt : "Nothing to review. You got every graded question right."}</h2>
          </div>
          <Ring left={Math.max(0, left)} total={q.limitMs} />
        </div>
        {q.wrong.length > 0 && (
          <ul className="wrongs">
            {q.wrong.map((w) => (
              <li key={w.label}>
                <b>{w.label}</b>
                <span>{w.shown == null ? "You gave no answer" : `You answered: ${w.shown}`}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="q-foot">
          <span className="dim">You can explain on the last question.</span>
          <button className="go" disabled={busy || replay} onClick={() => onSubmit(false)}>
            Continue
          </button>
        </div>
      </div>
    );
  return (
    <div className={`quiz${left <= 5000 ? " hot" : ""}${overtime ? " overtime" : ""}`}>
      {overtime && <div className="strobe" aria-hidden="true" />}
      <div className="bar" aria-hidden="true">
        <i style={{ width: `${overtime ? (overLeft / q.overMs) * 100 : (left / q.limitMs) * 100}%` }} />
      </div>
      <div className="q-head">
        <div>
          <span className="count">{q.follow ? "Follow-up" : `Question ${q.no} of ${q.n}`}</span>
          <h2 className={`prompt${q.prompt.length > 90 ? " long" : ""}`}>{q.prompt}</h2>
        </div>
        <Ring left={overtime ? Math.max(0, overLeft) : left} total={overtime ? q.overMs : q.limitMs} hot={overtime} />
      </div>
      {overtime && (
        <div className="over-banner" role="alert">
          Time's up. Submitting in {Math.max(0, Math.ceil(overLeft / 1000))}…
        </div>
      )}

      <fieldset disabled={busy} className="q-body">
        {q.type === "payoff" && (
          <>
            <Payoff kind={q.kind} strike={q.strike} spot={q.spot} />
            <Money value={value} onChange={pick} label={`Value of the ${q.kind}`} replay={replay} />
          </>
        )}
        {q.type === "number" && (
          <div className="dice-q">
            <div className="dice-row" aria-hidden="true">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <Die key={n} n={n} size={46} />
              ))}
            </div>
            <Money value={value} onChange={pick} label="Average payout" replay={replay} />
          </div>
        )}
        {q.type === "scale" && (
          <div className="scale">
            {q.labels.map((l, i) => (
              <button type="button" key={l} className={value === i + 1 ? "on" : ""} onClick={() => pick(i + 1)}>
                <b>{i + 1}</b>
                <span>{l}</span>
              </button>
            ))}
          </div>
        )}
        {q.type === "count" && (
          <div className="counts">
            {Array.from({ length: 11 }, (_, n) => (
              <button type="button" key={n} className={value === n ? "on" : ""} onClick={() => pick(n)}>
                {n === 10 ? "10+" : n}
              </button>
            ))}
          </div>
        )}
        {q.type === "faces" && (
          <div className="faces">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <button type="button" key={n} className={value.includes(n) ? "on" : ""} aria-pressed={value.includes(n)} onClick={() => pick(toggle(value, n))}>
                <Die n={n} size={58} />
                <span>{value.includes(n) ? "Reroll" : "Keep"}</span>
              </button>
            ))}
          </div>
        )}
        {q.type === "book" && <Book q={q} elapsed={elapsed} />}
        {(q.type === "choice" || q.type === "book") && (
          <div className={`choices${q.type === "book" ? " three" : ""}`}>
            {q.options.map((o, i) => (
              <button type="button" key={o} className={value === i ? "on" : ""} onClick={() => pick(i)}>
                <b>{i + 1}</b>
                <span>{o}</span>
              </button>
            ))}
            {q.other && (
              <div className={`other${typeof value === "string" ? " on" : ""}`}>
                <button type="button" className={typeof value === "string" ? "on" : ""} onClick={() => typeof value !== "string" && pick("")}>
                  <b>{q.options.length + 1}</b>
                  <span>Other</span>
                </button>
                {typeof value === "string" && <input value={value} onChange={(e) => pick(e.target.value)} maxLength={q.other} autoFocus={!replay} readOnly={replay} autoComplete="off" placeholder="Type a snack" aria-label="Other snack" />}
              </div>
            )}
          </div>
        )}
        {q.type === "text" && (
          <div className="write">
            <textarea value={value} onChange={(e) => pick(e.target.value.replace(/\n/g, " "))} maxLength={q.max} rows={3} autoFocus={!replay} readOnly={replay} placeholder="Type your answer" aria-label="Your answer" />
            <span className="chars">
              {value.length} / {q.max}
            </span>
          </div>
        )}
      </fieldset>

      <div className="q-foot">
        <span className="dim">{note ?? "Press Enter to continue. You can't go back."}</span>
        <button className="go" disabled={busy || replay} onClick={() => onSubmit(false)}>
          {q.no === q.n && !q.follow ? "Submit" : "Next"}
        </button>
      </div>
    </div>
  );
}
