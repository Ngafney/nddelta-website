/* Delta Prep: Fermi Market Making.
   Pure logic lives in L (exposed as PrepGames.fermi._logic). UI below. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ pure logic
  const ROUNDS = 4;
  const QUESTIONS = 6;
  const TIME_LIMIT = 600; // seconds
  const BOT_K = 10;       // size = ceil(K * |ln edge| * jitter)
  const BOT_MAX = 20;
  const NOISE_P = 0.45;   // chance of a size-1 noise trade when truth is inside your market

  // width rules: max (ask-bid)/theo at round 1 and at round 4
  const RULES = {
    loose: { label: 'Loose', start: 0.60, end: 0.30 },
    std: { label: 'Standard', start: 0.40, end: 0.15 },
    tight: { label: 'Tight', start: 0.25, end: 0.08 },
  };

  const L = {};
  L.ROUNDS = ROUNDS; L.QUESTIONS = QUESTIONS; L.RULES = RULES; L.BOT_K = BOT_K; L.BOT_MAX = BOT_MAX; L.NOISE_P = NOISE_P;

  L.clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  // "1.5e6", "3m", "250k", "2.4b", "1,234.5", "1t"  ->  number, or NaN
  L.parseNum = function (s) {
    if (typeof s === 'number') return s > 0 && isFinite(s) ? s : NaN;
    s = String(s == null ? '' : s).toLowerCase().replace(/[,_\s$]/g, '');
    const m = s.match(/^(\d*\.?\d+(?:e[+-]?\d+)?)([kmbt])?$/);
    if (!m) return NaN;
    const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] || 1;
    const v = parseFloat(m[1]) * mult;
    return v > 0 && isFinite(v) ? v : NaN;
  };

  L.roundSig = function (x, n) {
    if (!(x > 0)) return x;
    const p = Math.pow(10, n - 1 - Math.floor(Math.log10(x)));
    return Math.round(x * p) / p;
  };

  // thousands separators; scientific for extremes
  L.fmt = function (x) {
    if (x == null || !isFinite(x)) return '-';
    const a = Math.abs(x);
    if (a === 0) return '0';
    if (a >= 1e15 || a < 1e-4) return x.toExponential(3).replace('e+', 'e');
    const d = a >= 1000 ? 0 : a >= 1 ? 2 : 4;
    return x.toLocaleString('en-US', { maximumFractionDigits: d });
  };
  L.fmtShort = function (x) {
    const a = Math.abs(x);
    const t = [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k']];
    for (const [v, s] of t) if (a >= v && a < (s === 't' ? 1e15 : v * 1000)) return +(x / v).toPrecision(3) + s;
    if (a >= 1e15 || a < 1e-3) return x.toExponential(0).replace('e+', 'e');
    return String(+x.toPrecision(3));
  };
  L.fmtSigned = (x, d) => (x > 0 ? '+' : x < 0 ? '-' : '') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d == null ? 1 : d, maximumFractionDigits: d == null ? 1 : d });

  // max allowed (ask-bid)/theo for round r (0-based) of question qi (0-based)
  L.maxWidth = function (rule, r, qi) {
    const R = RULES[rule] || RULES.std;
    const base = R.start + (R.end - R.start) * (r / (ROUNDS - 1));
    return base * (1 - 0.04 * (qi || 0));
  };

  // returns {ok, msg, theo, bid, ask, width}
  L.validate = function (theoS, bidS, askS, maxW) {
    const theo = L.parseNum(theoS), bid = L.parseNum(bidS), ask = L.parseNum(askS);
    const o = { ok: false, msg: '', theo, bid, ask, width: NaN, maxW };
    if (isNaN(theo)) { o.msg = 'Enter a theo: your best estimate, like 3m or 250k'; return o; }
    if (isNaN(bid) || isNaN(ask)) { o.msg = 'Enter a bid and an ask (numbers, like 2.8m)'; return o; }
    if (!(bid < ask)) { o.msg = 'Bid must be below ask'; return o; }
    if (theo < bid || theo > ask) { o.msg = 'Theo must sit inside your bid and ask'; return o; }
    o.width = (ask - bid) / theo;
    if (o.width > maxW * 1.0005) { o.msg = 'Too wide'; return o; }
    o.ok = true; return o;
  };

  // centered market at a fraction f of the max width
  L.autoMarket = function (theo, maxW, f) {
    const w = maxW * (f == null ? 0.98 : f) * 0.98;
    return { bid: L.roundSig(theo * (1 - w / 2), 6), ask: L.roundSig(theo * (1 + w / 2), 6) };
  };

  L.sizeFor = function (edge, rng) {
    const raw = BOT_K * edge * (0.8 + 0.4 * (rng || Math.random)());
    return L.clamp(Math.ceil(raw), 1, BOT_MAX);
  };

  // Bot knows T. side is from YOUR point of view: 'sell' (bot lifted your offer) or 'buy' (bot hit your bid).
  L.botTrade = function (bid, ask, T, rng) {
    rng = rng || Math.random;
    if (ask < T) { const e = Math.log(T / ask); return { side: 'sell', price: ask, size: L.sizeFor(e, rng), kind: 'informed', edge: e }; }
    if (bid > T) { const e = Math.log(bid / T); return { side: 'buy', price: bid, size: L.sizeFor(e, rng), kind: 'informed', edge: e }; }
    if (rng() < NOISE_P) {
      const sell = rng() < 0.5;
      return { side: sell ? 'sell' : 'buy', price: sell ? ask : bid, size: 1, kind: 'noise', edge: 0 };
    }
    return { side: null, price: null, size: 0, kind: 'none', edge: 0 };
  };

  // P&L of a trade marked at T, in absolute and relative (per T) terms
  L.tradePnl = function (t, T) {
    if (!t || !t.side) return { abs: 0, rel: 0 };
    const per = t.side === 'sell' ? t.price - T : T - t.price;
    return { abs: per * t.size, rel: per * t.size / T };
  };

  L.position = function (trades) {
    let pos = 0, cash = 0;
    for (const t of trades) {
      if (!t || !t.side) continue;
      if (t.side === 'sell') { pos -= t.size; cash += t.price * t.size; } else { pos += t.size; cash -= t.price * t.size; }
    }
    return { pos, cash, avg: pos !== 0 ? -cash / pos : null };
  };

  L.errLog10 = (theo, T) => Math.abs(Math.log10(theo / T));

  // Tolerance scale for a question: >= 1. Fuzzy references (industry estimates, computed values, or a wide
  // typical_log10_error_range) widen the accuracy and tightness scales so a sound decomposition is not punished.
  L.tolScale = function (q) {
    if (!q) return 1;
    const r = q.typical_log10_error_range;
    const hi = Array.isArray(r) && isFinite(r[1]) ? r[1] : 0.3;
    let s = Math.max(1, hi / 0.3);
    if (q.truth_kind && q.truth_kind !== 'official statistic') s = Math.max(s, 1.25);
    return L.clamp(s, 1, 3);
  };

  // score 0..100: 30 base + pnl (+-25) + accuracy (0..25) + tight accurate final market (0..20)
  // scale (>= 1) stretches the log-error scale (0.5 decades) and the width scale (40%) for fuzzy references
  L.scoreQuestion = function (pnlRel, errLog, finalBid, finalAsk, T, scale) {
    scale = scale >= 1 ? scale : 1;
    const pnlPart = 25 * Math.tanh(pnlRel / 4);
    const acc = 25 * Math.max(0, 1 - errLog / (0.5 * scale));
    const inside = finalBid <= T && T <= finalAsk;
    const tight = inside ? 20 * Math.max(0, 1 - ((finalAsk - finalBid) / T) / (0.4 * scale)) : 0;
    return { pnlPart, acc, tight, total: L.clamp(Math.round(30 + pnlPart + acc + tight), 0, 100) };
  };

  // a multiplier like 3.4, 250, 12,000, 3.6e13 (no unit letters that could be misread)
  L.fmtMult = function (x) {
    if (!isFinite(x)) return 'a huge factor';
    if (x < 10) return x.toFixed(1);
    if (x < 1000) return String(Math.round(x));
    if (x < 1e6) return Math.round(x).toLocaleString('en-US');
    return x.toExponential(1).replace('e+', 'e');
  };
  L.coach = function (theo, T, hint, scale) {
    const ratio = theo / T, err = L.errLog10(theo, T);
    let head;
    if (err < 0.05 * (scale || 1)) head = 'Right on the reference.';
    else { const x = ratio < 1 ? 1 / ratio : ratio; head = 'You were ' + (ratio < 1 ? 'low' : 'high') + ' by a factor of ' + L.fmtMult(x) + '.'; }
    return head + (hint ? ' ' + hint : '');
  };

  L.pickQuestions = function (all, lo, hi, n, rng) {
    rng = rng || Math.random;
    let pool = all.filter((q) => q.difficulty >= lo && q.difficulty <= hi);
    if (pool.length < n) { // fill from nearest difficulties
      const mid = (lo + hi) / 2;
      const rest = all.filter((q) => pool.indexOf(q) < 0).sort((a, b) => Math.abs(a.difficulty - mid) - Math.abs(b.difficulty - mid));
      pool = pool.concat(rest.slice(0, n - pool.length));
    }
    const a = pool.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a.slice(0, n).sort((x, y) => x.difficulty - y.difficulty);
  };

  // ------------------------------------------------------------------ UI
  const CSS = `
.fm *{box-sizing:border-box}
.fm .fm-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
.fm .fm-timer{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600;font-size:17px;color:var(--muted);transition:color .3s}
.fm .fm-timer.low{color:var(--bad)}
.fm .fm-steps{display:flex;gap:5px;flex:1;min-width:120px;max-width:260px}
.fm .fm-steps i{flex:1;height:4px;border-radius:9px;background:var(--line);transition:background .4s}
.fm .fm-steps i.on{background:var(--gold)} .fm .fm-steps i.done{background:var(--ok)}
.fm .fm-q{font-size:21px;font-weight:600;line-height:1.35;margin:0 0 6px;letter-spacing:-.02em}
.fm .fm-howl{margin:10px 0 0;padding:0;list-style:none;display:grid;gap:8px}
.fm .fm-howl li{display:flex;gap:10px;align-items:baseline}
.fm .fm-howl b{flex:none;width:22px;height:22px;border-radius:50%;background:var(--card-2);border:1px solid var(--line);color:var(--ink);display:grid;place-items:center;font-size:11.5px;font-weight:600}
.fm .fm-lab{font-size:11.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:600;margin-bottom:6px}
.fm .fm-ladder{position:relative;margin:22px 0 6px;padding:14px 8px 0 26px;background:var(--card-2);border-radius:12px}
.fm .fm-axis{position:relative;height:100%}
.fm .fm-lanes{position:relative}
.fm .fm-lane{position:relative;height:30px;border-top:1px solid var(--line)}
.fm .fm-lane::after{content:'';position:absolute;left:0;right:0;top:50%;height:1px;background:var(--line-2);opacity:.5}
.fm .fm-lane:first-child{border-top:0}
.fm .fm-lane .tag{position:absolute;left:-22px;top:8px;font-size:10.5px;font-weight:600;color:var(--muted);z-index:2}
.fm .fm-band{position:absolute;z-index:1;top:9px;height:12px;border-radius:6px;background:var(--gold);opacity:0;transition:left .45s cubic-bezier(.2,.8,.2,1),width .45s cubic-bezier(.2,.8,.2,1),opacity .3s}
.fm .fm-band.prev{opacity:.28} .fm .fm-band.cur{opacity:.55}
.fm .fm-band.prev.hit{opacity:.5}
.fm .fm-tk{position:absolute;z-index:1;top:6px;width:2px;height:18px;border-radius:2px;margin-left:-1.5px;opacity:0;transition:left .45s cubic-bezier(.2,.8,.2,1),opacity .3s}
.fm .fm-tk.b{background:var(--ok)} .fm .fm-tk.a{background:var(--bad)} .fm .fm-tk.show{opacity:1}
.fm .fm-dot{position:absolute;z-index:2;top:10px;width:10px;height:10px;border-radius:50%;margin-left:-5px;border:2px solid var(--card);opacity:0;transform:scale(.2);transition:left .45s,opacity .3s,transform .4s cubic-bezier(.2,1.6,.4,1)}
.fm .fm-dot.show{opacity:1;transform:scale(1)}
.fm .fm-theo{position:absolute;top:0;bottom:0;width:0;z-index:1}
.fm .fm-truth{position:absolute;top:-6px;bottom:-6px;width:2px;margin-left:-1px;background:var(--ink);opacity:0;transition:left .8s cubic-bezier(.2,.8,.2,1),opacity .5s;z-index:3}
.fm .fm-truth.show{opacity:1}
.fm .fm-truth span{position:absolute;top:-17px;left:50%;transform:translateX(-50%);font-size:11px;font-weight:700;background:var(--ink);color:var(--card);padding:0 6px;border-radius:6px;white-space:nowrap}
.fm .fm-ticks{position:relative;height:24px;margin-top:2px}
.fm .fm-ticks span{position:absolute;top:5px;transform:translateX(-50%);font-size:11px;font-variant-numeric:tabular-nums;color:var(--muted);transition:left .45s cubic-bezier(.2,.8,.2,1)}
.fm .fm-form{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:10px;align-items:end;margin-top:14px}
@media(max-width:620px){.fm .fm-form{grid-template-columns:1fr 1fr}.fm .fm-form .go{grid-column:1/-1}}
.fm .fm-form .btn{height:48px;padding:0 26px}
.fm .fm-form input{width:100%;font-size:19px;height:48px;font-variant-numeric:tabular-nums;padding:0 14px;transition:border-color .2s,box-shadow .2s}
.fm .fm-form input.bad{border-color:var(--bad)}
.fm .fm-wid{display:flex;align-items:center;gap:12px;margin-top:12px;font-size:13px;flex-wrap:wrap;color:var(--muted)}
.fm .fm-wid .bar{flex:1;max-width:240px} .fm .fm-wid .bar>i{transition:width .3s,background .3s}
.fm .fm-wid .bar.over>i{background:var(--bad)}
.fm .fm-wid .msg{color:var(--bad);font-weight:600;min-width:90px}
.fm .fm-pos{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:18px}
.fm .fm-stat{background:var(--card-2);border-radius:12px;padding:12px 14px;transition:border-color .3s,background .3s}
.fm .fm-stat .v{font-size:24px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums;transition:color .3s}
.fm .fm-stat .v.neg{color:var(--bad)} .fm .fm-stat .v.pos{color:var(--ok)}
.fm .fm-log{display:grid;gap:6px;margin-top:14px}.fm .fm-log:empty{display:none}
.fm .fm-row{display:flex;gap:12px;align-items:center;padding:9px 14px;border:1px solid var(--line);border-radius:10px;animation:fmin .4s cubic-bezier(.2,.8,.2,1);font-variant-numeric:tabular-nums}
.fm .fm-row .rn{color:var(--muted);font-size:12px;width:24px}
.fm .fm-row .tr{font-weight:600;padding:1px 9px;border-radius:99px;font-size:13px} .fm .fm-row .tr.sell{color:var(--bad);background:color-mix(in srgb,var(--bad) 11%,transparent)} .fm .fm-row .tr.buy{color:var(--ok);background:color-mix(in srgb,var(--ok) 12%,transparent)}
.fm .fm-row .pn{margin-left:auto;font-weight:700}
.fm .fm-row .pn.pos{color:var(--ok)} .fm .fm-row .pn.neg{color:var(--bad)}
.fm .fm-row .mk{color:var(--muted);font-size:13px}
@keyframes fmin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.fm .fm-rev{animation:fmin .5s cubic-bezier(.2,.8,.2,1)}
.fm .fm-truthv{font-size:32px;font-weight:650;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.fm .fm-score{display:flex;gap:30px;flex-wrap:wrap;margin:16px 0}
.fm .fm-score .big{font-size:34px;font-weight:650;letter-spacing:-.03em;line-height:1}
.fm .fm-sumrow{display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.fm .fm-sumrow .q{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fm .fm-sumrow .s{font-weight:700;font-variant-numeric:tabular-nums}
.fm .fm-lock input{pointer-events:none;opacity:.6}
.fm .fm-sub{font-size:13.5px;color:var(--muted);margin:2px 0 0}
.fm details.fm-det{margin-top:12px;border:1px solid var(--line);border-radius:10px;padding:8px 14px;background:var(--card-2)}
.fm details.fm-det summary{cursor:pointer;font-weight:600;font-size:13.5px}
.fm details.fm-det ol{margin:8px 0 4px;padding-left:20px;display:grid;gap:5px;font-size:14px;line-height:1.45}
.fm details.fm-det p{margin:8px 0 2px;font-size:14px}
.fm .fm-kind{display:inline-block;font-size:11.5px;font-weight:600;padding:1px 9px;border-radius:99px;border:1px solid var(--line);color:var(--muted);margin-left:6px;vertical-align:middle}
`;

  let styleEl = null, timerId = null, root = null, dead = false;

  function mount(el, ctx) {
    const P = ctx.P || window.PrepApp;
    const esc = P.esc;
    dead = false; root = el;
    if (!styleEl) { styleEl = document.createElement('style'); styleEl.textContent = CSS; document.head.appendChild(styleEl); }
    el.innerHTML = '';
    const wrap = document.createElement('div'); wrap.className = 'fm'; el.appendChild(wrap);

    const cfg = { lo: 1, hi: 5, rule: 'std' };
    try { Object.assign(cfg, JSON.parse(localStorage.getItem('prep_fermi_cfg') || '{}')); } catch (e) { /* ignore */ }
    let allQs = null;
    const bestKey = 'prep_fermi_best';
    const getBest = () => parseFloat(localStorage.getItem(bestKey) || '0') || 0;

    let G = null; // game state

    // ---------------------------------------------------------- setup screen
    function setup() {
      stopTimer();
      const best = getBest();
      wrap.innerHTML =
        '<div class="card fm-rev"><div class="fm-lab">How it works</div><ul class="fm-howl">' +
        '<li><b>1</b><span>Read the question. It is a real Fermi problem: break it into steps (how many people, how often, how many per unit) and multiply. Set your theo, then quote a bid and ask.</span></li>' +
        '<li><b>2</b><span>A bot knows a reference figure from an official or industry source and trades against you.</span></li>' +
        '<li><b>3</b><span>The more wrong you are, the bigger it trades (up to ' + BOT_MAX + ' lots). It also makes small random trades inside your market. Read it, then re-quote.</span></li>' +
        '<li><b>4</b><span>You must quote every round (no passing), and your theo must sit inside your bid and ask. After ' + ROUNDS + ' rounds the reference figure, its source and a worked decomposition are shown, and every trade is marked at it. P&amp;L stays hidden until then.</span></li>' +
        '<li><b>5</b><span>Score per question out of 100: a base of 30, plus P&amp;L, plus how close your theo was, plus a bonus for a tight final market that contains the reference. Fuzzier references (industry estimates, computed values) are scored on a more forgiving scale. All ' + QUESTIONS + ' questions share one 10:00 clock, including time spent reading results.</span></li></ul></div>' +
        '<div class="card fm-rev" style="margin-top:14px"><div class="grid g2">' +
        '<div><div class="fm-lab">Difficulty</div><div class="row"><select id="fm-lo" aria-label="Min difficulty"></select><span class="muted">to</span><select id="fm-hi" aria-label="Max difficulty"></select></div></div>' +
        '<div><div class="fm-lab">Quote width</div><div class="fm-seg" id="fm-rule"></div><div class="muted small" id="fm-rtxt" style="margin-top:6px"></div></div></div>' +
        '<div class="row" style="margin-top:16px"><button class="btn primary" id="fm-start">Start</button>' +
        '<span class="muted small">' + QUESTIONS + ' questions, 10:00</span>' +
        '<span class="right muted small">Best ' + (best ? Math.round(best) : '-') + '</span></div></div>';
      const lo = P.$('#fm-lo', wrap), hi = P.$('#fm-hi', wrap);
      for (let i = 1; i <= 5; i++) { lo.add(new Option(i, i)); hi.add(new Option(i, i)); }
      lo.value = cfg.lo; hi.value = cfg.hi;
      const sync = () => { if (+lo.value > +hi.value) { if (document.activeElement === lo) hi.value = lo.value; else lo.value = hi.value; } cfg.lo = +lo.value; cfg.hi = +hi.value; };
      lo.onchange = sync; hi.onchange = sync;
      const seg = P.$('#fm-rule', wrap), rtxt = P.$('#fm-rtxt', wrap);
      const drawRule = () => {
        seg.innerHTML = Object.keys(RULES).map((k) => '<button type="button" data-k="' + k + '" class="' + (k === cfg.rule ? 'on' : '') + '">' + RULES[k].label + '</button>').join('');
        const R = RULES[cfg.rule];
        rtxt.textContent = 'Max width ' + Math.round(R.start * 100) + '% of theo, shrinking to ' + Math.round(R.end * 100) + '%';
        P.$$('button', seg).forEach((b) => { b.onclick = () => { cfg.rule = b.dataset.k; drawRule(); }; });
      };
      drawRule();
      const go = P.$('#fm-start', wrap); go.focus();
      go.onclick = async () => {
        sync(); localStorage.setItem('prep_fermi_cfg', JSON.stringify(cfg));
        go.disabled = true; go.textContent = 'Loading';
        try {
          if (!allQs) allQs = (await ctx.api('/fermi')).questions || [];
          if (dead) return;
          if (!allQs.length) throw new Error('No questions');
          newGame();
        } catch (e) { go.disabled = false; go.textContent = 'Start'; ctx.toast('Could not load questions'); }
      };
    }

    function newGame() {
      G = { qs: L.pickQuestions(allQs, cfg.lo, cfg.hi, QUESTIONS), qi: 0, results: [], left: TIME_LIMIT, expired: false };
      stopTimer();
      timerId = setInterval(() => {
        G.left = Math.max(0, G.left - 1);
        const t = P.$('#fm-timer', wrap); if (t) { t.textContent = clock(G.left); t.classList.toggle('low', G.left <= 60); }
        if (G.left === 0) { G.expired = true; stopTimer(); if (Q && !Q.revealed) { Q.locked = true; reveal(); } }
      }, 1000);
      question();
    }
    function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
    const offBy = (e) => L.fmtMult(Math.pow(10, e));
    const clock = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

    // ---------------------------------------------------------- question screen
    let Q = null; // per-question state
    function question() {
      const q = G.qs[G.qi];
      Q = { q, rounds: [], cur: 0, revealed: false, locked: false, c: Math.log10(1), dom: null, lastPos: 0, lastPnl: null };
      const dots = G.qs.map((_, i) => '<i class="' + (i < G.qi ? 'done' : i === G.qi ? 'on' : '') + '"></i>').join('');
      wrap.innerHTML =
        '<div class="fm-top"><div class="fm-steps" title="Question ' + (G.qi + 1) + ' of ' + G.qs.length + '">' + dots + '</div>' +
        '<span class="chip">Level ' + q.difficulty + '</span><span class="fm-timer' + (G.left <= 60 ? ' low' : '') + '" id="fm-timer">' + clock(G.left) + '</span></div>' +
        '<div class="card" id="fm-card"><p class="fm-q">' + esc(q.question) + '</p>' +
        '<div class="small"><span class="chip">Unit: ' + esc(q.unit) + '</span></div><p class="fm-sub">Estimate, then make a market.</p>' +
        (q.step_hint ? '<details class="fm-det"><summary>Need a nudge on the first split?</summary><p>' + esc(q.step_hint) + '</p></details>' : '') +
        '<div class="fm-ladder"><div class="fm-lanes" id="fm-lanes"></div><div class="fm-ticks" id="fm-ticks"></div></div>' +
        '<form class="fm-form" id="fm-form" autocomplete="off">' +
        '<div><div class="fm-lab">Theo</div><input type="text" inputmode="decimal" id="fm-theo" placeholder="e.g. 3m" aria-label="Theo"></div>' +
        '<div><div class="fm-lab">Bid</div><input type="text" inputmode="decimal" id="fm-bid" aria-label="Bid"></div>' +
        '<div><div class="fm-lab">Ask</div><input type="text" inputmode="decimal" id="fm-ask" aria-label="Ask"></div>' +
        '<button class="btn primary go" id="fm-go" type="submit">Quote</button></form>' +
        '<div class="fm-wid"><span id="fm-wtxt" class="small" style="min-width:150px"></span><div class="bar" id="fm-bar"><i style="width:0"></i></div><span class="msg" id="fm-msg"></span>' +
        '<span class="row right" id="fm-pre"><button type="button" class="chip btnlike" data-f="1">Max</button><button type="button" class="chip btnlike" data-f="0.5">1/2</button><button type="button" class="chip btnlike" data-f="0.25">1/4</button></span></div>' +
        '<div class="fm-pos"><div class="fm-stat"><div class="fm-lab">Round</div><div class="v" id="fm-rn">1/' + ROUNDS + '</div></div>' +
        '<div class="fm-stat" id="fm-ps"><div class="fm-lab">Position</div><div class="v" id="fm-pv">0</div></div>' +
        '<div class="fm-stat"><div class="fm-lab">Avg price</div><div class="v" id="fm-av">-</div></div></div>' +
        '<div class="fm-log" id="fm-log"></div><div id="fm-rev"></div></div>';
      // lanes
      const lanes = P.$('#fm-lanes', wrap);
      Q.lane = [];
      for (let i = 0; i < ROUNDS; i++) {
        const ln = document.createElement('div'); ln.className = 'fm-lane';
        ln.innerHTML = '<span class="tag">R' + (i + 1) + '</span><div class="fm-band"></div><div class="fm-tk b"></div><div class="fm-tk a"></div><div class="fm-dot"></div>';
        lanes.appendChild(ln);
        Q.lane.push({ band: ln.children[1], b: ln.children[2], a: ln.children[3], dot: ln.children[4] });
      }
      const tr = document.createElement('div'); tr.className = 'fm-truth'; tr.innerHTML = '<span></span>'; lanes.appendChild(tr); Q.truthEl = tr;
      Q.f = { theo: P.$('#fm-theo', wrap), bid: P.$('#fm-bid', wrap), ask: P.$('#fm-ask', wrap) };
      wireForm();
      Q.f.theo.focus();
      updateWidth(); drawLadder();
    }

    const maxW = () => L.maxWidth(cfg.rule, Math.min(Q.cur, ROUNDS - 1), G.qi);

    function wireForm() {
      const { theo, bid, ask } = Q.f;
      const form = P.$('#fm-form', wrap);
      let filledFor = '';
      const fill = (f) => {
        const t = L.parseNum(theo.value); if (isNaN(t)) return false;
        const m = L.autoMarket(t, maxW(), f);
        const sh = (x) => (x >= 1000 && x < 1e15 ? L.fmt(x) : String(x));
        bid.value = sh(m.bid); ask.value = sh(m.ask);
        filledFor = theo.value; return true;
      };
      Q.fill = fill;
      const pretty = (inp) => { const v = L.parseNum(inp.value); if (!isNaN(v)) inp.value = L.fmt(v); };
      const fresh = () => { updateWidth(); drawLadder(); };
      theo.addEventListener('input', fresh); bid.addEventListener('input', fresh); ask.addEventListener('input', fresh);
      theo.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (!bid.value || !ask.value) fill(1); pretty(theo); fresh(); bid.focus(); bid.select(); }
      });
      theo.addEventListener('blur', () => { if (theo.value && theo.value !== filledFor) { if (!bid.value && !ask.value) { if (fill(1)) { pretty(theo); fresh(); } } else pretty(theo); } });
      bid.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pretty(bid); ask.focus(); ask.select(); } });
      bid.addEventListener('blur', () => pretty(bid)); ask.addEventListener('blur', () => pretty(ask));
      P.$$('#fm-pre button', wrap).forEach((b) => { b.onclick = () => { if (fill(parseFloat(b.dataset.f))) { pretty(bid); pretty(ask); fresh(); } else theo.focus(); }; });
      form.onsubmit = (e) => { e.preventDefault(); submit(); };
    }

    function current() { return L.validate(Q.f.theo.value, Q.f.bid.value, Q.f.ask.value, maxW()); }

    function updateWidth() {
      const v = current(), mw = maxW();
      const wt = P.$('#fm-wtxt', wrap), bar = P.$('#fm-bar', wrap), msg = P.$('#fm-msg', wrap);
      if (!wt) return;
      const w = isNaN(v.width) ? (isNaN(v.theo) || isNaN(v.bid) || isNaN(v.ask) ? NaN : (v.ask - v.bid) / v.theo) : v.width;
      const pc = (x) => +(x * 100).toFixed(1) + '%';
      wt.textContent = isNaN(w) || w < 0 ? 'Quote up to ' + pc(mw) + ' wide' : 'Width ' + pc(w) + ' of ' + pc(mw) + ' allowed';
      const frac = isNaN(w) || w < 0 ? 0 : Math.min(1, w / mw);
      P.$('i', bar).style.width = (frac * 100) + '%';
      bar.classList.toggle('over', !isNaN(w) && w > mw * 1.0005);
      const touched = Q.f.theo.value || Q.f.bid.value || Q.f.ask.value;
      msg.textContent = v.ok || !touched ? '' : v.msg;
      Q.f.bid.classList.toggle('bad', !v.ok && v.msg === 'Too wide'); Q.f.ask.classList.toggle('bad', !v.ok && v.msg === 'Too wide');
      P.$('#fm-go', wrap).disabled = !v.ok || Q.locked;
    }

    // log-scale ladder
    function drawLadder() {
      if (!Q) return;
      const lg = (x) => Math.log10(x);
      const pts = [];
      Q.rounds.forEach((r) => pts.push(lg(r.bid), lg(r.ask), lg(r.theo)));
      const pv = Q.revealed ? null : current();
      const prevOk = pv && !isNaN(pv.bid) && !isNaN(pv.ask) && pv.bid < pv.ask;
      if (prevOk) pts.push(lg(pv.bid), lg(pv.ask));
      if (Q.revealed) pts.push(lg(Q.q.truth));
      const first = Q.rounds.length ? lg(Q.rounds[0].theo) : (pv && !isNaN(pv.theo) ? lg(pv.theo) : null);
      if (first != null && !Q.anchored) { Q.c = first; Q.anchored = true; }
      let lo = Q.c - 0.3, hi = Q.c + 0.3;
      if (pts.length) {
        const a = Math.min(Q.c, Math.min.apply(null, pts)), b = Math.max(Q.c, Math.max.apply(null, pts)), pad = Math.max(0.06, (b - a) * 0.18);
        lo = a - pad; hi = b + pad;
        if (hi - lo < 0.5) { const m = (hi + lo) / 2; lo = m - 0.25; hi = m + 0.25; }
      }
      const pos = (x) => ((lg(x) - lo) / (hi - lo) * 100);
      const setSpan = (ln, bid, ask, cls) => {
        ln.band.style.left = pos(bid) + '%'; ln.band.style.width = Math.max(0.4, pos(ask) - pos(bid)) + '%';
        ln.band.className = 'fm-band ' + cls;
        ln.b.style.left = pos(bid) + '%'; ln.a.style.left = pos(ask) + '%'; ln.b.classList.add('show'); ln.a.classList.add('show');
      };
      Q.lane.forEach((ln, i) => {
        const r = Q.rounds[i];
        if (r) {
          setSpan(ln, r.bid, r.ask, 'prev' + (r.trade && r.trade.side ? ' hit' : ''));
          if (r.trade && r.trade.side) { ln.dot.style.left = pos(r.trade.price) + '%'; ln.dot.style.background = r.trade.side === 'sell' ? 'var(--bad)' : 'var(--ok)'; ln.dot.classList.add('show'); }
        } else if (i === Q.cur && prevOk && !Q.revealed) {
          setSpan(ln, pv.bid, pv.ask, 'cur');
        } else { ln.band.className = 'fm-band'; ln.b.classList.remove('show'); ln.a.classList.remove('show'); }
        if (!r) ln.dot.classList.remove('show');
      });
      if (Q.revealed) {
        Q.truthEl.style.left = pos(Q.q.truth) + '%'; Q.truthEl.firstChild.textContent = 'T ' + L.fmt(Q.q.truth); Q.truthEl.classList.add('show');
      }
      // ticks
      const ticks = P.$('#fm-ticks', wrap);
      const mk = (ms) => { const out = []; for (let k = Math.floor(lo) - 1; k <= Math.ceil(hi); k++) ms.forEach((m) => { const v = m * Math.pow(10, k), d = lg(v); if (d >= lo && d <= hi) out.push([d, v]); }); return out; };
      let tk = [];
      for (const ms of [[1], [1, 3], [1, 2, 5], [1, 2, 3, 5, 7], [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9]]) { tk = mk(ms); if (tk.length >= 3 && tk.length <= 7) break; }
      if (tk.length > 7) tk = mk([1, 3]);
      ticks.innerHTML = tk.map((t) => '<span style="left:' + ((t[0] - lo) / (hi - lo) * 100) + '%">' + L.fmtShort(t[1]) + '</span>').join('');
    }

    function tween(el, from, to, fmt) {
      const t0 = performance.now(), dur = 450;
      (function f(t) { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(from + (to - from) * e); if (k < 1 && !dead) requestAnimationFrame(f); })(t0);
    }

    function submit() {
      if (Q.locked || Q.revealed) return;
      const nowT = Date.now(); if (Q.lastSubmit && nowT - Q.lastSubmit < 900) return; // ignore double clicks and key repeat
      const v = current(); if (!v.ok) { shake(P.$('#fm-card', wrap)); return; }
      Q.lastSubmit = nowT;
      const T = Q.q.truth;
      const trade = L.botTrade(v.bid, v.ask, T);
      const r = { theo: v.theo, bid: v.bid, ask: v.ask, trade };
      Q.rounds.push(r);
      const ps = L.position(Q.rounds.map((x) => x.trade));
      // log row (P&L hidden until reveal)
      const row = document.createElement('div'); row.className = 'fm-row';
      const tx = trade.side ? '<span class="tr ' + trade.side + '">' + (trade.side === 'sell' ? 'Sold ' : 'Bought ') + trade.size + ' @ ' + L.fmt(trade.price) + '</span>' : '<span class="muted">No trade</span>';
      row.innerHTML = '<span class="rn">R' + Q.rounds.length + '</span>' + tx + '<span class="mk">' + L.fmt(v.bid) + ' / ' + L.fmt(v.ask) + '</span><span class="pn muted" data-i="' + (Q.rounds.length - 1) + '">?</span>';
      P.$('#fm-log', wrap).appendChild(row);
      Q.cur = Q.rounds.length;
      const pv = P.$('#fm-pv', wrap);
      tween(pv, Q.lastPos, ps.pos, (x) => (Math.round(x) > 0 ? '+' : '') + Math.round(x));
      pv.className = 'v ' + (ps.pos > 0 ? 'pos' : ps.pos < 0 ? 'neg' : '');
      if (ps.pos !== Q.lastPos) { const st = P.$('#fm-ps', wrap); st.classList.remove('pop'); void st.offsetWidth; st.classList.add('pop'); }
      Q.lastPos = ps.pos;
      P.$('#fm-av', wrap).textContent = ps.avg == null ? '-' : L.fmt(ps.avg);
      if (trade.side) ctx.beep('tick');
      drawLadder();
      if (Q.rounds.length >= ROUNDS || G.expired) {
        Q.locked = true; P.$('#fm-form', wrap).classList.add('fm-lock'); updateWidth();
        setTimeout(() => { if (!dead) reveal(); }, 900);
        return;
      }
      P.$('#fm-rn', wrap).textContent = (Q.cur + 1) + '/' + ROUNDS;
      updateWidth();
      Q.f.theo.focus(); Q.f.theo.select();
      const gb = P.$('#fm-go', wrap); if (gb) { gb.disabled = true; setTimeout(() => { if (!dead && Q && !Q.locked) updateWidth(); }, 900); }
    }

    function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); setTimeout(() => el.classList.remove('shake'), 450); }

    function reveal() {
      if (Q.revealed) return;
      Q.revealed = true; Q.locked = true;
      const q = Q.q, T = q.truth;
      const noQuote = !Q.rounds.length;
      if (noQuote) { // timed out before any quote: score zero
        Q.rounds.push({ theo: T * 10, bid: T * 9, ask: T * 11, trade: { side: null, size: 0 } });
      }
      let pnlRel = 0; const per = [];
      Q.rounds.forEach((r) => { const p = L.tradePnl(r.trade, T); per.push(p); pnlRel += p.rel; });
      const last = Q.rounds[Q.rounds.length - 1];
      const err = L.errLog10(last.theo, T);
      const scale = L.tolScale(q);
      const sc = noQuote ? { total: 0 } : L.scoreQuestion(pnlRel, err, last.bid, last.ask, T, scale);
      G.results.push({ id: q.id, question: q.question, score: sc.total, pnl: pnlRel * 100, err });
      P.$$('.pn', wrap).forEach((n) => {
        const p = per[+n.dataset.i]; if (!p) return;
        const v = p.rel * 100; n.textContent = L.fmtSigned(v) ; n.className = 'pn ' + (v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : 'muted');
      });
      drawLadder();
      const pts = pnlRel * 100;
      const inside = last.bid <= T && T <= last.ask;
      const rv = P.$('#fm-rev', wrap);
      const next = G.qi + 1 < G.qs.length && !G.expired;
      rv.innerHTML =
        '<div class="fm-rev" style="border-top:1px solid var(--line);margin-top:20px;padding-top:18px">' +
        '<div class="fm-lab">Reference figure' + (q.truth_kind ? '<span class="fm-kind">' + esc(q.truth_kind) + '</span>' : '') + '</div><div class="fm-truthv">' + L.fmt(T) + ' <span class="muted" style="font-size:16px;font-weight:600">' + esc(q.unit) + '</span></div>' +
        '<div class="small muted">' + esc(q.truth_note || '') + (q.source_url ? ' <a href="' + esc(q.source_url) + '" target="_blank" rel="noopener noreferrer">Source</a>' : '') + '</div>' +
        (scale > 1.01 ? '<div class="small muted">This reference is fuzzy (' + (Array.isArray(q.typical_log10_error_range) ? 'good estimates land within about ' + L.fmtMult(Math.pow(10, q.typical_log10_error_range[1])) + 'x' : 'rough') + '), so accuracy is scored on a ' + L.fmtMult(scale) + 'x wider scale.</div>' : '') +
        '<div class="fm-score"><div><div class="fm-lab">P&amp;L</div><div class="big" style="color:var(' + (pts >= 0 ? '--ok' : '--bad') + ')">' + L.fmtSigned(pts) + '</div></div>' +
        '<div><div class="fm-lab">Your theo</div><div class="big">Off by ' + offBy(err) + '&times;</div></div>' +
        '<div><div class="fm-lab">Final market</div><div class="big" style="color:var(' + (inside ? '--ok' : '--bad') + ')">' + (inside ? 'Inside' : 'Missed') + '</div><div class="small muted">' + L.fmt(last.bid) + ' / ' + L.fmt(last.ask) + '</div></div>' +
        '<div><div class="fm-lab">Score</div><div class="big" style="color:var(--gold)">' + sc.total + '</div><div class="small muted">of 100</div></div></div>' +
        '<div class="fb info">' + esc(L.coach(last.theo, T, '', scale)) + '</div>' +
        (Array.isArray(q.decomposition) && q.decomposition.length ? '<details class="fm-det"><summary>Worked decomposition</summary><ol>' + q.decomposition.map((d) => '<li>' + esc(d) + '</li>').join('') + '</ol></details>' : '') +
        '<div class="row"><button class="btn primary" id="fm-next">' + (next ? 'Next' : 'Finish') + '</button><span class="muted small">P&amp;L in points: 1 pt = 1% of the reference per lot</span></div></div>';
      const nb = P.$('#fm-next', wrap); nb.focus();
      nb.onclick = () => { if (next && !G.expired) { G.qi++; question(); } else finish(); };
      const card = P.$('#fm-card', wrap);
      if (sc.total >= 85) { ctx.confetti(sc.total >= 95 ? 1.4 : 0.8); ctx.beep('win'); card.classList.add('pop'); }
      else if (sc.total < 35) { ctx.beep('bad'); shake(card); }
      else ctx.beep('tick');
      rv.style.scrollMarginTop = '76px'; setTimeout(() => { if (!dead) rv.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120);
    }

    function finish() {
      stopTimer();
      const n = G.results.length || 1;
      const avg = G.results.reduce((a, r) => a + r.score, 0) / n;
      const totalPnl = G.results.reduce((a, r) => a + r.pnl, 0);
      const prev = getBest(), isBest = avg > prev;
      if (isBest) localStorage.setItem(bestKey, String(avg));
      wrap.innerHTML =
        '<div class="card fm-rev"><div class="fm-score"><div><div class="fm-lab">Score</div><div class="big" style="color:var(--gold)">' + Math.round(avg) + '</div></div>' +
        '<div><div class="fm-lab">Total P&amp;L</div><div class="big" style="color:var(' + (totalPnl >= 0 ? '--ok' : '--bad') + ')">' + L.fmtSigned(totalPnl) + '</div></div>' +
        '<div><div class="fm-lab">Best</div><div class="big">' + Math.round(Math.max(avg, prev)) + '</div>' + (isBest ? '<div class="small" style="color:var(--ok)">New best</div>' : '') + '</div></div>' +
        G.results.map((r) => '<div class="fm-sumrow"><span class="q">' + esc(r.question) + '</span><span class="muted small">off by ' + offBy(r.err) + '&times;</span><span class="s">' + r.score + '</span></div>').join('') +
        '<div class="row" style="margin-top:14px"><button class="btn primary" id="fm-again">Play again</button><a class="btn" href="#/games">Games</a></div></div>';
      const ag = P.$('#fm-again', wrap); ag.focus(); ag.onclick = setup;
      if (avg >= 70 || isBest) { ctx.confetti(avg >= 85 ? 1.5 : 1); ctx.beep('win'); }
    }

    setup();
  }

  function unmount() {
    dead = true;
    if (timerId) { clearInterval(timerId); timerId = null; }
    if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
    styleEl = null; root = null;
  }

  const game = { title: 'Fermi Market Making', mount, unmount, _logic: L };
  (window.PrepGames = window.PrepGames || {}).fermi = game;
  if (typeof module !== 'undefined' && module.exports) module.exports = game;
})();
