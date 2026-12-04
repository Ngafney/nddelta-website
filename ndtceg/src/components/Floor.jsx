/**
 * The live trading floor: chart + wire, the three ladders, and the role /
 * book / boards column. Used by the game and, with demo data, the tutorial.
 * `data-tour` marks what the tutorial flies to.
 */
import React, { useRef } from "react";
import { bare, clsx } from "../util.js";
import Ladder from "./Ladder.jsx";
import SpotChart from "./SpotChart.jsx";
import { Headlines, RolePanel, Portfolio, Boards } from "./Live.jsx";
import { BOOKS, BOOK_ORDER } from "../../shared/rules.js";

export const SIZES = [1, 5, 10, 25, 50];

export default function Floor({ round, acct, market, boards, seatId, size, onSize, onOrder, onCancelLevel, onCancelId, onCancelAll, flash = {}, now = Date.now(), ladderEls = { current: {} }, mTab = "books", deskLocked = false }) {
  // During a theo blackout the ladders stay centred on the last theo seen, but the tag is hidden.
  const lastTheo = useRef({});
  if (round.theo) lastTheo.current = round.theo;
  const blackout = round.theoBlackout > 0;
  const refOf = (k) => (k === "fut" ? round.spotC : round.theo?.[k] ?? lastTheo.current[k] ?? null);
  return (
    <main className={clsx("floor", `m-${mTab}`)}>
      <section className="col left">
        <div className="panel chartpanel" data-tour="chart">
          <div className="panel-title">
            <span>📈 SPOT</span>
            <em>
              K = {bare(round.K, 0)} · {round.theo ? `σ left ±$${(round.theo.sd / 100).toFixed(2)}` : ""}
            </em>
          </div>
          <SpotChart round={round} height={230} />
        </div>
        <div data-tour="wire">
          <Headlines round={round} />
        </div>
      </section>

      <section className="col center">
        <div className="tradebar">
          <span className="lbl">LOTS</span>
          <div className="sizes" data-tour="sizes">
            {SIZES.map((n) => (
              <button key={n} className={clsx(size === n && "on")} onClick={() => onSize(n)}>
                {n}
              </button>
            ))}
          </div>
          <span className="hint">1 lot = 100 bbl · click LEFT to buy · RIGHT to sell</span>
          <button className="chip red" data-tour="cancelall" disabled={!acct.orders.length || deskLocked} onClick={onCancelAll}>
            CANCEL ALL ({acct.orders.length})
          </button>
        </div>
        <div className="ladders" data-tour="ladders">
          {BOOK_ORDER.map((k) => {
            const m = market[k];
            const meta = { ...round.books[k], color: BOOKS[k].color };
            const ref = refOf(k);
            const pos = acct.pos[k];
            return (
              <div key={k} data-tour={`book-${k}`} className={clsx("book", flash[k] && now - flash[k] < 900 && "hit")} ref={(el) => (ladderEls.current[k] = el)} style={{ "--book": BOOKS[k].color }}>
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
                      {k === "fut" ? "spot" : "theo"}{" "}
                      {k !== "fut" && blackout ? <b className="blackout">🙈 {Math.ceil(round.theoBlackout)}s</b> : <b>{ref == null ? "—" : bare(ref)}</b>}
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
                  refHidden={k !== "fut" && blackout}
                  K={round.K}
                  size={size}
                  onOrder={onOrder}
                  onCancel={onCancelLevel}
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
        <div data-tour="role">
          <RolePanel acct={acct} round={round} market={market} size={size} onQuick={(k, side, px) => px != null && onOrder(k, side, px)} />
        </div>
        <div data-tour="book">
          <Portfolio acct={acct} round={round} onCancel={onCancelId} onCancelAll={onCancelAll} />
        </div>
        <div data-tour="boards">
          <Boards boards={boards} mySeat={seatId} myRole={acct.role} />
        </div>
      </section>
    </main>
  );
}
