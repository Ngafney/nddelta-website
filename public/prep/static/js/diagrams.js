/* Delta Prep lesson diagrams.
   Lesson and primer markdown contains a token on its own paragraph, for example
       {{diagram:dice-grid}}              or      {{diagram:payoff type=call K=50 prem=7 lo=30 hi=70}}
   P.md (marked + DOMPurify) leaves the token as plain text; this file wraps P.md and swaps each token for a
   trusted inline SVG figure built here. No SVG ever comes from content, so nothing needs to be allowed through DOMPurify.
   Unknown names are left as they are. All colors come from the site CSS variables, so both themes work. */
(function () {
  'use strict';
  const P = window.PrepApp;
  if (!P || !P.md) return;
  const esc = P.esc;
  const X = '×';
  const f = (n) => String(+(+n).toFixed(1));
  const fmt = (n) => String(+(+n).toFixed(2));
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const choose = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return Math.round(r); };

  // ---------- svg helpers (y is the vertical CENTER for text)
  const T = (x, y, s, c, a) => '<text x="' + f(x) + '" y="' + f(y) + '" dy=".35em" class="' + (c || '') + '" text-anchor="' + (a || 'middle') + '">' + esc(s) + '</text>';
  const R = (x, y, w, h, c, rx) => '<rect x="' + f(x) + '" y="' + f(y) + '" width="' + f(w) + '" height="' + f(h) + '" rx="' + (rx == null ? 4 : rx) + '" class="' + c + '"/>';
  const L = (x1, y1, x2, y2, c, mk) => '<line x1="' + f(x1) + '" y1="' + f(y1) + '" x2="' + f(x2) + '" y2="' + f(y2) + '" class="' + c + '"' + (mk ? ' marker-end="url(#' + mk + ')"' : '') + '/>';
  const C = (x, y, r, c) => '<circle cx="' + f(x) + '" cy="' + f(y) + '" r="' + f(r) + '" class="' + c + '"/>';
  const PL = (pts, c) => '<polyline points="' + pts.map((p) => f(p[0]) + ',' + f(p[1])).join(' ') + '" class="' + c + '"/>';
  const PA = (d, c, mk) => '<path d="' + d + '" class="' + c + '"' + (mk ? ' marker-end="url(#' + mk + ')"' : '') + '/>';
  const STAR = (cx, cy, r, c) => {
    const pts = [];
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; pts.push(f(cx + rr * Math.cos(a)) + ',' + f(cy + rr * Math.sin(a))); }
    return '<polygon points="' + pts.join(' ') + '" class="' + c + '"/>';
  };

  const D = {}; // name -> (params) => { h, title, desc, cap, svg }

  // ======================================================== Counting and probability
  D['dice-grid'] = (p) => {
    const t = +p.target || 7; const x0 = 52, y0 = 46, c = 40; let s = '', n = 0;
    s += T(x0 + 3 * c, 12, 'first die', 'm s');
    s += '<text transform="rotate(-90 14 ' + (y0 + 3 * c) + ')" x="14" y="' + (y0 + 3 * c) + '" dy=".35em" class="m s" text-anchor="middle">second die</text>';
    for (let k = 1; k <= 6; k++) { s += T(x0 + (k - 0.5) * c, y0 - 12, k, 'm'); s += T(x0 - 12, y0 + (k - 0.5) * c, k, 'm'); }
    for (let i = 1; i <= 6; i++) for (let j = 1; j <= 6; j++) {
      const hit = i + j === t; if (hit) n++;
      s += R(x0 + (j - 1) * c + 1, y0 + (i - 1) * c + 1, c - 2, c - 2, hit ? 'fg' : 'fc cl', 4) + T(x0 + (j - 0.5) * c, y0 + (i - 0.5) * c, i + j, hit ? 'og b' : '');
    }
    const g = gcd(n, 36);
    return { h: y0 + 6 * c + 6, title: 'Grid of all 36 outcomes of two dice, showing the sum of each', desc: 'A six by six grid. Each cell shows the sum of the two dice. The cells with sum ' + t + ' are highlighted, ' + n + ' of the 36.',
      cap: 'All 36 ordered pairs are equally likely. ' + n + ' of them add to ' + t + ', so the chance is ' + n + '/36 = ' + (n / g) + '/' + (36 / g) + '.', svg: s };
  };

  D['sum-counts'] = () => {
    const x0 = 17, w = 22, st = 27, base = 124, u = 17; let s = '';
    for (let v = 2; v <= 12; v++) {
      const n = 6 - Math.abs(v - 7); const x = x0 + (v - 2) * st; const hit = v === 7;
      s += R(x, base - n * u, w, n * u, hit ? 'fg' : 'fl', 3) + T(x + w / 2, base - n * u - 9, n, hit ? 'g b s' : 'm s') + T(x + w / 2, base + 13, v, hit ? 'b' : 'm');
    }
    s += L(10, base, 310, base, 'ax') + T(160, base + 34, 'sum of two dice', 'm s');
    return { h: 170, title: 'How many of the 36 outcomes give each sum', desc: 'Bar chart of counts for sums 2 to 12: 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1. The sum 7 is highlighted.',
      cap: 'Counts out of 36. A sum of 7 can happen 6 ways, a sum of 2 or 12 only 1 way, so the sums are not equally likely.', svg: s };
  };

  D['coin-tree'] = () => {
    const xs = [30, 105, 180, 255], y0 = 30, dy = 30; let s = '', base = '', hi = '', nodes = '';
    const ny = (k, j) => { const span = 1 << (3 - k); return y0 + (j * span + (span - 1) / 2) * dy; };
    const hot = new Set();
    for (let i = 0; i < 8; i++) { const heads = 3 - ((i >> 2 & 1) + (i >> 1 & 1) + (i & 1)); if (heads === 2) for (let k = 1; k <= 3; k++) hot.add(k + ':' + (i >> (3 - k))); }
    for (let k = 0; k < 3; k++) for (let j = 0; j < (1 << k); j++) for (let b = 0; b < 2; b++) {
      const cj = 2 * j + b; const line = L(xs[k], ny(k, j), xs[k + 1], ny(k + 1, cj), hot.has((k + 1) + ':' + cj) ? 'sg' : 'ln');
      if (hot.has((k + 1) + ':' + cj)) hi += line; else base += line;
    }
    for (let k = 0; k <= 3; k++) for (let j = 0; j < (1 << k); j++) nodes += C(xs[k], ny(k, j), 3.5, hot.has(k + ':' + j) || k === 0 ? 'fg' : 'fc cl');
    s += base + hi + nodes;
    [67, 142, 217].forEach((x, i) => { s += T(x, 10, 'flip ' + (i + 1), 'm s'); });
    for (let i = 0; i < 8; i++) {
      const seq = [2, 1, 0].map((sh) => (i >> sh & 1) ? 'T' : 'H').join(''); const on = seq.split('H').length - 1 === 2;
      if (on) s += R(264, y0 + i * dy - 11, 46, 22, 'fg', 11);
      s += T(287, y0 + i * dy, seq, on ? 'og b' : 'm');
    }
    return { h: y0 + 7 * dy + 20, title: 'Tree of three coin flips with 8 equally likely sequences', desc: 'A tree with two branches at each of three flips, up for heads and down for tails. The three sequences with exactly two heads, HHT, HTH and THH, are highlighted.',
      cap: 'Each flip branches up for heads and down for tails: 8 equally likely sequences. Exactly 2 heads happens on 3 of them, so the chance is 3/8.', svg: s };
  };

  // ======================================================== Expected value
  D['ev-balance'] = (p) => {
    const n = +p.faces || 4; const step = 240 / (n - 1), bw = Math.min(36, step - 8), by = 100; let s = '';
    s += T(160, 14, 'each face has weight 1/' + n, 'm s');
    s += L(18, by, 302, by, 'ax');
    for (let v = 1; v <= n; v++) { const x = 40 + (v - 1) * step; s += R(x - bw / 2, by - 38, bw, 36, 'fg', 5) + T(x, by - 20, '1/' + n, 'og s b') + T(x, by + 15, v, 'm'); }
    const mean = (n + 1) / 2, xm = 40 + (mean - 1) * step;
    s += '<polygon points="' + f(xm) + ',' + (by + 3) + ' ' + f(xm - 11) + ',' + (by + 30) + ' ' + f(xm + 11) + ',' + (by + 30) + '" class="fl"/>' + T(xm, by + 46, 'balance point ' + fmt(mean), 'b g');
    return { h: 160, title: 'Expected value as a balance point', desc: 'Equal weights on the faces 1 to ' + n + ' of a die sit on a beam. A triangle under the beam at ' + fmt(mean) + ' balances it.',
      cap: 'Expected value is the balance point of the weights. A fair ' + n + '-sided die balances at ' + fmt(mean) + ', halfway between the lowest and highest face.', svg: s };
  };

  const sumBoxes = (vals, total, labels, title, cap) => {
    const w = 54, gap = 22, x0 = 19, y = 28; let s = '';
    vals.concat([total]).forEach((v, i) => {
      const x = x0 + i * (w + gap), last = i === vals.length;
      s += R(x, y, w, 44, last ? 'fg' : 'fc cl', 8) + T(x + w / 2, y + 22, v, last ? 'og b lg' : 'lg') + T(x + w / 2, y + 62, labels[i], 'm s');
      if (i < vals.length) s += T(x + w + gap / 2, y + 22, i === vals.length - 1 ? '=' : '+', 'm lg');
    });
    return { h: 118, title: title, desc: title + '. ' + vals.join(' plus ') + ' equals ' + total + '.', cap: cap, svg: s };
  };
  D['ev-sum'] = () => sumBoxes([2.5, 2.5, 2.5], 7.5, ['die 1', 'die 2', 'die 3', 'expected sum'], 'Linearity: the expected sum of three 4-sided dice',
    'Linearity of expectation: the average of a sum is the sum of the averages. Each die averages 2.5, so the total is 7.5.');
  D['ev-indicator'] = () => sumBoxes([0.2, 0.2, 0.2], 0.6, ['card 1 red', 'card 2 red', 'card 3 red', 'expected reds'], 'Indicator trick: expected number of red cards in three',
    'Each card is red with probability 2/10, so its indicator averages 0.2. Add the three averages: 0.6 red cards expected.');

  // ======================================================== Conditional probability and Bayes
  D['face-cards'] = () => {
    const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']; let s = '';
    ranks.forEach((r, i) => { s += T(22 + i * 23, 12, r, 'm s'); });
    for (let row = 0; row < 4; row++) for (let i = 0; i < 13; i++) {
      const cls = i === 12 ? 'fg' : i >= 10 ? 'fgs sg1' : 'fc cl';
      s += C(22 + i * 23, 36 + row * 25, 8.5, cls);
    }
    s += C(60, 158, 6, 'fg') + T(70, 158, 'king', 'm s', 'start') + C(120, 158, 6, 'fgs sg1') + T(130, 158, 'other face card', 'm s', 'start') + C(236, 158, 5, 'fc cl') + T(245, 158, 'other', 'm s', 'start');
    return { h: 178, title: 'A deck of 52 cards with the 12 face cards and 4 kings marked', desc: 'Four rows of 13 dots, one dot per card. The J, Q and K columns are outlined as face cards and the four kings are filled.',
      cap: 'Given a face card, only the 12 outlined cards matter. 4 of them are kings, so the chance is 4/12 = 1/3.', svg: s };
  };

  D['urn-counts'] = () => {
    const cfg = [{ x: 22, name: 'Urn X', red: 2 }, { x: 182, name: 'Urn Y', red: 6 }]; let s = '';
    cfg.forEach((u) => {
      s += T(u.x + 50, 14, u.name + ': 10 draws', 'b s');
      for (let i = 0; i < 10; i++) s += C(u.x + (i % 5) * 25, 44 + Math.floor(i / 5) * 27, 9, (i < u.red ? 'fr' : 'fl') + (u.name === 'Urn X' && i < u.red ? ' rg' : ''));
      s += T(u.x + 50, 98, u.red + ' red, ' + (10 - u.red) + ' blue', 'm s');
    });
    s += T(160, 130, '8 red draws in all, and 2 of them came from urn X', 'm s');
    s += T(160, 154, 'P(urn X given red) = 2/8 = 1/4', 'b g lg');
    return { h: 172, title: 'Natural frequencies for the two urns', desc: 'Twenty imagined draws, ten from each urn. Urn X gives 2 red and 8 blue. Urn Y gives 6 red and 4 blue. Of the 8 red draws, 2 came from urn X.',
      cap: 'Imagine 20 draws, 10 from each urn. Keep only the red ones: 8 draws, and 2 of them (circled in gold) came from urn X.', svg: s };
  };

  // ======================================================== Combinatorics
  D['stars-bars'] = () => {
    const pat = 'ssbsbss'; let s = '';
    s += T(160, 14, '5 candies to 3 children: 5 stars and 2 bars', 'm s');
    const cx = (i) => 28 + i * 44;
    for (let i = 0; i < 7; i++) s += pat[i] === 's' ? STAR(cx(i), 58, 15, 'fg') : R(cx(i) - 2.5, 40, 5, 36, 'fl', 2);
    [[0, 1, 'A: 2'], [3, 3, 'B: 1'], [5, 6, 'C: 2']].forEach((g) => { const a = cx(g[0]) - 16, b = cx(g[1]) + 16; s += L(a, 88, b, 88, 'ln') + T((a + b) / 2, 104, g[2], 'm'); });
    s += T(160, 140, 'Choose which 2 of the 7 slots hold bars', 'm s') + T(160, 162, '7 choose 2 = ' + choose(7, 2), 'b g lg');
    return { h: 178, title: 'Stars and bars with 5 candies and 3 children', desc: 'Seven slots in a row hold five stars and two bars. The bars split the stars into groups of 2, 1 and 2 for children A, B and C.',
      cap: 'Each way of sharing is one row of stars and bars. Pick the positions of the 2 bars among 7 slots: 21 ways.', svg: s };
  };

  D['grid-paths'] = () => {
    const nx = (i) => 58 + i * 68, ny = (j) => 38 + j * 54; let s = '';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { if (i < 3) s += L(nx(i), ny(j), nx(i + 1), ny(j), 'ln'); if (j < 3) s += L(nx(i), ny(j), nx(i), ny(j + 1), 'ln'); }
    const path = [[0, 0], [1, 0], [1, 1], [2, 1], [3, 1], [3, 2], [3, 3]];
    s += PL(path.map((q) => [nx(q[0]), ny(q[1])]), 'sg');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const end = i === 3 && j === 3;
      s += C(nx(i), ny(j), 15, end ? 'fg' : 'fc cl') + T(nx(i), ny(j), choose(i + j, i), end ? 'og b' : '');
    }
    s += T(nx(0), 12, 'start', 'm s') + T(nx(3), ny(3) + 28, 'end', 'm s');
    return { h: ny(3) + 42, title: 'Counting lattice paths on a 3 by 3 grid', desc: 'A four by four grid of points. Each point shows the number of right-and-down paths from the top-left corner: 1 along the edges, then 2, 3, 4, 3, 6, 10, 4, 10, 20. One path is drawn in gold.',
      cap: 'Each number counts the paths that reach that point (add the number above and the number to the left). Every path to the corner is 3 rights and 3 downs, so 6 choose 3 = 20.', svg: s };
  };

  D['glue-block'] = () => {
    let s = ''; const y = 14;
    s += R(48, y, 96, 40, 'fgs sg1', 8) + R(54, y + 6, 40, 28, 'fc cl', 5) + R(98, y + 6, 40, 28, 'fc cl', 5) + T(74, y + 20, 'A') + T(118, y + 20, 'B');
    s += R(160, y, 48, 40, 'fc cl', 8) + T(184, y + 20, 'C') + R(224, y, 48, 40, 'fc cl', 8) + T(248, y + 20, 'D');
    s += T(160, 84, 'glue A and B: 3 blocks can be ordered 3! = 6 ways', 'm s');
    s += T(160, 106, 'inside the glued block: AB or BA, 2 ways', 'm s');
    s += T(160, 134, '6 ' + X + ' 2 = 12 line-ups', 'b g lg');
    return { h: 150, title: 'Glue trick for people who must sit together', desc: 'Four people A, B, C, D where A and B are joined into one block. Three blocks can be ordered in 6 ways and the block can be flipped in 2 ways, giving 12.',
      cap: 'A smaller example of the glue trick: with 4 people where A and B must sit together, treat AB as one block, then multiply by the 2 orders inside it.', svg: s };
  };

  // ======================================================== Recursion and states (chain diagrams)
  const chain = (nodes, edges, title, desc, cap) => {
    const n = nodes.length, y = 100, r = 24, xs = nodes.map((_, i) => (n === 2 ? 90 + i * 140 : 55 + i * (210 / (n - 1)))); let s = '';
    nodes.forEach((nd, i) => {
      const x = xs[i];
      s += nd.done ? C(x, y, r, 'fgs sg1') + C(x, y, r - 5, 'fgs sg1') + T(x, y, nd.l, 'b g') : C(x, y, r, 'fc cl') + T(x, y, nd.l, 'b lg');
      if (nd.loop) s += PA('M' + f(x - 12) + ' ' + (y - 21) + ' C' + f(x - 36) + ' ' + (y - 64) + ' ' + f(x + 36) + ' ' + (y - 64) + ' ' + f(x + 12) + ' ' + (y - 21), 'ar', 'AH') + T(x, y - 66, nd.loop, 'm');
      if (nd.sub) s += T(x, y + 38, nd.sub, 'm s');
      if (nd.e) s += T(x, y + 56, nd.e, nd.done ? 'm b' : 'b g');
    });
    for (let i = 0; i < n - 1; i++) s += L(xs[i] + r + 3, y, xs[i + 1] - r - 5, y, 'ar', 'AH') + T((xs[i] + xs[i + 1]) / 2, y - 13, edges[i], 'm');
    return { h: 172, title: title, desc: desc, cap: cap, svg: s };
  };
  D['chain-two-heads'] = () => chain([{ l: 'A', sub: '0 heads so far', e: 'E = 4', loop: '1/2' }, { l: 'B', sub: '1 head so far', e: 'E = 2', loop: '1/2' }, { l: 'Done', done: true, e: 'E = 0' }], ['1/2', '1/2'],
    'State diagram for waiting for two heads in total',
    'Three states in a row: A with no heads, B with one head, and Done. From A and from B a tails keeps you in place with probability 1/2 and a heads moves you forward with probability 1/2.',
    'Each arrow is one flip. Tails loops back, heads moves on. Reading off the arrows gives B = 1 + B/2, so B = 2, then A = 1 + B/2 + A/2, so A = 4.');
  D['chain-die-six'] = () => chain([{ l: 'Roll', sub: 'no six yet', e: 'E = 6', loop: '5/6' }, { l: 'Done', done: true, e: 'E = 0' }], ['1/6'],
    'State diagram for rolling until a six',
    'Two states. From Roll, a non-six with probability 5/6 loops back to Roll and a six with probability 1/6 moves to Done.',
    'One state is enough here: E = 1 + (5/6) E, so E = 6. In general the wait for a success of chance p averages 1/p trials.');

  // ======================================================== Markov chains and random walks
  D['walk-paths'] = () => {
    const y = (k) => 172 - k * 34, x = (t) => 46 + t * 40; let s = '';
    for (let k = 1; k <= 3; k++) s += L(36, y(k), 256, y(k), 'ln dsh');
    for (let k = 0; k <= 4; k++) s += T(22, y(k), k, 'm');
    s += L(36, y(4), 256, y(4), 'wall-g') + L(36, y(0), 256, y(0), 'wall-r') + T(268, y(4), 'goal', 'b ge', 'start') + T(268, y(0), 'ruin', 'b re', 'start');
    const paths = [[[1, 2, 1, 2, 3, 4], 'sg', 'fg'], [[1, 0], 'sl', 'fl'], [[1, 2, 3, 2, 1, 0], 'sm dsh2', 'fm']];
    paths.forEach((pt) => { s += PL(pt[0].map((v, t) => [x(t), y(v)]), pt[1]); const t = pt[0].length - 1; s += C(x(t), y(pt[0][t]), 4.5, pt[2]); });
    s += C(x(0), y(1), 5.5, 'fk');
    return { h: 190, title: 'Three sample random walk paths between two absorbing walls', desc: 'A walk starts at height 1 with walls at 0 and 4. One path climbs to 4 in five steps. One falls to 0 in one step. One wanders up to 3 and then falls to 0.',
      cap: 'Three sample paths from 1. Each step is up or down 1. The walk stops the moment it touches a wall.', svg: s };
  };

  D['walk-chain'] = () => {
    const xs = [0, 1, 2, 3, 4].map((i) => 34 + i * 63), y = 70, r = 15; let s = '';
    for (let i = 0; i < 4; i++) {
      const a = xs[i] + r + 3, b = xs[i + 1] - r - 3;
      if (i >= 1) s += L(a, y - 6, b, y - 6, 'ar', 'AH') + T((a + b) / 2, y - 18, '1/2', 'm s');
      if (i <= 2) s += L(b, y + 6, a, y + 6, 'ar', 'AH') + T((a + b) / 2, y + 19, '1/2', 'm s');
    }
    xs.forEach((x, i) => { const end = i === 0 || i === 4; s += C(x, y, r, end ? 'fgs sg1' : 'fc cl') + T(x, y, i, 'b'); });
    s += T(xs[0], 40, 'ruin', 'b re s') + T(xs[4], 40, 'goal', 'b ge s');
    s += T(160, 108, 'chance of reaching 4 first', 'm s');
    ['0', '1/4', '1/2', '3/4', '1'].forEach((v, i) => { s += T(xs[i], 128, v, 'b g'); });
    return { h: 142, title: 'State diagram of a fair random walk with walls at 0 and 4', desc: 'Five states 0 to 4. From each middle state the walk moves up or down with probability 1/2. States 0 and 4 stop the walk. Beneath each state is its chance of reaching 4 first: 0, 1/4, 1/2, 3/4, 1.',
      cap: 'Markov chain view: from each middle state, step up or down with probability 1/2. States 0 and 4 are absorbing. The numbers below are h(k), the chance of reaching 4 first.', svg: s };
  };

  D['ruin-line'] = () => {
    const x = (k) => 50 + k * 55, y = (v) => 130 - v * 100; let s = '';
    s += L(30, 130, 292, 130, 'ax') + L(30, 130, 30, 24, 'ax') + T(30, 12, 'chance of reaching 4', 'm s', 'start');
    s += T(22, 130, '0', 'm s', 'end') + T(22, 30, '1', 'm s', 'end');
    s += L(x(1), y(0.25), x(1), 130, 'sg dsh') + PL([[x(0), y(0)], [x(4), y(1)]], 'sg');
    ['0', '1/4', '1/2', '3/4', '1'].forEach((v, k) => {
      s += C(x(k), y(k / 4), k === 1 ? 6.5 : 4.5, k === 1 ? 'fg' : 'fl') + T(x(k) - 15, y(k / 4) - 13, v, k === 1 ? 'b g' : 'm s') + T(x(k), 146, k, 'm');
    });
    s += T(160, 168, 'starting position k', 'm s');
    return { h: 182, title: 'Chance of reaching 4 first is a straight line in the starting position', desc: 'A graph of h(k) for a fair walk with walls at 0 and 4: the points 0, 1/4, 1/2, 3/4 and 1 lie on a straight line. Starting at 1 gives 1/4.',
      cap: 'For a fair walk, h(k) = k/4 is a straight line from 0 at the ruin wall to 1 at the goal wall. Start at 1 and the chance is 1/4.', svg: s };
  };

  // ======================================================== Games and strategy
  D['redraw-bars'] = () => {
    const xs = [70, 160, 250], base = 140, u = 36; let s = '';
    s += L(24, base - 2 * u, 304, base - 2 * u, 'sg dsh') + T(14, base - 2 * u, '2', 'b g s', 'middle');
    [1, 2, 3].forEach((v, i) => {
      const x = xs[i];
      s += R(x - 28, base - v * u, 56, v * u, 'fc cl', 3);
      if (v < 2) s += R(x - 28, base - 2 * u, 56, (2 - v) * u, 'fg', 3);
      if (v === 3) s += R(x - 28, base - v * u, 56, v * u, 'fl', 3);
      s += T(x, base + 15, 'see ' + v, 'm') + T(x, base - Math.max(v, 2) * u - 11, v === 1 ? 'redraw' : v === 2 ? 'either' : 'keep', 'b s ' + (v === 3 ? '' : 'g'));
    });
    return { h: 170, title: 'Backward induction for the three-number redraw game', desc: 'Three bars for first draws 1, 2 and 3. A dashed line marks 2, the average value of redrawing. The bar for 1 is lifted to 2 by redrawing, 2 is a tie, and 3 is kept.',
      cap: 'Redrawing is worth 2 on average (dashed line). So redraw a 1, be indifferent at 2, keep a 3. Values with best play: 2, 2, 3, which average 7/3.', svg: s };
  };

  D['take-away'] = () => {
    const x = (i) => 24 + i * 23.5, y = 76; let s = '';
    for (let i = 0; i <= 12; i++) s += C(x(i), y, 10, i % 4 === 0 ? 'fg' : 'fc cl') + T(x(i), y, i, i % 4 === 0 ? 'og b s' : 's');
    s += PA('M' + f(x(7)) + ' ' + (y - 14) + ' Q' + f((x(7) + x(4)) / 2) + ' ' + (y - 58) + ' ' + f(x(4) + 2) + ' ' + (y - 14), 'ar', 'AH') + T((x(7) + x(4)) / 2, y - 54, 'take 3', 'm s');
    s += PA('M' + f(x(10)) + ' ' + (y - 14) + ' Q' + f((x(10) + x(8)) / 2) + ' ' + (y - 46) + ' ' + f(x(8) + 2) + ' ' + (y - 14), 'ar', 'AH') + T((x(10) + x(8)) / 2, y - 42, 'take 2', 'm s');
    s += T(160, 104, 'pile size', 'm s') + C(86, 128, 6, 'fg') + T(96, 128, 'mover loses', 'm s', 'start') + C(186, 128, 6, 'fc cl') + T(196, 128, 'mover wins', 'm s', 'start');
    return { h: 142, title: 'Safe positions in a take-away game', desc: 'A pile of 0 to 12 stones. Positions 0, 4, 8 and 12 are highlighted as losing for the player to move. Arrows show moving from 7 to 4 and from 10 to 8.',
      cap: 'A small example: take 1 to 3 stones, whoever takes the last stone wins. Piles 0, 4, 8, 12 lose for the player to move, so from any other pile take the amount that leaves a multiple of 4.', svg: s };
  };

  // ======================================================== Statistics and estimation
  D['sum-dist'] = () => {
    let cnt = [1]; for (let d = 0; d < 3; d++) { const nx = new Array(cnt.length + 4).fill(0); cnt.forEach((c, i) => { for (let k = 1; k <= 4; k++) nx[i + k] += c; }); cnt = nx; }
    const sums = []; cnt.forEach((c, i) => { if (c) sums.push([i, c]); }); // sums 3..12
    const x0 = 15, w = 26, st = 29.5, base = 130, u = 8, mean = 7.5, sd = Math.sqrt(3.75); const cx = (v) => x0 + (v - 3) * st + w / 2; let s = '';
    s += R(cx(mean - sd), 22, cx(mean + sd) - cx(mean - sd), base - 22, 'fgs', 0);
    sums.forEach((a) => { const v = a[0], c = a[1], x = x0 + (v - 3) * st; s += R(x, base - c * u, w, c * u, 'fl', 3) + T(x + w / 2, base - c * u - 9, c, 'm s') + T(x + w / 2, base + 13, v, 'm'); });
    s += L(cx(mean), 20, cx(mean), base, 'sg dsh') + T(cx(mean), 10, 'mean 7.5', 'b g s') + L(10, base, 310, base, 'ax') + T(160, base + 34, 'sum of three 4-sided dice (counts out of 64)', 'm s');
    return { h: 172, title: 'Distribution of the sum of three 4-sided dice', desc: 'Bars for sums 3 to 12 with counts 1, 3, 6, 10, 12, 12, 10, 6, 3, 1 out of 64. A dashed line marks the mean 7.5 and a shaded band shows one standard deviation, about 1.94, on each side.',
      cap: 'The mean is 7.5 and the standard deviation is about 1.94. The shaded band (mean plus or minus one standard deviation) holds most of the outcomes: sums 6 to 9 are ' + (cnt[6] + cnt[7] + cnt[8] + cnt[9]) + ' of the 64.', svg: s };
  };

  D['var-pythag'] = () => {
    const A = [50, 160], B = [180, 160], Cc = [50, 30]; let s = '';
    s += '<polygon points="' + A + ' ' + B + ' ' + Cc + '" class="fgs"/>' + L(A[0], A[1], B[0], B[1], 'sk') + L(A[0], A[1], Cc[0], Cc[1], 'sk') + L(B[0], B[1], Cc[0], Cc[1], 'sg') + PL([[A[0], A[1] - 12], [A[0] + 12, A[1] - 12], [A[0] + 12, A[1]]], 'ln');
    s += T(115, 180, 'die 1: 1.12', 'm s') + T(42, 90, 'die 2', 'm s', 'end') + T(42, 105, '1.12', 'm s', 'end');
    s += T(150, 82, 'sum: 1.58', 'b g', 'start');
    s += T(210, 128, '1.25 + 1.25 = 2.5', 'm s', 'start') + T(210, 146, 'sqrt(2.5) = 1.58', 'm s', 'start');
    return { h: 194, title: 'Independent spreads combine like the legs of a right triangle', desc: 'A right triangle with two equal legs of length 1.12, the standard deviation of one 4-sided die, and a hypotenuse of 1.58, the standard deviation of the sum of two dice.',
      cap: 'For independent pieces the variances add, so the standard deviations combine like the legs of a right triangle. Two dice: about 1.58, not 1.12 + 1.12 = 2.24.', svg: s };
  };

  D['avg-narrows'] = () => {
    const base = 140; const curve = (sd, pk) => { const pts = []; for (let z = -3; z <= 3.001; z += 0.1) pts.push([160 + z * 50, base - pk * Math.exp(-z * z / (2 * sd * sd))]); return pts; };
    let s = ''; const wide = curve(1, 56), nar = curve(0.5, 112);
    s += '<polygon points="' + nar.map((q) => f(q[0]) + ',' + f(q[1])).join(' ') + ' ' + f(nar[nar.length - 1][0]) + ',' + base + ' ' + f(nar[0][0]) + ',' + base + '" class="fgs"/>';
    s += L(10, base, 310, base, 'ax') + L(160, 30, 160, base, 'ln dsh') + PL(wide, 'sl') + PL(nar, 'sg') + T(160, base + 14, 'mean', 'm s');
    s += L(30, 12, 52, 12, 'sl') + T(58, 12, 'one reading', 'm s', 'start') + L(150, 12, 172, 12, 'sg') + T(178, 12, 'average of 4 readings', 'm s', 'start');
    return { h: 166, title: 'Averaging narrows the spread', desc: 'Two bell curves with the same mean. The curve for one reading is wide. The curve for the average of four readings is half as wide and twice as tall.',
      cap: 'Averaging n independent readings divides the variance by n, so the spread shrinks by the square root of n. Four readings cut the spread in half.', svg: s };
  };

  // ======================================================== Options
  const payoffFrame = (lo, hi, K, ymax, title, sub) => {
    const px0 = 40, px1 = 300, py0 = sub ? 46 : 36, py1 = 168, ym = (py0 + py1) / 2; const hs = (py1 - py0) / 2 / (ymax * 1.12);
    return { px0, px1, py0, py1, ym, X: (S) => px0 + (S - lo) / (hi - lo) * (px1 - px0), Y: (v) => ym - v * hs,
      base: T(px0 - 4, 13, title, 'b', 'start') + (sub ? T(px0 - 4, 30, sub, 'm s', 'start') : '') + L(px0, ym, px1, ym, 'ax') + L(px0, py0, px0, py1, 'ax') + T(px0 - 6, ym, '0', 'm s', 'end') +
        L((px0 + (K - lo) / (hi - lo) * (px1 - px0)), py0, (px0 + (K - lo) / (hi - lo) * (px1 - px0)), py1, 'ln dsh') +
        T(px0, py1 + 14, lo, 'm s') + T(px0 + (K - lo) / (hi - lo) * (px1 - px0), py1 + 14, 'K = ' + K, 'b s') + T(px1, py1 + 14, hi, 'm s') + T((px0 + px1) / 2 + 60, py1 + 30, 'price at expiry S', 'm s') };
  };

  D['payoff'] = (p) => {
    const type = p.type || 'call', K = +p.K || 50, prem = +p.prem || 0, both = p.side === 'both', sg = p.side === 'short' ? -1 : 1;
    const lo = p.lo != null ? +p.lo : K - 20, hi = p.hi != null ? +p.hi : K + 20; const marks = (p.mark || '').split(',').filter(Boolean).map(Number);
    const pay = (S) => type === 'call' ? Math.max(S - K, 0) : type === 'put' ? Math.max(K - S, 0) : Math.abs(S - K);
    const val = (S, g) => g * (pay(S) - prem); const sides = both ? [1, -1] : [sg];
    let ymax = 0; sides.forEach((g) => [lo, K, hi].forEach((S) => { ymax = Math.max(ymax, Math.abs(val(S, g)), Math.abs(pay(S))); })); ymax = ymax || 1;
    const name = type === 'call' ? 'call' : type === 'put' ? 'put' : 'straddle';
    const bes = prem > 0 ? (type === 'call' ? [K + prem] : type === 'put' ? [K - prem] : [K - prem, K + prem]).filter((b) => b > lo && b < hi) : [];
    const title = both ? 'Long and short ' + name + ', strike ' + K : (sg > 0 ? 'Long ' : 'Short ') + name + ', strike ' + K;
    const sub = bes.length ? 'premium ' + prem + ', break-even ' + bes.join(' and ') : null;
    const fr = payoffFrame(lo, hi, K, ymax, title, sub); let s = fr.base;
    const xsS = [lo, K, hi];
    sides.forEach((g) => {
      if (prem > 0) s += PL(xsS.map((S) => [fr.X(S), fr.Y(g * pay(S))]), 'sm dsh2');
      s += PL(xsS.map((S) => [fr.X(S), fr.Y(val(S, g))]), g > 0 ? 'sg' : 'sl');
      if (both) { const e = Math.abs(val(hi, g)) >= Math.abs(val(lo, g)) ? hi : lo; const S = K + (e - K) * 0.7; s += T(fr.X(S), fr.Y(val(S, g)) + (g > 0 ? -15 : 16), g > 0 ? 'long' : 'short', 'b s ' + (g > 0 ? 'g' : 'tl')); }
    });
    bes.forEach((b) => { s += C(fr.X(b), fr.ym, 4.5, 'fk'); });
    marks.forEach((S) => { const v = val(S, sg); s += C(fr.X(S), fr.Y(v), 4.5, 'fk') + T(fr.X(S) + (v < 0 || type === 'put' ? 8 : -8), fr.Y(v) + (v >= 0 ? -14 : 17), 'S = ' + S + ': ' + (prem > 0 ? 'profit ' : 'pays ') + v, 'b s', v < 0 || type === 'put' ? 'start' : 'end'); });
    let cap;
    if (both) cap = 'Long and short are mirror images: whatever the buyer gains, the seller loses.';
    else if (type === 'straddle') cap = 'A straddle is a call plus a put at one strike. Dashed: payoff, always |S - K|. Solid: profit after paying the premium ' + prem + '. It wins when S ends more than ' + prem + ' away from K.';
    else if (prem > 0) cap = 'Dashed: what the ' + name + ' pays at expiry. Solid: profit after paying the premium ' + prem + '. Break-even is K ' + (type === 'call' ? '+' : '-') + ' premium = ' + bes[0] + '. Below it you lose, and the loss is never more than the premium.';
    else cap = type === 'call' ? 'A long call pays nothing at or below the strike, then rises one for one as S climbs above it.' : 'A long put pays nothing at or above the strike, then rises one for one as S falls below it.';
    return { h: fr.py1 + 40, title: title, desc: 'Graph of ' + (prem > 0 ? 'profit' : 'payoff') + ' at expiry against the price at expiry for a ' + name + ' with strike ' + K + (prem > 0 ? ' and premium ' + prem : '') + '.', cap: cap, svg: s };
  };

  D['parity'] = (p) => {
    const K = +p.K || 50, lo = p.lo != null ? +p.lo : K - 20, hi = p.hi != null ? +p.hi : K + 20; const ymax = hi - K;
    const fr = payoffFrame(lo, hi, K, ymax, 'Long call + short put, strike ' + K, null); let s = fr.base; const xsS = [lo, K, hi];
    s += PL(xsS.map((S) => [fr.X(S), fr.Y(Math.max(S - K, 0))]), 'sg thin') + PL(xsS.map((S) => [fr.X(S), fr.Y(-Math.max(K - S, 0))]), 'sl thin') + PL(xsS.map((S) => [fr.X(S), fr.Y(S - K)]), 'sk dsh2');
    const ly = fr.py1 + 46;
    s += L(20, ly, 42, ly, 'sg thin') + T(48, ly, 'long call', 'm s', 'start') + L(120, ly, 142, ly, 'sl thin') + T(148, ly, 'short put', 'm s', 'start') + L(222, ly, 244, ly, 'sk dsh2') + T(250, ly, 'sum', 'm s', 'start');
    return { h: ly + 12, title: 'Put-call parity: long call plus short put', desc: 'Graph of three payoff lines at expiry for strike ' + K + ': a long call, a short put, and their sum, which is the straight line S minus K.',
      cap: 'Add the two payoffs at every price and the kink cancels: a long call plus a short put is the straight line S - K. That is put-call parity.', svg: s };
  };

  // ======================================================== Market making
  D['ladder'] = (p) => {
    const bid = +p.bid || 2, ask = +p.ask || 3, fair = p.fair != null ? +p.fair : (bid + ask) / 2; const ya = 46, yf = 120, yb = 194; let s = '';
    s += R(120, ya - 20, 120, 40, 'fr', 8) + T(180, ya - 6, 'ASK ' + fmt(ask), 'on b lg') + T(180, ya + 10, 'you sell here', 'on s');
    s += R(120, yb - 20, 120, 40, 'fe', 8) + T(180, yb - 6, 'BID ' + fmt(bid), 'on b lg') + T(180, yb + 10, 'you buy here', 'on s');
    s += L(120, yf, 240, yf, 'sg dsh') + T(180, yf - 12, 'fair value ' + fmt(fair), 'b g s');
    s += L(100, ya, 100, yb, 'ax') + L(94, ya, 106, ya, 'ax') + L(94, yb, 106, yb, 'ax') + T(52, yf - 9, 'spread', 'm s') + T(52, yf + 9, fmt(ask - bid), 'b');
    s += L(272, yf - 6, 272, ya + 2, 'ar ag', 'AG') + T(284, (ya + yf) / 2, '+' + fmt(ask - fair), 'b g s', 'start');
    s += L(272, yf + 6, 272, yb - 2, 'ar ag', 'AG') + T(284, (yb + yf) / 2, '+' + fmt(fair - bid), 'b g s', 'start');
    return { h: 226, title: 'Bid, ask and fair value on a price ladder', desc: 'A vertical ladder. The ask ' + fmt(ask) + ' is on top, the fair value ' + fmt(fair) + ' in the middle and the bid ' + fmt(bid) + ' at the bottom. The gap between bid and ask is the spread, ' + fmt(ask - bid) + '.',
      cap: 'You buy at the bid and sell at the ask, both measured from fair value. Each trade with an uninformed customer earns the edge shown on the right, here half the spread.', svg: s };
  };

  D['informed-zones'] = (p) => {
    const bid = +p.bid || 2, ask = +p.ask || 3, n = +p.faces || 4; const x = (v) => 24 + (v - 0.5) / n * 272; let s = '';
    s += R(x(0.5), 40, x(bid) - x(0.5), 70, 'zr', 0) + R(x(bid), 40, x(ask) - x(bid), 70, 'ze', 0) + R(x(ask), 40, x(n + 0.5) - x(ask), 70, 'zr', 0);
    s += T((x(0.5) + x(bid)) / 2, 54, 'informed sells', 'm s') + T((x(bid) + x(ask)) / 2, 54, 'no trade', 'm s') + T((x(ask) + x(n + 0.5)) / 2, 54, 'informed buys', 'm s');
    s += L(x(bid), 40, x(bid), 118, 'ln dsh') + L(x(ask), 40, x(ask), 118, 'ln dsh') + T(x(bid), 128, 'bid ' + fmt(bid), 'b s') + T(x(ask), 128, 'ask ' + fmt(ask), 'b s');
    let tot = 0;
    for (let v = 1; v <= n; v++) { const loss = Math.max(v - ask, 0) + Math.max(bid - v, 0); tot += loss; s += C(x(v), 84, 12, 'fc cl') + T(x(v), 84, v, 'b') + T(x(v), 168, loss ? '-' + fmt(loss) : '0', loss ? 'b re' : 'm'); }
    s += T(160, 148, 'your result against someone who knows the roll', 'm s');
    return { h: 182, title: 'Where an informed trader trades against your quotes', desc: 'The faces 1 to ' + n + ' of a die on a line with your bid ' + fmt(bid) + ' and ask ' + fmt(ask) + '. An informed trader sells to you when the value is below your bid and buys from you when it is above your ask. Your loss per face is shown below each face.',
      cap: 'Someone who knows the roll only trades when it is outside your quotes, and then always on the side that hurts you. Average loss per roll here: ' + fmt(tot / n) + '.', svg: s };
  };

  // ======================================================== rendering
  let uid = 0;
  function render(name, params) {
    const d = D[name]; if (!d) return null;
    let o; try { o = d(params || {}); } catch (e) { return null; }
    const n = ++uid;
    const svg = o.svg.replace(/#AH/g, '#dgah' + n).replace(/#AG/g, '#dgag' + n);
    return '<figure class="dg"><svg viewBox="0 0 320 ' + Math.round(o.h) + '" role="img" aria-label="' + esc(o.title) + '"><title>' + esc(o.title) + '</title><desc>' + esc(o.desc) + '</desc>' +
      '<defs><marker id="dgah' + n + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="ahf"/></marker>' +
      '<marker id="dgag' + n + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="ahg"/></marker></defs>' + svg + '</svg>' +
      '<figcaption>' + esc(o.cap) + '</figcaption></figure>';
  }

  const TOKEN = /<p>\s*\{\{diagram:([a-z0-9-]+)((?:\s+[A-Za-z0-9]+=[^\s}]+)*)\s*\}\}\s*<\/p>/g;
  const baseMd = P.md;
  P.md = function (text, inline) {
    const html = baseMd(text, inline);
    if (inline || html.indexOf('{{diagram:') < 0) return html;
    return html.replace(TOKEN, (m, name, rest) => {
      const params = {}; String(rest || '').replace(/([A-Za-z0-9]+)=([^\s}]+)/g, (_, k, v) => { params[k] = v; });
      return render(name, params) || '';
    });
  };
  P.diagrams = { names: Object.keys(D), render: render };

  // ---------- styles (all colors from the site theme variables)
  const css = '.dg{margin:18px auto;max-width:480px;text-align:center}.dg svg{display:block;width:100%;height:auto}' +
    '.dg figcaption{font-size:13px;line-height:1.45;color:var(--muted);margin-top:8px;text-align:center}' +
    '.dg text{font-family:inherit;font-size:13px;fill:var(--ink)}.dg text.lg{font-size:15px}.dg text.s{font-size:11.5px}.dg text.b{font-weight:700}' +
    '.dg text.m{fill:var(--muted)}.dg text.g{fill:var(--gold-ink)}.dg text.og{fill:var(--on-gold)}.dg text.on{fill:var(--on-accent)}' +
    '.dg text.re{fill:var(--hard)}.dg text.ge{fill:var(--easy)}.dg text.tl{fill:var(--link)}' +
    '.dg .fg{fill:var(--gold)}.dg .fgs{fill:var(--gold-soft)}.dg .fc{fill:var(--card-2)}.dg .cl{stroke:var(--line-2);stroke-width:1.2}' +
    '.dg .fl{fill:var(--link)}.dg .fr{fill:var(--hard)}.dg .fe{fill:var(--easy)}.dg .fk{fill:var(--ink)}.dg .fm{fill:var(--muted)}' +
    '.dg .zr{fill:var(--hard);fill-opacity:.16}.dg .ze{fill:var(--easy);fill-opacity:.16}' +
    '.dg .sg1{stroke:var(--gold);stroke-width:2}.dg .rg{stroke:var(--gold);stroke-width:3}' +
    '.dg .ln,.dg .ax,.dg .ar,.dg .sg,.dg .sl,.dg .sk,.dg .sm,.dg .wall-g,.dg .wall-r{fill:none;stroke-linecap:round;stroke-linejoin:round}' +
    '.dg .ln{stroke:var(--line-2);stroke-width:1.3}.dg .ax{stroke:var(--muted);stroke-width:1.3}.dg .ar{stroke:var(--muted);stroke-width:1.6}.dg .ar.ag{stroke:var(--gold)}' +
    '.dg .sg{stroke:var(--gold);stroke-width:3}.dg .sl{stroke:var(--link);stroke-width:3}.dg .sk{stroke:var(--ink);stroke-width:2.6}.dg .sm{stroke:var(--muted);stroke-width:1.8}.dg .thin{stroke-width:2}' +
    '.dg .wall-g{stroke:var(--easy);stroke-width:4}.dg .wall-r{stroke:var(--hard);stroke-width:4}' +
    '.dg .dsh{stroke-dasharray:4 4}.dg .dsh2{stroke-dasharray:7 5}.dg .ahf{fill:var(--muted)}.dg .ahg{fill:var(--gold)}';
  const st = document.createElement('style'); st.id = 'diagrams-css'; st.textContent = css; document.head.appendChild(st);
})();
