/* Delta Prep: Card Market Making. Two modes (Flash, Table), pure logic in PrepGames.cards._logic. */
(function () {
  'use strict';
  const GAMES = (typeof window !== 'undefined' && window.PrepGames) || {};

  // =====================================================================
  // PURE LOGIC (no DOM). Everything below until "UI" is unit-tested in node.
  // =====================================================================
  const L = {};
  L.SUITS = ['♠', '♥', '♦', '♣'];
  L.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  L.gauss = function (r) { let u = 0; while (!u) u = r(); const v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  L.makeDeck = function () { const d = []; for (let r = 2; r <= 14; r++) for (let s = 0; s < 4; s++) d.push({ r, s }); return d; };
  L.val = (c, aceHigh) => (c.r === 14 && !aceHigh ? 1 : c.r);
  L.label = (r) => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[r] || String(r);
  L.sum = (a) => a.reduce((x, y) => x + y, 0);

  L.MODES = {
    flash: { id: 'flash', players: 1, priv: 1, board: 3, rounds: 20, flashMs: { easy: 1600, medium: 1000, hard: 700 }, decideSec: { easy: 8, medium: 5, hard: 3.5 } },
    table: { id: 'table', players: 4, priv: 2, board: 3, shown: [0, 2, 3], names: ['Deal', 'Reveal 1', 'Reveal 2'], rounds: 8, start: 1000, minSp: 1, maxSp: 10, maxUnits: 10, takeSec: 0, quoteSec: 0, peekMs: 0 }
  };
  L.DIFF = { easy: { sharp: 0.35 }, medium: { sharp: 0.65 }, hard: { sharp: 1 } };
  L.totalCards = (cfg) => cfg.players * cfg.priv + cfg.board;

  L.deal = function (cfg, rand) {
    const d = L.makeDeck();
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = d[i]; d[i] = d[j]; d[j] = t; }
    const hands = []; let k = 0;
    for (let p = 0; p < cfg.players; p++) { hands.push(d.slice(k, k + cfg.priv)); k += cfg.priv; }
    return { hands, board: d.slice(k, k + cfg.board) };
  };
  L.contract = function (hands, board, aceHigh) {
    let s = 0; hands.forEach((h) => h.forEach((c) => { s += L.val(c, aceHigh); })); board.forEach((c) => { s += L.val(c, aceHigh); }); return s;
  };

  // unseen deck stats given known cards
  L.unseen = function (known, aceHigh) {
    const seen = new Set(known.map((c) => c.r * 4 + c.s)); const vals = [];
    for (let r = 2; r <= 14; r++) for (let s = 0; s < 4; s++) if (!seen.has(r * 4 + s)) vals.push(L.val({ r }, aceHigh));
    const n = vals.length, mean = L.sum(vals) / n;
    const varr = L.sum(vals.map((v) => (v - mean) * (v - mean))) / n;
    return { n, mean, varr, vals };
  };
  // everything a player knows: fair value of contract, spread, worst/best case
  L.view = function (known, cfg, aceHigh) {
    const total = L.totalCards(cfg); const u = L.unseen(known, aceHigh); const k = total - known.length;
    const sumKnown = L.sum(known.map((c) => L.val(c, aceHigh)));
    const vs = u.vals.slice().sort((a, b) => a - b);
    const fpc = u.n > 1 ? (u.n - k) / (u.n - 1) : 1;
    return {
      total, nUnk: k, sumKnown, ev: u.mean, varr: u.varr, fair: sumKnown + k * u.mean, sd: Math.sqrt(Math.max(0, k * u.varr * fpc)),
      min: sumKnown + L.sum(vs.slice(0, k)), max: sumKnown + L.sum(vs.slice(vs.length - k)), unseen: u
    };
  };
  // max units for a trade, limited by worst-case loss against balance
  L.cap = function (cfg, view, side, price, balance) {
    const wc = Math.max(1, side === 'buy' ? price - view.min : view.max - price);
    return Math.max(1, Math.min(cfg.maxUnits, Math.floor(Math.max(balance, 0) / wc)));
  };

  // ---- Bayes: infer a market maker's private-hand sum from quote midpoints
  L.posterior = function (prior, obs, sigma) {
    let prec = 1 / prior.v, num = prior.mean / prior.v;
    obs.forEach((x) => { prec += 1 / (sigma * sigma); num += x / (sigma * sigma); });
    return { mean: num / prec, v: 1 / prec };
  };
  L.sigmaQ = (sharp) => 4.5 - 3 * sharp;
  // quotes: [{mid, shownSum, shownCount}] from the market maker (public info)
  L.impliedHand = (q, cfg, ev) => q.mid - q.shownSum - ev * (L.totalCards(cfg) - cfg.priv - q.shownCount);
  L.mmHandEstimate = function (view, cfg, quotes, sharp) {
    const prior = { mean: cfg.priv * view.ev, v: Math.max(0.01, cfg.priv * view.varr) };
    const lo = cfg.priv * 2, hi = cfg.priv * 14;
    const obs = quotes.map((q) => Math.min(hi, Math.max(lo, L.impliedHand(q, cfg, view.ev))));
    return L.posterior(prior, obs, L.sigmaQ(sharp));
  };

  // ---- bot personalities
  L.TYPES = {
    nit: { name: 'Ned', label: 'Nit', blurb: 'Trades only with a clear edge', noise: 1, th: 2.5 },
    maniac: { name: 'Max', label: 'Maniac', blurb: 'Big size on noise', noise: 6, th: 0.3 },
    sharp: { name: 'Sage', label: 'Sharp', blurb: 'Reads your quotes', noise: 0.6, th: 0.5 },
    copycat: { name: 'Cory', label: 'Copycat', blurb: 'Copies the midpoint', noise: 1.5, th: 1.5 }
  };
  L.botNoise = (type, sharp) => L.TYPES[type].noise * (1.8 - 1.2 * sharp);
  // bot's fair value for the contract (own cards + public + inference), with personality noise
  L.botFair = function (bot, known, v, c) {
    let fair = v.fair; const qs = c.quotes || [];
    if (qs.length && c.mmSeat !== c.seat) {
      if (bot.type === 'sharp') {
        const post = L.mmHandEstimate(v, c.cfg, qs, bot.sharp);
        fair = v.sumKnown + post.mean + (v.nUnk - c.cfg.priv) * v.ev;
      } else if (bot.type === 'copycat') {
        fair = 0.65 * qs[qs.length - 1].mid + 0.35 * v.fair;
      }
    }
    return fair + L.gauss(c.rand) * L.botNoise(bot.type, bot.sharp);
  };
  // pure decision: given the bot's fair and a quote, trade or pass
  L.decide = function (type, fair, quote, caps, sharp) {
    const eb = fair - quote.ask, es = quote.bid - fair;
    const side = eb >= es ? 'buy' : 'sell'; const edge = side === 'buy' ? eb : es;
    if (!(edge > L.TYPES[type].th)) return null;
    const cap = side === 'buy' ? caps.buy : caps.sell; let size;
    if (type === 'nit') size = Math.min(cap, 5, 1 + Math.floor(edge / 2));
    else if (type === 'maniac') size = Math.min(cap, Math.max(1, Math.round(3 + edge * 2)));
    else if (type === 'sharp') size = Math.min(cap, Math.max(1, Math.round(edge * 1.5 * (0.5 + 0.5 * sharp))));
    else size = Math.min(cap, 3, 1 + Math.floor(edge / 2));
    return { side, size: Math.max(1, size), edge };
  };
  // c: {cfg, aceHigh, hands, board, shown, quote, quotes, mmSeat, balance, rand}
  L.botTrade = function (bot, seat, c) {
    const known = c.hands[seat].concat(c.board.slice(0, c.shown));
    const v = L.view(known, c.cfg, c.aceHigh);
    const fair = L.botFair(bot, known, v, Object.assign({ seat }, c));
    const caps = { buy: L.cap(c.cfg, v, 'buy', c.quote.ask, c.balance), sell: L.cap(c.cfg, v, 'sell', c.quote.bid, c.balance) };
    const d = L.decide(bot.type, fair, c.quote, caps, bot.sharp);
    return d ? { side: d.side, size: d.size, fair, price: d.side === 'buy' ? c.quote.ask : c.quote.bid } : { side: null, size: 0, fair };
  };
  // bot as market maker: returns {bid, ask, fair}
  L.botQuote = function (bot, seat, c) {
    const known = c.hands[seat].concat(c.board.slice(0, c.shown));
    const v = L.view(known, c.cfg, c.aceHigh); const r = c.rand; const cfg = c.cfg;
    const mmNoise = { nit: 1, maniac: 3, sharp: 0.4, copycat: 1.2 }[bot.type] * (1.8 - 1.2 * bot.sharp);
    let mid = v.fair + L.gauss(r) * mmNoise;
    if (bot.type === 'copycat' && c.lastMid != null) mid = 0.7 * c.lastMid + 0.3 * mid;
    let w;
    if (bot.type === 'nit') w = 4 + Math.round(v.sd / 5);
    else if (bot.type === 'sharp') w = 1 + Math.round(v.sd / 4);
    else if (bot.type === 'copycat') w = 3;
    else w = 1 + Math.floor(r() * 7);
    w = Math.max(cfg.minSp, Math.min(cfg.maxSp, w));
    const bid = Math.round(mid - w / 2);
    return { bid, ask: bid + w, fair: v.fair };
  };
  // trades: [{taker, mm, side, size, price}] -> pnl per player (zero-sum)
  L.settle = function (trades, V, n) {
    const p = new Array(n).fill(0);
    trades.forEach((t) => {
      const x = t.size * (t.side === 'buy' ? V - t.price : t.price - V);
      p[t.taker] += x; p[t.mm] -= x;
    });
    return p;
  };
  L.tradePnl = (t, V) => t.size * (t.side === 'buy' ? V - t.price : t.price - V);
  L.fmt = (n) => { const x = Math.round(n * 10) / 10; return (x > 0 ? '+' : '') + x; };
  L.handText = function (cards, aceHigh) {
    const lab = (r) => (r === 14 && !aceHigh ? 'A' : L.label(r));
    const plural = (r) => ({ 14: 'aces', 13: 'kings', 12: 'queens', 11: 'jacks' })[r] || (r + 's');
    if (cards.length === 1) return 'a ' + lab(cards[0].r);
    if (cards.length === 2 && cards[0].r === cards[1].r) return 'two ' + plural(cards[0].r);
    return cards.map((c) => lab(c.r)).join(' and ');
  };
  L.leak = function (rec, stage) {
    if (stage === 0) return 'quoted';
    const a = rec.stages[stage].quote, b = rec.stages[stage - 1].quote;
    const wa = a.ask - a.bid, wb = b.ask - b.bid;
    if (wa > wb) return 'widened'; if (wa < wb) return 'tightened';
    const d = (a.bid + a.ask) / 2 - (b.bid + b.ask) / 2;
    return d >= 2 ? 'moved up' : d <= -2 ? 'moved down' : 'held steady';
  };
  // rec: {mm, V, hands, board, stages:[{quote, fairMe}], trades:[{stage,taker,mm,side,size,price,fair}], pnl}
  L.coach = function (rec, aceHigh) {
    const V = rec.V, me = 0;
    if (rec.mm === me) {
      const vol = rec.stages.map((s, i) => rec.trades.filter((t) => t.stage === i).reduce((a, t) => a + t.size, 0));
      let bi = 0; vol.forEach((x, i) => { if (x > vol[bi]) bi = i; }); if (!vol[bi]) bi = rec.stages.length - 1;
      const st = rec.stages[bi]; const q = st.quote; const mid = (q.bid + q.ask) / 2;
      let s = 'You quoted ' + q.bid + '-' + q.ask + ' around a true ' + V;
      const n = rec.trades.length;
      if (V > q.ask) s += n ? ': the bots lifted your offer.' : ': nobody lifted your offer.';
      else if (V < q.bid) s += n ? ': the bots hit your bid.' : ': nobody hit your bid.';
      else s += ': the sum landed inside your market.';
      const off = mid - st.fairMe;
      if (Math.abs(off) >= 2.5) s += ' Your mid was ' + Math.abs(Math.round(off)) + (off > 0 ? ' above' : ' below') + ' your fair ' + Math.round(st.fairMe) + '.';
      else if (q.ask - q.bid >= 8) s += ' A wide market is safe but earns little.';
      return s;
    }
    const mine = rec.trades.filter((t) => t.taker === me);
    if (!mine.length) {
      let best = 0, bq = null;
      rec.stages.forEach((st) => { if (!st.quote) return; const e = Math.max(st.fairMe - st.quote.ask, st.quote.bid - st.fairMe); if (e > best) { best = e; bq = st.quote; } });
      return best >= 2 ? 'You passed with ' + (Math.round(best * 10) / 10) + ' of edge on ' + bq.bid + '-' + bq.ask + ' (true ' + V + ').' : 'Fair pass: no real edge on this market (true ' + V + ').';
    }
    const t = mine.slice().sort((a, b) => Math.abs(L.tradePnl(b, V)) - Math.abs(L.tradePnl(a, V)))[0];
    const edge = t.side === 'buy' ? t.fair - t.price : t.price - t.fair; const p = L.tradePnl(t, V);
    let s = 'You ' + (t.side === 'buy' ? 'bought ' : 'sold ') + t.size + ' at ' + t.price + ', true ' + V + ': ' + L.fmt(p) + '.';
    if (edge >= 1) s += p < 0 ? ' Good price, bad luck.' : ' Edge paid.';
    else s += ' Fair was ' + Math.round(t.fair) + ', so no edge.';
    return s;
  };
  L.debrief = function (rec, seat, bot, aceHigh) {
    const nm = bot.name, hand = L.handText(rec.hands[seat], aceHigh), pn = L.fmt(rec.pnl[seat]);
    if (rec.mm === seat) {
      const q = rec.stages[rec.stages.length - 1].quote; const n = rec.trades.length;
      return nm + ' quoted ' + q.bid + '-' + q.ask + ' holding ' + hand + ', true ' + V0(rec) + '. ' + (n ? n + ' trade' + (n > 1 ? 's' : '') + ', ' + pn + '.' : 'No takers, ' + pn + '.');
    }
    const ts = rec.trades.filter((t) => t.taker === seat);
    if (!ts.length) return nm + ' passed holding ' + hand + '. ' + ({ nit: 'Waiting for real edge.', maniac: 'Rare calm.', sharp: 'Saw no edge in your quote.', copycat: 'Quote matched the crowd.' })[bot.type];
    const t = ts[0]; const verb = t.side === 'buy' ? 'bought' : 'sold';
    let s = nm + ' ' + verb + ' ' + t.size + ' at ' + t.price;
    if (rec.mm === 0) s += t.stage > 0 ? ' after you ' + L.leak(rec, t.stage) : ' on your quote';
    s += ': held ' + hand + ', ' + pn + '.';
    if (bot.type === 'maniac' && rec.pnl[seat] < 0) s += ' Sized up on noise.';
    if (bot.type === 'sharp' && rec.mm === 0 && rec.pnl[seat] > 0) s += ' Your quote leaked it.';
    if (bot.type === 'copycat') s += ' Followed the midpoint.';
    return s;
  };
  function V0(rec) { return rec.V; }
  L.rank = (arr) => arr.map((x, i) => ({ i, x })).sort((a, b) => b.x - a.x).map((o) => o.i);


  // ---- Flash drill: one known card + 3 flashed cards, then a mispriced market
  L.flashMarket = function (V, rand, diff) {
    const m = { easy: 5, medium: 3, hard: 2 }[diff] || 3; const r = rand();
    const e = 1 + Math.floor(rand() * m); const w = 1 + Math.floor(rand() * 6);
    if (r < 0.42) { const ask = V - e; return { bid: ask - w, ask, correct: 'buy' }; }
    if (r < 0.84) { const bid = V + e; return { bid, ask: bid + w, correct: 'sell' }; }
    const w2 = Math.max(2, w); const bid = V - Math.floor(rand() * (w2 + 1)); return { bid, ask: bid + w2, correct: 'pass' };
  };
  L.flashCorrect = (V, q) => (V > q.ask ? 'buy' : V < q.bid ? 'sell' : 'pass');
  L.flashPoints = function (ok, streak, frac) { return ok ? 100 + Math.round(50 * Math.max(0, Math.min(1, frac))) + 10 * Math.min(streak, 10) : -50; };

  // =====================================================================
  // UI (browser only)
  // =====================================================================
  const CSS = `
.cmm{--cr:#c62828;position:relative}
.cmm *{box-sizing:border-box}
.cmm input{height:auto}
.cmm-menu{display:grid;gap:16px;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);align-items:start;animation:cmmIn .35s ease both}
@media(max-width:760px){.cmm-menu{grid-template-columns:1fr}}
@keyframes cmmIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.cmm-tog{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:14px;cursor:pointer}
.cmm-big{padding:13px 22px;font-size:16px;justify-content:center}
.cmm-best{display:flex;gap:8px;flex-wrap:wrap}
.cmm-top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.cmm-timer{height:5px;margin-bottom:12px;opacity:.9}
.cmm-timer>i{transition:none;background:var(--gold)}
.cmm-timer.low>i{background:var(--bad)}
.cmm-main{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(250px,1fr);gap:14px;align-items:start}
@media(max-width:880px){.cmm-main{grid-template-columns:1fr}}
.cmm-left,.cmm-right{display:grid;gap:12px;min-width:0}
.cmm-seats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
@media(max-width:560px){.cmm-seats{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cmm-seat{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:9px 10px;display:grid;gap:4px;transition:border-color .25s,box-shadow .25s,transform .25s;min-height:104px;align-content:start}
.cmm-seat.mm{border-color:var(--gold);box-shadow:0 0 0 3px rgba(201,151,0,.18)}
.cmm-seat.act{transform:translateY(-2px)}
.cmm-seat .nm{display:flex;align-items:center;gap:6px;font-weight:700;font-size:14px}
.cmm-seat .av{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:800;color:#fff;flex:none}
.cmm-seat .sp{margin-left:auto;font-size:11px;font-weight:700;color:var(--gold)}
.cmm-seat .pl{font-variant-numeric:tabular-nums;font-weight:700;font-size:13px}
.cmm-seat .ac{font-size:12px;color:var(--muted);min-height:16px;transition:color .2s}
.cmm-seat .mini{display:flex;gap:4px;min-height:34px}
.pos{color:var(--ok)} .neg{color:var(--bad)}
.cmm-felt{display:grid;gap:10px;padding:16px;background:linear-gradient(160deg,color-mix(in srgb,var(--card) 88%,var(--ok) 12%),var(--card))}
.cmm-felt .lbl{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.cmm-cards{display:flex;gap:10px;flex-wrap:wrap;min-height:96px;align-items:center}
.cmm-card{--w:64px;width:var(--w);height:calc(var(--w)*1.4);perspective:700px;flex:none}
.cmm-card.sm{--w:24px}
.cmm-card .in{position:relative;width:100%;height:100%;transform-style:preserve-3d;transform:rotateY(180deg);transition:transform .6s cubic-bezier(.2,.8,.2,1)}
.cmm-card.up .in{transform:none}
.cmm-card .f,.cmm-card .b{position:absolute;inset:0;border-radius:calc(var(--w)*.13);backface-visibility:hidden;-webkit-backface-visibility:hidden}
.cmm-card .f{background:#fffdf8;color:#1b1f2a;border:1px solid #d9d3c4;box-shadow:0 2px 6px rgba(0,0,0,.18);display:grid;place-items:center;font-family:Georgia,'Times New Roman',serif}
.cmm-card .f.red{color:#c62828}
.cmm-card .f i{position:absolute;left:calc(var(--w)*.1);top:calc(var(--w)*.06);font-style:normal;font-weight:700;font-size:calc(var(--w)*.3);line-height:1;text-align:center}
.cmm-card .f i s{display:block;text-decoration:none;font-size:calc(var(--w)*.24);margin-top:1px}
.cmm-card .f i.br{left:auto;top:auto;right:calc(var(--w)*.1);bottom:calc(var(--w)*.06);transform:rotate(180deg)}
.cmm-card .f b{font-size:calc(var(--w)*.62);font-weight:400}
.cmm-card .b{transform:rotateY(180deg);border:2px solid #fffdf8;box-shadow:0 2px 6px rgba(0,0,0,.25);background:repeating-linear-gradient(45deg,#14305c 0 5px,#1c4180 5px 10px)}
.cmm-card .b:after{content:'';position:absolute;inset:calc(var(--w)*.09);border:1px solid rgba(255,212,94,.7);border-radius:calc(var(--w)*.07)}
.cmm-card.sm .f i,.cmm-card.sm .f b{font-size:10px}
.cmm-card.sm .f i s,.cmm-card.sm .f i.br{display:none}
.cmm-card.sm .f b{font-size:12px}
.cmm-card.sm .f i{position:static}
.cmm-card.slot .in{transition-delay:0s}
.cmm-card.flipin{animation:cmmDeal .45s cubic-bezier(.2,1.4,.4,1) both}
@keyframes cmmDeal{from{transform:translateY(-14px) scale(.9);opacity:0}to{transform:none;opacity:1}}
.cmm-panel{min-height:150px;display:grid;gap:10px;align-content:start}
.cmm-qrow{display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:end}
.cmm-num label{display:block;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:4px}
.cmm-num input{width:100%;font-size:30px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums;padding:8px 6px;-moz-appearance:textfield}
.cmm-num input::-webkit-outer-spin-button,.cmm-num input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.cmm-sp{text-align:center;color:var(--muted);font-size:12px;padding-bottom:14px}
.cmm-sp b{display:block;font-size:20px;color:var(--ink)}
.cmm-mkt{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cmm-px{border:1px solid var(--line);border-radius:12px;padding:10px;text-align:center}
.cmm-px small{display:block;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.cmm-px b{font-size:34px;font-weight:600;font-variant-numeric:tabular-nums;line-height:1.15}
.cmm-sizes{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.cmm-sizes .chip{cursor:pointer;padding:5px 12px;font-size:14px;transition:all .15s}
.cmm-sizes .chip.on{background:var(--ink);color:var(--card);border-color:var(--ink)}
.cmm-sizes input{width:70px;padding:5px 8px;font-size:14px}
.cmm-act{display:grid;grid-template-columns:1fr 1fr auto;gap:8px}
.cmm-act .btn{justify-content:center;padding:12px;font-size:15px;transition:transform .12s,box-shadow .18s,border-color .18s}
.cmm-act .btn:active{transform:scale(.97)}
.cmm-act .btn.sel{box-shadow:0 0 0 3px rgba(201,151,0,.35);border-color:var(--gold)}
.cmm-act .buy{color:var(--ok)} .cmm-act .sell{color:var(--bad)}
.cmm-act .btn small{font-weight:500;opacity:.75}
.cmm-hint{font-size:12.5px;color:var(--muted)}
.cmm-dots i{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--muted);margin-right:3px;animation:cmmDot 1s infinite}
.cmm-dots i:nth-child(2){animation-delay:.15s}.cmm-dots i:nth-child(3){animation-delay:.3s}
@keyframes cmmDot{0%,80%,100%{opacity:.25;transform:scale(.8)}40%{opacity:1;transform:scale(1.1)}}
.cmm-tape h3,.cmm-aid h3{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:8px}
.cmm-tape .list{display:grid;gap:3px;max-height:340px;overflow:auto;font-size:13px}
.cmm-tape .it{display:flex;gap:8px;padding:5px 8px;border-radius:8px;animation:cmmIn .3s ease both;font-variant-numeric:tabular-nums}
.cmm-tape .it.q{background:var(--gold-soft)}
.cmm-tape .it.h{color:var(--muted);font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:6px 8px 2px}
.cmm-tape .it .r{margin-left:auto;font-weight:700}
.cmm-ranks{display:grid;grid-template-columns:repeat(13,1fr);gap:3px;margin:8px 0}
.cmm-ranks div{text-align:center;font-size:11px;font-weight:700;border-radius:5px;padding:3px 0;background:var(--line);transition:opacity .3s,background .3s}
.cmm-ranks div span{display:block;font-weight:500;font-size:10px;color:var(--muted)}
.cmm-ranks div.o{opacity:.3}
.cmm-fair{display:flex;align-items:baseline;gap:8px}
.cmm-fair b{font-size:28px;font-variant-numeric:tabular-nums}
.cmm-rc{display:grid;gap:10px}
.cmm-v{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cmm-v b{font-size:32px;font-variant-numeric:tabular-nums}
.cmm-rc ul{margin:0;padding:0;list-style:none;display:grid;gap:5px;font-size:13px}
.cmm-rc li{padding:6px 9px;border-radius:8px;background:var(--bg);border:1px solid var(--line)}
.cmm-rc li em{font-style:normal;font-weight:700}
.cmm-res{max-width:640px;margin:0;display:grid;gap:14px}
.cmm-big-n{font-size:46px;font-weight:650;font-variant-numeric:tabular-nums;line-height:1}
.cmm-stand{display:grid;gap:8px}
.cmm-stand .r{display:grid;grid-template-columns:26px 1fr auto;gap:10px;align-items:center;animation:cmmIn .4s ease both}
.cmm-stand .r.me{font-weight:800}
.cmm-stand .bar{height:6px;margin-top:4px}
.cmm-stand .bar>i{background:var(--navy)}
:root[data-theme=dark] .cmm-stand .bar>i{background:var(--gold)}
.cmm-stand .bar>i.n{background:var(--bad)}
.cmm-lb{width:100%;border-collapse:collapse;font-size:14px}
.cmm-lb td{padding:6px 8px;border-bottom:1px solid var(--line)} .cmm-lb tr.me td{background:var(--gold-soft);font-weight:700}
`;

  let S = null; // live session
  const P = () => window.PrepApp;
  const esc = (s) => P().esc(s);
  const BKEY = 'prep_cards_best_v1', PKEY = 'prep_cards_prefs_v1';
  const ls = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  const COLORS = { nit: '#4c78c9', maniac: '#d9534f', sharp: '#12805c', copycat: '#8e6ad8' };

  function cardHTML(c, aceHigh, cls) {
    const lab = c.r === 14 && !aceHigh ? 'A' : L.label(c.r); const red = c.s === 1 || c.s === 2 ? ' red' : ''; const su = L.SUITS[c.s];
    return '<div class="cmm-card ' + (cls || '') + '"><div class="in"><div class="f' + red + '"><i>' + lab + '<s>' + su + '</s></i><b>' + su + '</b><i class="br">' + lab + '<s>' + su + '</s></i></div><div class="b"></div></div></div>';
  }
  const hx = (html) => P().h(html);
  const q = (sel) => S.root.querySelector(sel);
  const wait = (ms) => new Promise((res) => { const id = setTimeout(() => { S.timers.delete(id); res(); }, ms); S.timers.add(id); });

  function mount(el) {
    if (!document.getElementById('cmm-style')) { const st = document.createElement('style'); st.id = 'cmm-style'; st.textContent = CSS; document.head.appendChild(st); }
    const prefs = ls.get(PKEY, { mode: 'flash', diff: 'medium', aceHigh: true });
    S = { root: hx('<div class="cmm"></div>'), timers: new Set(), pending: null, dead: false, prefs, tmr: null };
    el.appendChild(S.root);
    S.kd = (e) => onKey(e); document.addEventListener('keydown', S.kd, true);
    showMenu();
  }
  function unmount() {
    if (!S) return; S.dead = true; S.timers.forEach(clearTimeout); clearTimeout(S.tmr);
    document.removeEventListener('keydown', S.kd, true); S = null;
  }

  // ---------------------------------------------------------------- menu
  function bestList(mode, diff) { return (ls.get(BKEY, {})[mode + ':' + diff]) || []; }
  function showMenu() {
    S.pending = null; const pr = S.prefs;
    const seg = (key, items) => '<div class="cmm-seg" data-k="' + key + '">' + items.map((i) => '<button data-v="' + i[0] + '" class="' + (pr[key] === i[0] ? 'on' : '') + '">' + i[1] + (i[2] ? '<small>' + i[2] + '</small>' : '') + '</button>').join('') + '</div>';
    S.root.innerHTML = '<div class="cmm-menu"><div class="card" style="display:grid;gap:14px">' +
      seg('mode', [['flash', 'Flash', 'Reflex drill'], ['table', 'Table', 'Read the room']]) +
      seg('diff', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]) +
      '<label class="cmm-tog"><input type="checkbox" id="ace"' + (pr.aceHigh ? ' checked' : '') + '> Ace high (14). Off makes Ace 1.</label>' +
      '<div class="muted" id="tut"></div>' +
      '<button class="btn primary cmm-big" id="go">Start <span class="kbd">Enter</span></button>' +
      '<div class="cmm-hint">Keys: B or right arrow = buy, S or left arrow = sell, P = pass.</div></div>' +
      '<div class="card" id="best"></div></div>';
    const paint = () => {
      const m = L.MODES[pr.mode];
      q('#tut').textContent = pr.mode === 'flash'
        ? 'Your card + 3 flashed cards = the sum. Hit the bid or lift the ask. Fast.'
        : 'Contract = sum of all ' + L.totalCards(m) + ' cards: 2 each plus 3 shared. You take turns as market maker (MM). Your quotes leak your hand, and the bots hold cards you cannot see, so very tight spreads lose money.';
      const b = bestList(pr.mode, pr.diff);
      q('#best').innerHTML = '<h3 style="margin:0 0 8px">Best ' + pr.mode + ' / ' + pr.diff + '</h3>' + (b.length ? '<table class="cmm-lb">' + b.map((x, i) => '<tr><td>' + (i + 1) + '</td><td class="' + (x.s >= 0 ? 'pos' : 'neg') + '">' + L.fmt(x.s) + '</td><td class="muted">' + esc(x.d) + '</td></tr>').join('') + '</table>' : '<span class="muted">No runs yet.</span>');
      S.root.querySelectorAll('.cmm-seg').forEach((sg) => sg.querySelectorAll('button').forEach((bt) => bt.classList.toggle('on', pr[sg.dataset.k] === bt.dataset.v)));
    };
    S.root.querySelectorAll('.cmm-seg button').forEach((bt) => { bt.onclick = () => { pr[bt.parentNode.dataset.k] = bt.dataset.v; ls.set(PKEY, pr); paint(); }; });
    q('#ace').onchange = (e) => { pr.aceHigh = e.target.checked; ls.set(PKEY, pr); };
    q('#go').onclick = startGame;
    S.pending = { kind: 'menu', key: (e) => { if (e.key === 'Enter') { startGame(); return true; } } };
    paint();
  }

  // ---------------------------------------------------------------- game shell
  function startGame() {
    const pr = S.prefs; if (pr.mode === 'flash') return startFlash();
    const cfg = Object.assign({}, L.MODES[pr.mode]); const sharp = L.DIFF[pr.diff].sharp;
    const types = Object.keys(L.TYPES).sort(() => Math.random() - 0.5).slice(0, 3);
    const bots = [null].concat(types.map((t) => ({ type: t, name: L.TYPES[t].name, sharp })));
    S.g = { cfg, aceHigh: pr.aceHigh, diff: pr.diff, mode: pr.mode, bots, pnl: [0, 0, 0, 0], recs: [], round: 0, sharp };
    const g = S.g; g.ev0 = L.unseen([], g.aceHigh).mean;
    S.root.innerHTML =
      '<div class="cmm-top"><div class="row"><span class="chip" id="rn"></span><span class="chip" id="sg"></span><span class="chip" id="ps" title="Your net position this round, in lots. It resets each round."></span></div>' +
      '<div class="row"><span class="chip" id="pl" style="font-size:14px"></span><button class="btn ghost" id="qt" style="padding:4px 10px">Quit</button></div></div>' +
      '<div class="bar cmm-timer"><i style="width:0"></i></div>' +
      '<div class="cmm-main"><div class="cmm-left"><div class="cmm-seats"></div>' +
      '<div class="card cmm-felt"><div class="lbl">Board</div><div class="cmm-cards" id="board"></div><div class="lbl">You</div><div class="cmm-cards" id="hand"></div></div>' +
      '<div class="card cmm-panel" id="panel"></div></div>' +
      '<div class="cmm-right">' + (g.mode === 'table' ? '<div class="card cmm-aid" id="aid"></div>' : '') + '<div class="card cmm-tape"><h3>Tape</h3><div class="list" id="tape"></div></div></div></div>';
    q('#qt').onclick = () => { stopTimer(); S.timers.forEach(clearTimeout); S.timers.clear(); S.gen = (S.gen || 0) + 1; showMenu(); };
    S.gen = (S.gen || 0) + 1; const gen = S.gen;
    S.alive = () => !S.dead && S.gen === gen;
    renderSeats(); updateHead(); loop(gen);
  }
  async function loop(gen) {
    const g = S.g;
    try {
      for (let r = 0; r < g.cfg.rounds; r++) { g.round = r; await playRound(r); if (!S.alive()) return; }
      if (S.alive()) showResults();
    } catch (e) { if (S && S.alive && S.alive()) { console.error(e); } }
  }
  const dead = () => !S || !S.alive();

  function updateHead(stageName) {
    const g = S.g;
    q('#rn').textContent = 'Round ' + Math.min(g.round + 1, g.cfg.rounds) + '/' + g.cfg.rounds;
    q('#sg').textContent = stageName || ''; q('#sg').style.display = stageName ? '' : 'none';
    const pl = q('#pl'); pl.innerHTML = 'P&amp;L <b class="' + (g.pnl[0] >= 0 ? 'pos' : 'neg') + '">' + L.fmt(g.pnl[0]) + '</b>';
    const pos = g.pos || 0; q('#ps').textContent = 'Pos ' + (pos > 0 ? '+' : '') + pos;
  }
  function renderSeats(opts) {
    const g = S.g; opts = opts || {};
    const names = ['You'].concat(g.bots.slice(1).map((b) => b.name));
    const html = names.map((nm, i) => {
      const b = g.bots[i]; const col = i === 0 ? '#c99700' : COLORS[b.type];
      const tag = i > 0 && g.diff === 'easy' ? '<span class="chip" style="font-size:10px;padding:0 6px">' + L.TYPES[b.type].label + '</span>' : '';
      return '<div class="cmm-seat' + (g.mm === i ? ' mm' : '') + '" data-i="' + i + '"><div class="nm"><span class="av" style="background:' + col + '">' + nm[0] + '</span>' + esc(nm) + tag + (g.mm === i ? '<span class="sp">MM</span>' : '') + '</div>' +
        '<div class="pl ' + (g.pnl[i] >= 0 ? 'pos' : 'neg') + '">' + L.fmt(g.pnl[i]) + '</div><div class="mini"></div><div class="ac"></div></div>';
    }).join('');
    q('.cmm-seats').innerHTML = html;
    if (g.hands) for (let i = 1; i < 4; i++) q('.cmm-seat[data-i="' + i + '"] .mini').innerHTML = g.hands[i].map((c) => cardHTML(c, g.aceHigh, 'sm' + (g.revealed ? ' up' : ''))).join('');
  }
  function seatSay(i, text, cls) {
    const e = q('.cmm-seat[data-i="' + i + '"]'); if (!e) return; const a = e.querySelector('.ac'); a.textContent = text; a.style.color = cls === 'pos' ? 'var(--ok)' : cls === 'neg' ? 'var(--bad)' : '';
    e.classList.add('act'); setTimeout(() => e.classList.remove('act'), 500);
  }
  function tape(html, cls) { const d = hx('<div class="it ' + (cls || '') + '">' + html + '</div>'); const t = q('#tape'); t.appendChild(d); t.scrollTop = t.scrollHeight; }
  function panel(html) { const p = q('#panel'); p.innerHTML = html; return p; }
  function thinking(text) { panel('<div class="muted"><span class="cmm-dots"><i></i><i></i><i></i></span> ' + esc(text) + '</div>'); }

  // timers
  function startTimer(sec, onEnd) {
    stopTimer(); const bar = q('.cmm-timer'), i = bar.firstElementChild;
    i.style.transition = 'none'; i.style.width = '100%'; void i.offsetWidth; i.style.transition = 'width ' + sec + 's linear'; i.style.width = '0%';
    S.tmr = setTimeout(onEnd, sec * 1000); if (sec > 8) S.low = setTimeout(() => bar.classList.add('low'), (sec - 4) * 1000);
  }
  function stopTimer() {
    if (!S) return; clearTimeout(S.tmr); clearTimeout(S.low); const bar = q('.cmm-timer'); if (!bar) return; bar.classList.remove('low');
    const i = bar.firstElementChild; i.style.transition = 'none'; i.style.width = '0%';
  }

  // ---------------------------------------------------------------- round
  function myKnown(g, shown) { return g.hands[0].concat(g.board.slice(0, shown)); }
  function renderAid(g, shown) {
    const a = q('#aid'); if (!a) return; const known = myKnown(g, shown); const v = L.view(known, g.cfg, g.aceHigh);
    const cnt = {}; known.forEach((c) => { cnt[c.r] = (cnt[c.r] || 0) + 1; });
    const order = g.aceHigh ? [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] : [14, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
    a.innerHTML = '<h3>Card counter</h3><div class="cmm-fair"><b>' + v.fair.toFixed(1) + '</b><span class="muted small">fair so far, sd ' + v.sd.toFixed(1) + '</span></div>' +
      '<div class="cmm-ranks">' + order.map((r) => { const left = 4 - (cnt[r] || 0); return '<div class="' + (left === 0 ? 'o' : '') + '">' + (r === 14 && !g.aceHigh ? 'A' : L.label(r)) + '<span>' + left + '</span></div>'; }).join('') + '</div>' +
      '<div class="muted small">' + v.nUnk + ' unseen cards, avg ' + v.ev.toFixed(2) + ' each. Known ' + v.sumKnown + ' + ' + v.nUnk + ' x ' + v.ev.toFixed(2) + '.</div>';
  }
  async function playRound(r) {
    const g = S.g, cfg = g.cfg; const mm = r % 4; g.mm = mm; g.pos = 0; g.revealed = false;
    const d = L.deal(cfg, Math.random); g.hands = d.hands; g.board = d.board; g.V = L.contract(d.hands, d.board, g.aceHigh);
    const rec = { mm, V: g.V, hands: d.hands, board: d.board, stages: [], trades: [], pnl: null };
    q('#tape').innerHTML = ''; renderSeats(); updateHead(cfg.names[0]);
    // cards
    q('#board').innerHTML = g.board.map((c) => cardHTML(c, g.aceHigh, 'flipin')).join('');
    q('#hand').innerHTML = g.hands[0].map((c) => cardHTML(c, g.aceHigh, 'flipin')).join('');
    const bcards = q('#board').children, hcards = q('#hand').children;
    await wait(250); if (dead()) return;
    for (let i = 0; i < hcards.length; i++) { hcards[i].classList.add('up'); }
    if (cfg.id === 'flash') {
      for (let i = 0; i < cfg.shown[0]; i++) bcards[i].classList.add('up');
      thinking('Memorize your card'); startTimer(cfg.peekMs / 1000, () => { });
      await wait(cfg.peekMs); if (dead()) return;
      stopTimer(); for (let i = 0; i < hcards.length; i++) hcards[i].classList.remove('up');
      await wait(450); if (dead()) return;
    }
    const quotes = []; let lastMid = null;
    for (let si = 0; si < cfg.shown.length; si++) {
      const shown = cfg.shown[si]; g.shown = shown;
      for (let i = 0; i < shown; i++) if (!bcards[i].classList.contains('up')) { bcards[i].classList.add('up'); await wait(180); }
      updateHead(cfg.names[si]); renderAid(g, shown);
      if (cfg.names.length > 1) tape(cfg.names[si] + (shown ? ': ' + g.board.slice(0, shown).map((c) => (c.r === 14 && !g.aceHigh ? 'A' : L.label(c.r)) + L.SUITS[c.s]).join(' ') : ''), 'h');
      const myView = L.view(myKnown(g, shown), cfg, g.aceHigh);
      const st = { quote: null, fairMe: myView.fair }; rec.stages.push(st);
      const bal = (i) => g.cfg.start + g.pnl[i];
      let quote;
      if (mm === 0) {
        quote = await askQuote(g, myView);
        if (dead()) return;
        if (quote.timeout) { const m = Math.round(myView.fair); quote = { bid: m - Math.floor(cfg.maxSp / 2), ask: m - Math.floor(cfg.maxSp / 2) + cfg.maxSp }; P().toast('Time. Auto quote.'); }
        const off = (quote.bid + quote.ask) / 2 - myView.fair;
        tape('<span>You quote</span><span class="r">' + quote.bid + ' / ' + quote.ask + '</span>', 'q');
        seatSay(0, quote.bid + ' / ' + quote.ask);
      } else {
        const bot = g.bots[mm]; thinking(bot.name + ' is quoting'); await wait(cfg.id === 'flash' ? 700 : 1000); if (dead()) return;
        const bq = L.botQuote(bot, mm, { cfg, aceHigh: g.aceHigh, hands: g.hands, board: g.board, shown, rand: Math.random, lastMid });
        quote = { bid: bq.bid, ask: bq.ask };
        tape('<span>' + esc(bot.name) + ' quotes</span><span class="r">' + quote.bid + ' / ' + quote.ask + '</span>', 'q');
        seatSay(mm, quote.bid + ' / ' + quote.ask);
      }
      st.quote = quote; lastMid = (quote.bid + quote.ask) / 2;
      quotes.push({ mid: lastMid, shownSum: L.sum(g.board.slice(0, shown).map((c) => L.val(c, g.aceHigh))), shownCount: shown });
      // bots respond
      for (let i = 1; i < 4; i++) {
        if (i === mm) continue; const bot = g.bots[i];
        if (mm === 0) { thinking(bot.name + ' is deciding'); await wait(cfg.id === 'flash' ? 450 : 750); if (dead()) return; }
        const t = L.botTrade(bot, i, { cfg, aceHigh: g.aceHigh, hands: g.hands, board: g.board, shown, quote, quotes: quotes.slice(), mmSeat: mm, balance: bal(i), rand: Math.random });
        if (t.side) {
          rec.trades.push({ stage: si, taker: i, mm, side: t.side, size: t.size, price: t.price, fair: t.fair });
          if (mm === 0) g.pos += t.side === 'buy' ? -t.size : t.size;
          tape('<span>' + esc(bot.name) + ' ' + (t.side === 'buy' ? 'buys' : 'sells') + ' ' + t.size + '</span><span class="r">@ ' + t.price + '</span>');
          seatSay(i, (t.side === 'buy' ? 'Buy ' : 'Sell ') + t.size);
        } else { seatSay(i, 'Pass'); tape('<span class="muted">' + esc(bot.name) + ' passes</span>'); }
        updateHead(cfg.names[si]);
      }
      // my order
      if (mm !== 0) {
        const o = await askOrder(g, myView, quote, mm, bal(0));
        if (dead()) return;
        if (o && o.side) {
          const price = o.side === 'buy' ? quote.ask : quote.bid; const edge = o.side === 'buy' ? myView.fair - price : price - myView.fair;
          rec.trades.push({ stage: si, taker: 0, mm, side: o.side, size: o.size, price, fair: myView.fair });
          g.pos += o.side === 'buy' ? o.size : -o.size;
          tape('<span><b>You ' + (o.side === 'buy' ? 'buy' : 'sell') + ' ' + o.size + '</b></span><span class="r">@ ' + price + '</span>');
          seatSay(0, (o.side === 'buy' ? 'Buy ' : 'Sell ') + o.size);
          const bad = edge < -1;
          const p = panel('<div class="fb ' + (bad ? 'bad' : 'ok') + '">' + (bad ? 'No edge. Fair was ' + myView.fair.toFixed(1) + ', you ' + (o.side === 'buy' ? 'paid ' : 'sold at ') + price + '.' : 'Edge ' + L.fmt(edge) + ' vs fair ' + myView.fair.toFixed(1) + '.') + '</div>');
          if (bad) { p.classList.remove('shake'); void p.offsetWidth; p.classList.add('shake'); P().beep('bad'); }
        } else { seatSay(0, 'Pass'); tape('<span class="muted">You pass</span>'); }
        updateHead(cfg.names[si]); await wait(bad0(o) ? 1100 : 700); if (dead()) return;
      } else {
        const p = panel('<div class="fb info">Your fair ' + myView.fair.toFixed(1) + ' vs mid ' + lastMid + '.</div>'); await wait(cfg.id === 'flash' ? 900 : 1200); if (dead()) return;
      }
    }
    // reveal
    g.revealed = true; stopTimer(); thinking('Revealing');
    const all = [].concat(Array.from(q('#board').children), Array.from(q('#hand').children));
    for (let i = 1; i < 4; i++) q('.cmm-seat[data-i="' + i + '"]').querySelectorAll('.cmm-card').forEach((c) => all.push(c));
    for (const c of all) { c.classList.add('up'); await wait(70); if (dead()) return; }
    rec.pnl = L.settle(rec.trades, g.V, 4);
    const sum = L.sum(rec.pnl); if (Math.abs(sum) > 1e-9) console.error('not zero-sum', sum);
    for (let i = 0; i < 4; i++) g.pnl[i] += rec.pnl[i];
    g.recs.push(rec); renderSeatsKeep(g, rec);
    await recap(g, rec);
  }
  const bad0 = (o) => false;
  function renderSeatsKeep(g, rec) {
    const keep = [0, 1, 2, 3].map((i) => (q('.cmm-seat[data-i="' + i + '"] .ac') || {}).textContent);
    const ups = Array.from(S.root.querySelectorAll('.cmm-seat .cmm-card'));
    for (let i = 0; i < 4; i++) { const e = q('.cmm-seat[data-i="' + i + '"]'); const pl = e.querySelector('.pl'); pl.className = 'pl ' + (g.pnl[i] >= 0 ? 'pos' : 'neg'); pl.textContent = L.fmt(g.pnl[i]); seatSay(i, L.fmt(rec.pnl[i]) + ' this round', rec.pnl[i] >= 0 ? 'pos' : 'neg'); }
    updateHead(null);
  }

  // ---------------------------------------------------------------- inputs
  function askQuote(g, view) {
    const cfg = g.cfg;
    return new Promise((res) => {
      const def = Math.round(cfg.id === 'flash' ? L.totalCards(cfg) * g.ev0 : view.fair);
      const hw = cfg.id === 'flash' ? 2 : Math.min(4, Math.floor(cfg.maxSp / 2)); let bid = def - hw, ask = def + hw;
      panel('<div class="cmm-qrow"><div class="cmm-num"><label>Bid</label><input type="number" id="bid"></div><div class="cmm-sp">spread<b id="sp"></b></div><div class="cmm-num"><label>Ask</label><input type="number" id="ask"></div></div>' +
        '<div class="row"><button class="btn primary" id="sub">Quote <span class="kbd">Enter</span></button><span class="cmm-hint">Arrows: up/down shifts, left/right narrows or widens. Spread ' + cfg.minSp + ' to ' + cfg.maxSp + '.</span></div><div id="msg"></div>');
      const bi = q('#bid'), ai = q('#ask');
      const sync = (skip) => { if (skip !== 'b') bi.value = bid; if (skip !== 'a') ai.value = ask; q('#sp').textContent = Number.isInteger(ask - bid) ? ask - bid : '-'; };
      const fail = (m) => { const p = q('#panel'); q('#msg').innerHTML = '<div class="fb bad">' + m + '</div>'; p.classList.remove('shake'); void p.offsetWidth; p.classList.add('shake'); };
      const done = (v) => { stopTimer(); S.pending = null; res(v); };
      const submit = () => {
        if (!Number.isInteger(bid) || !Number.isInteger(ask)) return fail('Whole numbers only.');
        if (ask - bid < cfg.minSp || ask - bid > cfg.maxSp) return fail('Spread must be ' + cfg.minSp + ' to ' + cfg.maxSp + '.');
        done({ bid, ask });
      };
      bi.oninput = () => { bid = parseInt(bi.value, 10); q('#sp').textContent = Number.isInteger(ask - bid) ? ask - bid : '-'; };
      ai.oninput = () => { ask = parseInt(ai.value, 10); q('#sp').textContent = Number.isInteger(ask - bid) ? ask - bid : '-'; };
      q('#sub').onclick = submit;
      S.pending = {
        kind: 'quote', key: (e) => {
          const k = e.key, st = e.shiftKey ? 5 : 1;
          if (!Number.isInteger(bid) || !Number.isInteger(ask)) { if (k === 'Enter') { submit(); return true; } return false; }
          if (k === 'ArrowUp') { bid += st; ask += st; } else if (k === 'ArrowDown') { bid -= st; ask -= st; }
          else if (k === 'ArrowRight') { if ((ask - bid) % 2) ask++; else bid--; } else if (k === 'ArrowLeft') { if ((ask - bid) % 2) bid++; else ask--; }
          else if (k === 'Enter') { submit(); return true; } else return false;
          sync(); return true;
        }
      };
      sync(); bi.focus(); bi.select();
      if (cfg.quoteSec) startTimer(cfg.quoteSec, () => done({ timeout: true }));
    });
  }
  function askOrder(g, view, quote, mm, balance) {
    const cfg = g.cfg; const capB = L.cap(cfg, view, 'buy', quote.ask, balance), capS = L.cap(cfg, view, 'sell', quote.bid, balance);
    return new Promise((res) => {
      let size = 1, side = null; const mid = (quote.bid + quote.ask) / 2;
      panel('<div class="row" style="justify-content:space-between"><b>' + esc(g.bots[mm].name) + '\'s market</b><span class="muted small">mid ' + mid + ' vs your fair ' + view.fair.toFixed(1) + '</span></div>' +
        '<div class="cmm-mkt"><div class="cmm-px"><small>Bid</small><b>' + quote.bid + '</b></div><div class="cmm-px"><small>Ask</small><b>' + quote.ask + '</b></div></div>' +
        '<div class="cmm-sizes"><span class="muted small">Size</span>' + [1, 5, 10].map((n) => '<span class="chip' + (n === 1 ? ' on' : '') + '" data-n="' + n + '">' + n + '</span>').join('') + '<input type="number" id="cs" min="1" placeholder="#"></div>' +
        '<div class="cmm-act"><button class="btn sell" id="sl">Sell <small>S, max ' + capS + '</small></button><button class="btn buy" id="by">Buy <small>B, max ' + capB + '</small></button><button class="btn ghost" id="pa">Pass <small>P</small></button></div>' +
        '<div class="cmm-hint">Pick a side then Enter, or click. Sizes: 1, 5, 0 keys.</div><div id="msg"></div>');
      const setSize = (n) => { size = n; S.root.querySelectorAll('.cmm-sizes .chip').forEach((c) => c.classList.toggle('on', +c.dataset.n === n)); if (![1, 5, 10].includes(n)) { } };
      S.root.querySelectorAll('.cmm-sizes .chip').forEach((c) => { c.onclick = () => { q('#cs').value = ''; setSize(+c.dataset.n); }; });
      q('#cs').oninput = (e) => { const n = parseInt(e.target.value, 10); if (n > 0) setSize(n); };
      const mark = () => { q('#sl').classList.toggle('sel', side === 'sell'); q('#by').classList.toggle('sel', side === 'buy'); };
      const done = (v) => { stopTimer(); S.pending = null; res(v); };
      const exec = (sd) => {
        if (sd === 'pass') return done(null);
        const cap = sd === 'buy' ? capB : capS;
        if (!(size >= 1) || size > cap) { const p = q('#panel'); q('#msg').innerHTML = '<div class="fb bad">Max ' + cap + ' here (worst-case loss).</div>'; p.classList.remove('shake'); void p.offsetWidth; p.classList.add('shake'); return; }
        done({ side: sd, size });
      };
      q('#sl').onclick = () => exec('sell'); q('#by').onclick = () => exec('buy'); q('#pa').onclick = () => exec('pass');
      S.pending = {
        kind: 'order', key: (e) => {
          const k = e.key.toLowerCase(); const inInput = e.target && e.target.tagName === 'INPUT';
          if (k === 'enter') { if (!side) { q('#msg').innerHTML = '<div class="fb bad">Pick Buy or Sell first (B or S), or press P to pass.</div>'; return true; } exec(side); return true; }
          if (inInput) return false;
          if (k === 'b') { side = 'buy'; mark(); return true; } if (k === 's') { side = 'sell'; mark(); return true; } if (k === 'p') { exec('pass'); return true; }
          if (k === '1') { q('#cs').value = ''; setSize(1); return true; } if (k === '5') { q('#cs').value = ''; setSize(5); return true; } if (k === '0') { q('#cs').value = ''; setSize(10); return true; }
          return false;
        }
      };
      if (cfg.takeSec) startTimer(cfg.takeSec, () => done(null));
    });
  }

  function recap(g, rec) {
    return new Promise((res) => {
      const mine = rec.pnl[0]; const cfg = g.cfg; const last = g.round === cfg.rounds - 1;
      const tr = rec.trades.map((t) => {
        const nm = (i) => (i === 0 ? 'You' : g.bots[i].name); const p = L.tradePnl(t, rec.V);
        return '<li>' + (cfg.names.length > 1 ? '<span class="muted">' + cfg.names[t.stage] + '</span> ' : '') + '<em>' + esc(nm(t.taker)) + '</em> ' + (t.side === 'buy' ? 'bought' : 'sold') + ' ' + t.size + ' @ ' + t.price + ' from ' + esc(nm(t.mm)) + ' <span class="' + (p >= 0 ? 'pos' : 'neg') + '" style="float:right">' + L.fmt(p) + '</span></li>';
      }).join('') || '<li class="muted">No trades.</li>';
      const deb = [1, 2, 3].map((i) => '<li><em style="color:' + COLORS[g.bots[i].type] + '">' + L.TYPES[g.bots[i].type].label + '</em> ' + esc(L.debrief(rec, i, g.bots[i], g.aceHigh)) + '</li>').join('');
      const sumHand = L.sum(rec.hands.map((h) => L.sum(h.map((c) => L.val(c, g.aceHigh))))), sumB = L.sum(rec.board.map((c) => L.val(c, g.aceHigh)));
      const p = panel('<div class="cmm-rc pop"><div class="cmm-v"><span class="muted">True</span><b>' + rec.V + '</b><span class="chip" style="font-size:14px;color:' + (mine >= 0 ? 'var(--ok)' : 'var(--bad)') + '">' + L.fmt(mine) + '</span><span class="muted small">hands ' + sumHand + ' + board ' + sumB + '</span></div>' +
        '<div class="fb ' + (mine > 0 ? 'ok' : mine < 0 ? 'bad' : 'info') + '">' + esc(L.coach(rec, g.aceHigh)) + '</div><ul>' + tr + '</ul><ul>' + deb + '</ul>' +
        '<button class="btn primary" id="nx">' + (last ? 'Results' : 'Next round') + ' <span class="kbd">Enter</span></button></div>');
      if (mine > 0) { P().confetti(Math.min(1, 0.4 + mine / 200)); P().beep('win'); }
      else if (mine < 0) { p.classList.remove('shake'); void p.offsetWidth; p.classList.add('shake'); P().beep('bad'); }
      const go = () => { S.pending = null; res(); };
      q('#nx').onclick = go; S.pending = { kind: 'recap', key: (e) => { if (e.key === 'Enter' || e.key === ' ') { go(); return true; } } };
    });
  }

  function showResults() {
    const g = S.g; stopTimer(); S.pending = null; const total = g.pnl[0];
    const order = L.rank(g.pnl); const place = order.indexOf(0) + 1; const maxAbs = Math.max(1, ...g.pnl.map(Math.abs));
    const store = ls.get(BKEY, {}); const key = g.mode + ':' + g.diff; const list = store[key] || [];
    const prevBest = list.length ? list[0].s : -Infinity; const entry = { s: Math.round(total), d: new Date().toLocaleDateString() };
    const isBest = entry.s > prevBest; list.push(entry); list.sort((a, b) => b.s - a.s); store[key] = list.slice(0, 5); ls.set(BKEY, store);
    const nm = (i) => (i === 0 ? 'You' : g.bots[i].name + ' <span class="muted small">' + L.TYPES[g.bots[i].type].label + '</span>');
    S.root.innerHTML = '<div class="cmm-res"><div class="card pop" style="display:grid;gap:12px"><div class="muted">' + g.mode + ' / ' + g.diff + ' / ' + g.cfg.rounds + ' rounds</div>' +
      '<div class="row" style="align-items:baseline"><span class="cmm-big-n ' + (total >= 0 ? 'pos' : 'neg') + '">' + L.fmt(Math.round(total)) + '</span><span class="chip">Place ' + place + ' of 4</span>' + (isBest && entry.s > 0 ? '<span class="chip" style="color:var(--gold);border-color:var(--gold)">New best</span>' : '<span class="chip">Best ' + L.fmt(Math.max(prevBest, entry.s)) + '</span>') + '</div>' +
      '<div class="cmm-stand">' + order.map((i, k) => '<div class="r ' + (i === 0 ? 'me' : '') + '" style="animation-delay:' + k * 90 + 'ms"><span class="muted">' + (k + 1) + '</span><div>' + nm(i) + '<div class="bar"><i class="' + (g.pnl[i] < 0 ? 'n' : '') + '" style="width:' + Math.round(Math.abs(g.pnl[i]) / maxAbs * 100) + '%"></i></div></div><span class="' + (g.pnl[i] >= 0 ? 'pos' : 'neg') + '">' + L.fmt(Math.round(g.pnl[i])) + '</span></div>').join('') + '</div></div>' +
      '<div class="card"><h3 style="margin:0 0 8px">Rounds</h3><div class="row">' + g.recs.map((r, i) => '<span class="chip" style="color:' + (r.pnl[0] >= 0 ? 'var(--ok)' : 'var(--bad)') + '">' + (i + 1) + ': ' + L.fmt(Math.round(r.pnl[0])) + (r.mm === 0 ? ' MM' : '') + '</span>').join('') + '</div></div>' +
      '<div class="card"><h3 style="margin:0 0 8px">Top runs</h3><table class="cmm-lb">' + store[key].map((x, i) => '<tr class="' + (x === entry ? 'me' : '') + '"><td>' + (i + 1) + '</td><td class="' + (x.s >= 0 ? 'pos' : 'neg') + '">' + L.fmt(x.s) + '</td><td class="muted">' + esc(x.d) + '</td></tr>').join('') + '</table></div>' +
      '<div class="row"><button class="btn primary" id="again">Play again <span class="kbd">Enter</span></button><button class="btn" id="menu">Menu</button></div></div>';
    q('#again').onclick = startGame; q('#menu').onclick = showMenu;
    S.pending = { kind: 'end', key: (e) => { if (e.key === 'Enter') { startGame(); return true; } } };
    if (isBest && total > 0) { P().confetti(1.6); P().beep('win'); } else if (place === 1) P().confetti(1);
  }


  // ---------------------------------------------------------------- flash drill
  function startFlash() {
    const pr = S.prefs; const cfg = L.MODES.flash;
    S.f = { cfg, diff: pr.diff, aceHigh: pr.aceHigh, score: 0, streak: 0, best: 0, ok: 0, n: 0, rts: [], hist: [] };
    S.root.innerHTML = '<div class="cmm-menu" style="grid-template-columns:minmax(0,1fr)"><div class="cmm-top"><div class="row"><span class="chip" id="rn"></span><span class="chip" id="stk"></span></div>' +
      '<div class="row"><span class="chip" id="sc" style="font-size:14px"></span><button class="btn ghost" id="qt" style="padding:4px 10px">Quit</button></div></div>' +
      '<div class="bar cmm-timer"><i style="width:0"></i></div>' +
      '<div class="card cmm-felt" style="justify-items:center"><div class="cmm-cards" id="board" style="justify-content:center"></div><div class="lbl">Your card</div><div class="cmm-cards" id="hand" style="justify-content:center;min-height:0"></div></div>' +
      '<div class="card cmm-panel" id="panel"></div></div>';
    q('#qt').onclick = () => { stopTimer(); S.timers.forEach(clearTimeout); S.timers.clear(); S.gen = (S.gen || 0) + 1; showMenu(); };
    S.gen = (S.gen || 0) + 1; const gen = S.gen; S.alive = () => !S.dead && S.gen === gen;
    flashLoop();
  }
  function flashHead() {
    const f = S.f; q('#rn').textContent = Math.min(f.n + 1, f.cfg.rounds) + '/' + f.cfg.rounds;
    q('#stk').innerHTML = 'Streak <b>' + f.streak + '</b>'; q('#sc').innerHTML = 'Score <b class="' + (f.score >= 0 ? 'pos' : 'neg') + '">' + f.score + '</b>';
  }
  async function flashLoop() {
    const f = S.f;
    try {
      for (let r = 0; r < f.cfg.rounds; r++) { await flashRound(); if (dead()) return; }
      if (!dead()) flashResults();
    } catch (e) { if (!dead()) console.error(e); }
  }
  async function flashRound() {
    const f = S.f, cfg = f.cfg, ah = f.aceHigh; flashHead();
    const d = L.deal({ players: 1, priv: 1, board: 3 }, Math.random);
    const V = L.contract(d.hands, d.board, ah); const mk = L.flashMarket(V, Math.random, f.diff);
    q('#board').innerHTML = d.board.map((c) => cardHTML(c, ah, 'flipin')).join('');
    q('#hand').innerHTML = d.hands[0].map((c) => cardHTML(c, ah, 'flipin up')).join('');
    panel('<div class="muted" style="text-align:center">Ready</div>');
    const bc = Array.from(q('#board').children);
    await wait(350); if (dead()) return;
    bc.forEach((c) => c.classList.add('up')); await wait(cfg.flashMs[f.diff]); if (dead()) return;
    bc.forEach((c) => c.classList.remove('up')); await wait(380); if (dead()) return;
    const sec = cfg.decideSec[f.diff]; const t0 = Date.now();
    const act = await new Promise((res) => {
      panel('<div class="cmm-mkt"><div class="cmm-px"><small>Bid</small><b>' + mk.bid + '</b></div><div class="cmm-px"><small>Ask</small><b>' + mk.ask + '</b></div></div>' +
        '<div class="cmm-act" style="grid-template-columns:1fr 1fr"><button class="btn sell" id="sl" style="padding:20px;font-size:20px">Sell <small>S</small></button><button class="btn buy" id="by" style="padding:20px;font-size:20px">Buy <small>B</small></button></div>' +
        '<div class="row" style="justify-content:center"><button class="btn ghost" id="pa" style="padding:4px 14px">Pass <small class="muted">P</small></button></div>');
      const done = (a) => { stopTimer(); S.pending = null; res(a); };
      q('#sl').onclick = () => done('sell'); q('#by').onclick = () => done('buy'); q('#pa').onclick = () => done('pass');
      S.pending = { kind: 'flash', key: (e) => { const k = e.key.toLowerCase(); if (k === 's' || k === 'arrowleft') done('sell'); else if (k === 'b' || k === 'arrowright') done('buy'); else if (k === 'p') done('pass'); else return false; return true; } };
      startTimer(sec, () => done('timeout'));
    });
    if (dead()) return;
    const rt = Date.now() - t0; const ok = act === mk.correct; f.n++; f.hist.push(ok);
    if (ok) { f.streak++; f.ok++; f.rts.push(rt); f.best = Math.max(f.best, f.streak); } else f.streak = 0;
    const pts = L.flashPoints(ok, f.streak, 1 - rt / (sec * 1000)); f.score += pts; flashHead();
    bc.forEach((c) => c.classList.add('up'));
    const word = { buy: 'Buy', sell: 'Sell', pass: 'Pass' }[mk.correct];
    const msg = ok ? 'Correct. Sum ' + V + '. ' + L.fmt(pts) : (act === 'timeout' ? 'Too slow. ' : 'Wrong. ') + word + ': sum ' + V + ' vs ' + mk.bid + ' / ' + mk.ask + '. ' + pts;
    const p = panel('<div class="fb ' + (ok ? 'ok' : 'bad') + ' pop" style="font-size:18px;text-align:center">' + msg + '</div>');
    if (ok) { P().beep('ok'); if (f.streak && f.streak % 10 === 0) { P().confetti(0.6); P().beep('win'); } }
    else { p.classList.add('shake'); P().beep('bad'); }
    await new Promise((res) => { const id = setTimeout(res, ok ? 800 : 1600); S.timers.add(id); S.pending = { kind: 'fb', key: (e) => { if (e.key === 'Enter' || e.key === ' ') { clearTimeout(id); S.pending = null; res(); return true; } } }; });
    S.pending = null;
  }
  function flashResults() {
    const f = S.f; stopTimer(); S.pending = null; const key = 'flash:' + f.diff;
    const store = ls.get(BKEY, {}); const list = store[key] || []; const prev = list.length ? list[0].s : -Infinity;
    const entry = { s: f.score, d: new Date().toLocaleDateString() }; const isBest = f.score > prev; list.push(entry); list.sort((a, b) => b.s - a.s); store[key] = list.slice(0, 5); ls.set(BKEY, store);
    const avg = f.rts.length ? (L.sum(f.rts) / f.rts.length / 1000).toFixed(2) : '-';
    S.root.innerHTML = '<div class="cmm-res"><div class="card pop" style="display:grid;gap:12px"><div class="muted">flash / ' + f.diff + '</div>' +
      '<div class="row" style="align-items:baseline"><span class="cmm-big-n ' + (f.score >= 0 ? 'pos' : 'neg') + '">' + f.score + '</span>' + (isBest && f.score > 0 ? '<span class="chip" style="color:var(--gold);border-color:var(--gold)">New best</span>' : '<span class="chip">Best ' + Math.max(prev, f.score) + '</span>') + '</div>' +
      '<div class="row"><span class="chip">Accuracy ' + Math.round(100 * f.ok / f.n) + '%</span><span class="chip">Best streak ' + f.best + '</span><span class="chip">Avg ' + avg + 's</span></div>' +
      '<div class="row">' + f.hist.map((o) => '<span style="width:12px;height:12px;border-radius:3px;background:' + (o ? 'var(--ok)' : 'var(--bad)') + '"></span>').join('') + '</div></div>' +
      '<div class="card"><h3 style="margin:0 0 8px">Top runs</h3><table class="cmm-lb">' + store[key].map((x, i) => '<tr class="' + (x === entry ? 'me' : '') + '"><td>' + (i + 1) + '</td><td>' + x.s + '</td><td class="muted">' + esc(x.d) + '</td></tr>').join('') + '</table></div>' +
      '<div class="row"><button class="btn primary" id="again">Again <span class="kbd">Enter</span></button><button class="btn" id="menu">Menu</button></div></div>';
    q('#again').onclick = startFlash; q('#menu').onclick = showMenu;
    S.pending = { kind: 'end', key: (e) => { if (e.key === 'Enter') { startFlash(); return true; } } };
    if (isBest && f.score > 0) { P().confetti(1.5); P().beep('win'); }
  }

  function onKey(e) {
    if (!S || !S.pending || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target; const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if (typing && t.type === 'checkbox') return;
    if (S.pending.key(e)) { e.preventDefault(); e.stopPropagation(); }
  }

  GAMES.cards = { title: 'Card Market Making', mount, unmount, _logic: L };
  if (typeof module !== 'undefined' && module.exports) module.exports = L;
})();
