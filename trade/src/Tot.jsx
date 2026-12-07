import React, { useEffect, useState } from "react";
import { money, cents, secsLeft, clock, cx } from "./util.js";
import { useNow } from "./App.jsx";

/**
 * Trade or tighten: the whole room is on this screen while it runs.
 *   bidding  → anyone bids a spread width; each bid must be tighter than the last
 *   quoting  → the tightest bidder posts a bid and an ask no wider than they promised
 *   trading  → everyone else must buy at the ask or sell at the bid
 *   done     → what happened, until the host sends the room back to trading
 */
export default function Tot({ view, run, skewRef }) {
  const now = useNow(skewRef, 200);
  const { tot, me } = view;
  const asset = view.assets.find((a) => a.id === tot.asset);
  const pos = me.pos[tot.asset] ?? 0;
  const steps = ["bidding", "quoting", "trading", "done"];
  return (
    <div className="app tot">
      <header className="top">
        <div>
          <div className="room">Trade or tighten</div>
          <div className="who static">{me.name}</div>
        </div>
        <div className="steps">
          {steps.slice(0, 3).map((s, i) => (
            <span key={s} className={cx("step", steps.indexOf(tot.phase) >= i && "on")}>
              {i + 1}
            </span>
          ))}
        </div>
      </header>
      <main className="body">
        <section className="tot-asset">
          <div className="label">Market on</div>
          <div className="tot-name">{asset?.name ?? "?"}</div>
          {asset?.note && <p className="note">{asset.note}</p>}
          <div className="tot-facts">
            <span>
              Size <b>{tot.lot.toLocaleString()}</b> each
            </span>
            <span>
              You hold <b className={pos < 0 ? "down" : ""}>{pos.toLocaleString()}</b>
            </span>
            <span>
              Cash <b className={me.cashC < 0 ? "down" : ""}>{money(me.cashC)}</b>
            </span>
          </div>
        </section>
        {tot.phase === "bidding" && <Bidding tot={tot} me={me} now={now} run={run} />}
        {tot.phase === "quoting" && <Quoting tot={tot} now={now} run={run} asset={asset} />}
        {tot.phase === "trading" && <Trading tot={tot} now={now} run={run} asset={asset} />}
        {tot.phase === "done" && <Done tot={tot} asset={asset} />}
      </main>
    </div>
  );
}

function Timer({ until, now, label }) {
  if (!until) return null;
  const s = secsLeft(until, now);
  return (
    <div className={cx("timer", s <= 10 && "hot")}>
      <span>{label}</span>
      <b>{clock(s)}</b>
    </div>
  );
}

function Bidding({ tot, me, now, run }) {
  const [width, setWidth] = useState("");
  const [busy, setBusy] = useState(false);
  const best = tot.bestC;
  const mine = tot.bestPid === me.id;
  const w = cents(width);
  const tooWide = w != null && ((best != null && w >= best) || (tot.maxWidthC != null && w > tot.maxWidthC));
  const closed = tot.bidEndsAt && now >= tot.bidEndsAt;
  const bid = async (value) => {
    if (busy) return;
    setBusy(true);
    const res = await run("tot/bid", { width: value }, { human: true });
    setBusy(false);
    if (res) setWidth("");
  };
  const quick = best != null ? [0.9, 0.75, 0.5].map((f) => Math.max(1, Math.floor((best * f) / 1))).filter((c, i, arr) => c < best && arr.indexOf(c) === i) : [];
  const asDollars = (c) => (c / 100).toFixed(2).replace(/\.00$/, "");
  return (
    <>
      <section className={cx("tot-best", mine && "mine")}>
        <div className="label">Tightest spread so far</div>
        <div className="tot-big">{best != null ? money(best) : "No bids"}</div>
        <div className="sub">{best != null ? (mine ? "That's you. Hold on, or go tighter." : `by ${tot.bids[0]?.name}`) : tot.maxWidthC != null ? `Open at ${money(tot.maxWidthC)} wide or tighter` : "Be the first to bid a width"}</div>
      </section>
      <Timer until={tot.bidEndsAt} now={now} label="Bidding closes in" />
      {!tot.bidEndsAt && <p className="hint">Bidding stays open until the host stops it.</p>}
      <p className="explain">
        Bid how wide a market you would make: the gap between the price you would buy at and the price you would sell at. The tightest bid wins, then quotes, and everyone else has to trade {tot.lot.toLocaleString()} with them.
      </p>
      <form
        className="bidrow"
        onSubmit={(e) => {
          e.preventDefault();
          if (w != null && !tooWide && !closed) bid(width.trim());
        }}
      >
        <div className="money-in">
          <span>$</span>
          <input className="field" inputMode="decimal" placeholder={best != null ? `under ${asDollars(best)}` : "width"} value={width} onChange={(e) => setWidth(e.target.value.replace(/[^\d.]/g, "").slice(0, 12))} />
        </div>
        <button className="cta" type="submit" disabled={busy || w == null || w < 1 || tooWide || closed}>
          Bid
        </button>
      </form>
      {tooWide && <p className="err">{best != null && w >= best ? `Go tighter than ${money(best)}.` : `Open at ${money(tot.maxWidthC)} or tighter.`}</p>}
      {quick.length > 0 && (
        <div className="chips mid">
          {quick.map((c) => (
            <button key={c} type="button" className="chip" disabled={busy || closed} onClick={() => bid(asDollars(c))}>
              {money(c)} wide
            </button>
          ))}
        </div>
      )}
      <h2>
        All bids <span className="count">{tot.bidCount}</span>
      </h2>
      {tot.bids.length === 0 && <p className="empty">Nobody has bid yet.</p>}
      <div className="list">
        {tot.bids.map((b, i) => (
          <div key={`${b.pid}-${b.t}`} className={cx("row static", i === 0 && "lead")}>
            <div className="grow">
              <div className="name small">
                {b.name}
                {b.pid === me.id && <span className="tag">you</span>}
              </div>
            </div>
            <div className="right">
              <div className="px">{money(b.widthC)} wide</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Quoting({ tot, now, run, asset }) {
  const [bid, setBid] = useState("");
  const [ask, setAsk] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  // typing the bid fills in the widest ask you're allowed, until you change the ask yourself
  useEffect(() => {
    if (touched) return;
    const b = cents(bid);
    setAsk(b == null ? "" : ((b + tot.widthC) / 100).toFixed(2).replace(/\.00$/, ""));
  }, [bid, touched, tot.widthC]);
  if (!tot.amWinner) {
    return (
      <>
        <section className="tot-best">
          <div className="label">Auction won at</div>
          <div className="tot-big">{money(tot.widthC)} wide</div>
          <div className="sub">by {tot.winnerName}</div>
        </section>
        <Timer until={tot.quoteEndsAt} now={now} label="Time to quote" />
        <p className="explain">
          {tot.winnerName} is choosing a bid and an ask on {asset?.name}, at most {money(tot.widthC)} apart. When the market appears you must buy at the ask or sell at the bid.
        </p>
        {tot.passed.length > 0 && <p className="hint">{tot.passed.join(", ")} did not quote in time.</p>}
      </>
    );
  }
  const b = cents(bid);
  const a = cents(ask);
  let problem = "";
  if (b == null || a == null) problem = "Type both prices.";
  else if (a <= b) problem = "Your ask has to be above your bid.";
  else if (a - b > tot.widthC) problem = `At most ${money(tot.widthC)} apart: you bid that.`;
  const post = async () => {
    if (busy || problem) return;
    setBusy(true);
    await run("tot/quote", { bid: bid.trim(), ask: ask.trim() }, { human: true });
    setBusy(false);
  };
  return (
    <>
      <section className="tot-best mine">
        <div className="label">You won at</div>
        <div className="tot-big">{money(tot.widthC)} wide</div>
        <div className="sub">Now quote your market on {asset?.name}</div>
      </section>
      <Timer until={tot.quoteEndsAt} now={now} label="Quote within" />
      <p className="explain">
        Everyone else must trade {tot.lot.toLocaleString()} with you: they sell to you at your bid or buy from you at your ask. You can end up owing cash or units; that is allowed here.
      </p>
      <div className="two">
        <label>
          <div className="label">Your bid (you buy at)</div>
          <div className="money-in">
            <span>$</span>
            <input className="field" inputMode="decimal" value={bid} autoFocus onChange={(e) => setBid(e.target.value.replace(/[^\d.]/g, "").slice(0, 14))} />
          </div>
        </label>
        <label>
          <div className="label">Your ask (you sell at)</div>
          <div className="money-in">
            <span>$</span>
            <input
              className="field"
              inputMode="decimal"
              value={ask}
              onChange={(e) => {
                setTouched(true);
                setAsk(e.target.value.replace(/[^\d.]/g, "").slice(0, 14));
              }}
            />
          </div>
        </label>
      </div>
      {bid && problem && <p className="err">{problem}</p>}
      <button className="cta" type="button" disabled={busy || !!problem} onClick={post}>
        {busy ? "Posting…" : "Post market"}
      </button>
    </>
  );
}

function Market({ tot }) {
  return (
    <section className="market">
      <div className="side sellside">
        <div className="label">Bid</div>
        <div className="tot-big">{money(tot.quote.bidC)}</div>
      </div>
      <div className="side buyside">
        <div className="label">Ask</div>
        <div className="tot-big">{money(tot.quote.askC)}</div>
      </div>
    </section>
  );
}

function Fills({ tot }) {
  return (
    <>
      <div className="tally">
        <span className="up">{tot.buys} bought</span>
        <span className="down">{tot.sells} sold</span>
        <span className="dim">{Math.max(0, tot.eligibleCount - tot.choices.length)} still deciding</span>
      </div>
      <div className="list">
        {tot.choices
          .slice()
          .sort((a, b) => b.t - a.t)
          .map((c) => (
            <div key={c.pid} className="row static">
              <div className="grow">
                <div className="name small">{c.name}</div>
                {c.forced && <div className="sub">coin flip</div>}
              </div>
              <div className="right">
                <div className={cx("px", c.side === "buy" ? "up" : "down")}>{c.side === "buy" ? `bought at ${money(tot.quote.askC)}` : `sold at ${money(tot.quote.bidC)}`}</div>
              </div>
            </div>
          ))}
      </div>
    </>
  );
}

function Trading({ tot, now, run, asset }) {
  const [busy, setBusy] = useState(false);
  const pick = async (side) => {
    if (busy) return;
    setBusy(true);
    await run("tot/choose", { side }, { human: true });
    setBusy(false);
  };
  const lot = tot.lot.toLocaleString();
  return (
    <>
      <p className="by">
        {tot.amWinner ? "Your market" : `${tot.winnerName}'s market`} on {asset?.name}
      </p>
      <Market tot={tot} />
      <Timer until={tot.tradeEndsAt} now={now} label={tot.amWinner ? "Trading closes in" : "Pick within"} />
      {tot.amWinner ? (
        <p className="explain">Everyone is trading with you now.</p>
      ) : tot.myChoice ? (
        <section className={cx("picked", tot.myChoice)}>
          You {tot.myChoice === "buy" ? "bought" : "sold"} {lot} at {money(tot.myChoice === "buy" ? tot.quote.askC : tot.quote.bidC)}. Waiting for the rest of the room.
        </section>
      ) : tot.amEligible ? (
        <>
          <p className="explain">You have to trade. Pick a side{tot.tradeEndsAt ? " before the clock runs out, or a coin is flipped for you" : ""}.</p>
          <div className="pair tall">
            <button className="cta sell" type="button" disabled={busy} onClick={() => pick("sell")}>
              <small>Sell {lot} at</small>
              {money(tot.quote.bidC)}
            </button>
            <button className="cta" type="button" disabled={busy} onClick={() => pick("buy")}>
              <small>Buy {lot} at</small>
              {money(tot.quote.askC)}
            </button>
          </div>
        </>
      ) : (
        <p className="explain">You weren't in the game when this market was quoted, so you sit this one out.</p>
      )}
      <h2>Trades</h2>
      <Fills tot={tot} />
    </>
  );
}

function Done({ tot, asset }) {
  const why = {
    nobids: "Nobody bid, so no market was made.",
    noquote: "Nobody who bid posted a market in time.",
    nobody: "There was nobody to trade against.",
    complete: null,
  }[tot.result];
  return (
    <>
      {tot.quote ? (
        <>
          <p className="by">
            {tot.winnerName}'s market on {asset?.name} ({money(tot.widthC)} wide bid)
          </p>
          <Market tot={tot} />
          {tot.amWinner && <p className="explain">It's over. Your trades are in your account.</p>}
          <Fills tot={tot} />
        </>
      ) : (
        <section className="tot-best">
          <div className="tot-big small">No market</div>
          <div className="sub">{why}</div>
        </section>
      )}
      <p className="hint">Waiting for the host to send everyone back to trading.</p>
    </>
  );
}
