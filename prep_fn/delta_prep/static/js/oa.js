/* Delta Prep: Assessments (simulated online assessment). Hub, code page, test runner, review, account card. */
(function () {
  const P = window.PrepApp;
  const { $, $$, esc, h } = P;
  const KEY = 'prep_oa_active';

  // ---------- styles (self-contained, theme aware via the site's CSS variables)
  /* ===== OA styles: start ===== */
  const css = `
.oa-sub{margin:-6px 0 18px;max-width:640px}
.oa-presets{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin-bottom:18px}
.oa-preset{display:flex;flex-direction:column;gap:6px;color:inherit;transition:border-color .15s,box-shadow .15s,transform .15s}
.oa-preset:hover{text-decoration:none;border-color:var(--gold);box-shadow:var(--shadow-h);transform:translateY(-1px)}
.oa-preset h3{margin:0;font-size:18px}
.oa-facts{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0}
.oa-two{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:14px;align-items:start}
@media(max-width:820px){.oa-two{grid-template-columns:1fr}}
.oa-form label{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;font-weight:600;color:var(--muted);margin:14px 0 6px}
.oa-form label b{color:var(--ink);font-variant-numeric:tabular-nums;font-weight:650}
.oa-form input[type=range]{width:100%;accent-color:var(--gold)}
.oa-form .pair{display:flex;gap:10px;align-items:center}
.oa-form .pair input{width:80px}
.oa-topics{display:flex;gap:6px;flex-wrap:wrap}
.oa-note{font-size:13px;color:var(--muted);margin:14px 0 0}
.oa-banner{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border-color:var(--gold);background:var(--gold-soft);margin-bottom:16px}
.oa-code{font:650 28px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.14em;color:var(--ink)}
.oa-rules{margin:10px 0 0;padding-left:18px;color:var(--muted);font-size:14.5px;line-height:1.7}
/* runner */
body.oa-run #nav,body.oa-run #who,body.oa-run .foot{visibility:hidden}
.oa-wrap{max-width:760px;margin:0 auto}
.oa-top{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:6px 0 10px}
.oa-prog{font-size:13px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.oa-dots{display:flex;gap:6px;align-items:center;flex:1;justify-content:center;flex-wrap:wrap}
.oa-dots i{width:9px;height:9px;border-radius:50%;background:var(--line-2);transition:background .2s,transform .2s}
.oa-dots i.d{background:var(--muted)} .oa-dots i.c{background:var(--gold);transform:scale(1.35);box-shadow:var(--ring)}
.oa-timer{font:650 30px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;color:var(--ink);min-width:86px;text-align:right}
.oa-timer.low{color:var(--bad)}
.oa-bar{height:4px;border-radius:99px;background:var(--line);overflow:hidden;margin-bottom:16px}
.oa-bar i{display:block;height:100%;width:100%;background:var(--gold);transition:background .3s}
.oa-bar i.low{background:var(--bad)}
.oa-card .stmt{min-height:90px}
.oa-act{display:flex;gap:10px;align-items:center;margin-top:14px}
.oa-act .grow{flex:1}
.oa-foot{font-size:13px;color:var(--muted);margin-top:14px}
/* result + review */
.oa-sum{display:flex;gap:22px;align-items:center;flex-wrap:wrap}
.oa-grade{font-size:64px;font-weight:700;line-height:1;letter-spacing:-.03em;color:var(--gold);min-width:92px;text-align:center}
.oa-score{font-size:40px;font-weight:650;letter-spacing:-.03em;line-height:1.05;font-variant-numeric:tabular-nums}
.oa-score span{font-size:18px;color:var(--muted);font-weight:500}
.oa-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:16px 0 4px;width:100%}
.oa-stats div{border:1px solid var(--line);border-radius:var(--r-s);padding:10px 12px}
.oa-stats b{display:block;font-size:20px;font-variant-numeric:tabular-nums}
.oa-stats span{font-size:12.5px;color:var(--muted)}
.oa-rv{margin-top:14px}
.oa-rv .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
.oa-rv .pill{font-size:12px;font-weight:650;padding:2px 10px;border-radius:99px}
.oa-rv .pill.ok{background:color-mix(in srgb,var(--ok) 14%,transparent);color:var(--ok)}
.oa-rv .pill.no{background:color-mix(in srgb,var(--bad) 12%,transparent);color:var(--bad)}
.oa-rv .ans{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:10px 0;font-size:14.5px}
.oa-rv .ans dt{color:var(--muted)} .oa-rv .ans dd{margin:0;font-weight:600}
.oa-rv details>summary{cursor:pointer;font-weight:650;margin-top:6px}
.oa-lb td.rt{color:var(--muted);font-size:12px}
`;
  /* ===== OA styles: end ===== */
  if (!document.getElementById('oa-css')) { const s = document.createElement('style'); s.id = 'oa-css'; s.textContent = css; document.head.appendChild(s); }

  // ---------- helpers
  const mmss = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const dur = (s) => (s % 60 === 0 ? (s / 60) + ' min' : s < 60 ? s + ' s' : mmss(s));
  const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
  const save = (o) => { if (o) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY); };
  const link = (code) => location.origin + location.pathname + '#/oa/c/' + code;
  const facts = (c) => '<div class="oa-facts"><span class="chip">' + c.n + ' problems</span><span class="chip">' + dur(c.seconds) + ' each</span><span class="chip">Difficulty ' + c.lo + (c.hi !== c.lo ? '-' + c.hi : '') + '</span>' +
    (c.topics && c.topics.length ? '<span class="chip">' + esc(c.topics.length > 2 ? c.topics.length + ' topics' : c.topics.join(', ')) + '</span>' : '') + '</div>';
  const copy = async (text, msg) => { try { await navigator.clipboard.writeText(text); P.toast(msg || 'Copied'); } catch (e) { P.toast(text); } };
  const guestLine = () => (P.me ? '' : '<p class="oa-note">Guests can take any assessment, but only logged-in users appear on leaderboards.</p>');

  async function begin(code, app) {
    try {
      const st = await P.api('/oa/code/' + encodeURIComponent(code) + '/start', { body: {} });
      if (st.status === 'done') { save(null); location.hash = '#/oa/review/' + encodeURIComponent(st.token); return; }
      save({ token: st.token, code: st.code || code });
      if (location.hash === '#/oa/run') P.route(); else location.hash = '#/oa/run';
    } catch (e) { P.toast(e.message); }
  }

  // ---------------------------------------------------------------- hub
  P.route('/oa', async (app) => {
    app.innerHTML = '<h1>Assessments</h1><p class="muted oa-sub">Timed problem sets under real conditions. One try per problem, no hints, graded out of 100. Share a code and everyone gets the same test.</p><div id="oabody"><p class="muted">Loading</p></div>';
    let cfg;
    try { cfg = await P.api('/oa/config'); } catch (e) { $('#oabody').innerHTML = '<div class="card">' + esc(e.message) + '</div>'; return; }
    const act = saved();
    const resume = act ? '<div class="card oa-banner"><div><b>Assessment in progress</b><div class="muted small">Code ' + esc(act.code) + '. The clock keeps running.</div></div><a class="btn primary" href="#/oa/run">Resume</a></div>' : '';
    const pre = cfg.presets.map((p) => '<a class="card oa-preset" href="#/oa/c/' + p.code + '"><h3>' + esc(p.name) + '</h3><div class="muted small">' + esc(p.blurb || '') + '</div>' + facts(p) +
      '<div class="muted small" style="margin-top:auto">' + (p.taken ? p.taken + ' taken' + (p.top ? ' · top ' + p.top.score : '') : 'Be the first') + (p.me && p.me.best != null ? ' · you ' + p.me.best : '') + '</div></a>').join('');
    const topics = cfg.topics;
    $('#oabody').innerHTML = resume + (cfg.ready ? '' : '<div class="card muted" style="margin-bottom:14px">The problem bank is still loading. Check back soon.</div>') + '<div class="oa-presets">' + pre + '</div>' +
      '<div class="oa-two"><div class="card oa-form"><h3 style="margin:0">Build your own</h3><div class="muted small">A random set within your settings. You get a code to share.</div>' +
      '<label>Difficulty range (1 easy to 10 hard)<b id="ov-d"></b></label><div class="pair"><input type="number" id="o-lo" min="1" max="10" value="3"><span class="muted">to</span><input type="number" id="o-hi" min="1" max="10" value="7"></div>' +
      '<label>Problems<b id="ov-n"></b></label><input type="range" id="o-n" min="' + cfg.limits.n[0] + '" max="' + cfg.limits.n[1] + '" value="8">' +
      '<label>Time per problem<b id="ov-s"></b></label><input type="range" id="o-s" min="0.5" max="10" step="0.5" value="2">' +
      '<label>Topics<b class="muted small" style="font-weight:500">optional</b></label><div class="oa-topics" id="o-t">' + topics.map((t) => '<span class="chip btnlike" data-t="' + esc(t) + '">' + esc(t) + '</span>').join('') + '</div>' +
      '<label>Mix</label><select id="o-m"><option value="0.25">Mostly familiar</option><option value="0.5" selected>Balanced</option><option value="0.75">Mostly new</option></select>' +
      '<div id="o-err" class="fb bad" hidden></div><div class="row" style="margin-top:16px"><button class="btn primary" id="o-go">Create assessment</button></div></div>' +
      '<div class="card"><h3 style="margin:0">Have a code?</h3><div class="muted small">Take the same test as a friend.</div><form id="o-cf" class="answer" style="margin-top:12px"><input type="text" id="o-c" maxlength="12" placeholder="e.g. K7QM4X" autocomplete="off" style="text-transform:uppercase"><button class="btn primary">Go</button></form>' +
      guestLine() + '</div></div>';
    const lo = $('#o-lo'), hi = $('#o-hi'), n = $('#o-n'), s = $('#o-s');
    const upd = () => { $('#ov-d').textContent = lo.value + ' to ' + hi.value; $('#ov-n').textContent = n.value; $('#ov-s').textContent = s.value + ' min'; };
    [lo, hi, n, s].forEach((x) => x.oninput = upd); upd();
    $('#o-t').onclick = (e) => { const c = e.target.closest('.chip'); if (c) c.classList.toggle('on'); };
    $('#o-cf').onsubmit = (e) => { e.preventDefault(); const c = $('#o-c').value.replace(/[^A-Za-z0-9]/g, '').toUpperCase(); if (c) location.hash = '#/oa/c/' + c; };
    $('#o-go').onclick = async () => {
      const err = $('#o-err'); err.hidden = true;
      if (!(+lo.value >= 1 && +hi.value <= 10 && +lo.value <= +hi.value)) { err.textContent = 'Difficulty must run from a low of at least 1 to a high of at most 10, low first.'; err.hidden = false; return; }
      const go = $('#o-go'); if (go.disabled) return; go.disabled = true;
      try {
        const c = await P.api('/oa/create', { body: { lo: +lo.value, hi: +hi.value, n: +n.value, seconds: Math.round(+s.value * 60), mix: +$('#o-m').value, topics: $$('#o-t .chip.on').map((x) => x.dataset.t) } });
        location.hash = '#/oa/c/' + c.code;
      } catch (ex) { go.disabled = false; err.textContent = ex.message; err.hidden = false; }
    };
  });

  P.route('/oa/code/:code', (app, a) => { location.replace('#/oa/c/' + encodeURIComponent(a.code)); });
  // ---------------------------------------------------------------- code page (rules, start, leaderboard)
  P.route('/oa/c/:code', async (app, a) => {
    let c, b;
    try { [c, b] = await Promise.all([P.api('/oa/code/' + encodeURIComponent(a.code)), P.api('/oa/code/' + encodeURIComponent(a.code) + '/board')]); }
    catch (e) { app.innerHTML = '<p><a href="#/oa">← Assessments</a></p><div class="card" style="max-width:520px"><b>' + (e.status === 404 ? 'No assessment with code ' + esc(a.code) + '.' : esc(e.message)) + '</b><p class="muted">' + (e.status === 404 ? 'Check the code for typos (letters and numbers only), or ask whoever shared it.' : 'Try again in a moment.') + '</p><a class="btn primary" href="#/oa">Back to Assessments</a></div>'; return; }
    const act = saved(); const resuming = c.resume || (act && act.code === c.code);
    const rows = b.rows.map((r) => '<tr class="' + (r.me ? 'me' : '') + '"><td class="rk">' + (r.rank <= 3 ? '<span class="medal m' + r.rank + '">' + r.rank + '</span>' : r.rank) + '</td><td>' + esc(r.name) + (r.me ? ' (you)' : '') +
      (r.retakes ? ' <span class="chip" title="' + (r.is_retake ? 'Best score came on a retake' : 'Has retaken this one') + '">' + (r.is_retake ? 'retake' : r.retakes + ' retake' + (r.retakes > 1 ? 's' : '')) + '</span>' : '') + '</td>' +
      '<td class="sc">' + r.score + ' · ' + esc(r.grade) + '</td><td class="rt">' + mmss(r.time_used) + '</td><td class="rt">' + (r.percentile == null ? '' : r.percentile + '%') + '</td></tr>').join('');
    app.innerHTML = '<p><a href="#/oa">← Assessments</a></p><h1>' + esc(c.name || 'Assessment') + '</h1>' +
      '<div class="oa-two"><div class="card"><div class="muted small">Code</div><div class="row" style="gap:14px"><span class="oa-code">' + esc(c.code) + '</span><button class="btn" id="o-cp">Copy link</button></div>' + facts(c) +
      '<ul class="oa-rules"><li>Each problem has its own countdown, timed by our server.</li><li>One answer per problem. No going back, no hints, no solutions.</li><li>Right or wrong stays hidden until the end, then you see your grade and every solution.</li><li>Problems mix familiar practice classics with new ones.</li></ul>' +
      '<div class="row" style="margin-top:16px"><button class="btn primary" id="o-st">' + (resuming ? 'Resume' : (c.me && c.me.best != null ? 'Retake' : 'Start')) + '</button>' +
      (c.me && c.me.best != null ? '<span class="muted small">Your best: ' + c.me.best + ' (' + esc(c.me.grade) + ')</span>' : '') + '</div>' + guestLine() + '</div>' +
      '<div class="card"><h3 style="margin:0 0 10px">Leaderboard</h3>' + (rows ? '<table class="lb oa-lb"><thead><tr><th>#</th><th>Name</th><th>Score</th><th>Time</th><th>Pctl</th></tr></thead><tbody>' + rows + '</tbody></table>' : '<p class="muted">Nobody yet. Set the first score.</p>') +
      '<p class="muted small" style="margin-bottom:0">' + b.takers + ' taker' + (b.takers === 1 ? '' : 's') + '. Best attempt per person counts.</p></div></div>';
    $('#o-cp').onclick = () => copy(link(c.code), 'Link copied');
    $('#o-st').onclick = () => { if (c.resume) { save({ token: c.resume, code: c.code }); location.hash = '#/oa/run'; } else if (act && act.code === c.code) location.hash = '#/oa/run'; else begin(c.code, app); };
  });

  // ---------------------------------------------------------------- the test
  P.route('/oa/run', async (app) => {
    const sess = saved();
    if (!sess) { location.hash = '#/oa'; return; }
    let st;
    try { st = await P.api('/oa/attempt/state', { body: { token: sess.token } }); }
    catch (e) { save(null); app.innerHTML = '<div class="card">This session is no longer valid. <a href="#/oa">Back to assessments</a></div>'; return; }
    if (st.status === 'done') { save(null); location.hash = '#/oa/review/' + encodeURIComponent(st.token); return; }
    document.body.classList.add('oa-run');
    let timer = null;
    P.cleanup = () => { document.body.classList.remove('oa-run'); clearInterval(timer); };

    function show(st) {
      clearInterval(timer);
      const pr = st.problem; const total = st.seconds;
      let deadline = performance.now() + st.remaining * 1000, busy = false, sent = false, choice = null;
      const last = st.index === st.n - 1;
      const dots = Array.from({ length: st.n }, (_, i) => '<i class="' + (i < st.index ? 'd' : i === st.index ? 'c' : '') + '"></i>').join('');
      app.innerHTML = '<div class="oa-wrap"><div class="oa-top"><div class="oa-prog">Problem ' + pr.number + ' of ' + st.n + '</div><div class="oa-dots" aria-hidden="true">' + dots + '</div><div class="oa-timer" id="oat" role="timer"></div></div>' +
        '<div class="oa-bar"><i id="oab"></i></div><div class="card oa-card"><div class="stmt" id="oas"></div><div id="oaa"></div>' +
        '<div id="oae" class="fb bad" hidden></div><div class="oa-act"><button class="btn primary" id="oasub">' + (last ? 'Submit and finish' : 'Submit and continue') + '</button><button class="btn ghost" id="oaskip">Skip</button><span class="grow"></span><button class="btn ghost" id="oaleave" title="End the test; unanswered problems count as blank">End test</button></div>' +
        '<div class="oa-foot">No hints. You will see right and wrong at the end.</div></div></div>';
      P.setMd($('#oas'), pr.statement);
      const box = $('#oaa');
      if (pr.answer.type === 'choice') {
        box.innerHTML = '<div class="choices" style="margin-top:14px">' + pr.answer.choices.map((c, i) => '<button class="choice" data-i="' + i + '"><b>' + 'ABCDEFGH'[i] + '.</b><span>' + P.md(c, true) + '</span></button>').join('') + '</div>';
        P.typeset(box);
        $$('.choice', box).forEach((b) => b.onclick = () => { choice = +b.dataset.i; $$('.choice', box).forEach((x) => x.classList.toggle('sel', x === b)); });
      } else {
        box.innerHTML = '<div class="answer"><input type="text" id="oai" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Your answer" inputmode="' + (pr.answer.type === 'text' ? 'text' : 'decimal') + '" aria-label="Your answer"></div>' + ((pr.format_hint || pr.answer.format_hint) ? '<div class="fmt-hint">' + esc(pr.format_hint || pr.answer.format_hint) + '</div>' : '');
        $('#oai').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(false); });
        setTimeout(() => $('#oai') && $('#oai').focus(), 30);
      }
      const value = () => (pr.answer.type === 'choice' ? (choice === null ? '' : String(choice)) : ($('#oai') ? $('#oai').value.trim() : ''));
      async function submit(skip, auto) {
        if (busy) return;
        if (!skip && !auto && value() === '') { const er = $('#oae'); er.textContent = pr.answer.type === 'choice' ? 'Pick a choice, or press Skip.' : 'Type an answer, or press Skip.'; er.hidden = false; return; }
        busy = true; sent = true;
        $('#oasub').disabled = true; $('#oaskip').disabled = true; $('#oae').hidden = true;
        try {
          const r = await P.api('/oa/attempt/answer', { body: { token: sess.token, index: st.index, answer: skip ? '' : value() } });
          if (r.status === 'done') { save(null); P.cleanup && P.cleanup(); P.cleanup = null; location.hash = '#/oa/review/' + encodeURIComponent(r.token); return; }
          st = r; show(r);
        } catch (e) { busy = false; $('#oasub').disabled = false; $('#oaskip').disabled = false; const er = $('#oae'); er.textContent = e.message; er.hidden = false; }
      }
      $('#oaleave').onclick = async () => {
        if (busy) return;
        if (!confirm('End this assessment now? Problems you have answered are scored, the rest count as unanswered, and you cannot resume it.')) return;
        busy = true; sent = true; $('#oaleave').disabled = true; $('#oasub').disabled = true; $('#oaskip').disabled = true;
        try {
          const r = await P.api('/oa/attempt/abandon', { body: { token: sess.token } });
          save(null); P.cleanup && P.cleanup(); P.cleanup = null; location.hash = '#/oa/review/' + encodeURIComponent(r.token || sess.token);
        } catch (e) { busy = false; sent = false; $('#oaleave').disabled = false; $('#oasub').disabled = false; $('#oaskip').disabled = false; const er = $('#oae'); er.textContent = e.message; er.hidden = false; }
      };
      $('#oasub').onclick = () => submit(false);
      $('#oaskip').onclick = () => submit(true);
      const tick = () => {
        const rem = (deadline - performance.now()) / 1000;
        $('#oat').textContent = mmss(Math.ceil(rem));
        $('#oat').classList.toggle('low', rem <= 10); $('#oab').classList.toggle('low', rem <= 10);
        $('#oab').style.width = Math.max(0, Math.min(100, 100 * rem / total)) + '%';
        if (rem <= 0 && !sent) submit(false, true);
      };
      tick(); timer = setInterval(() => { if (!document.body.contains($('#oat'))) { clearInterval(timer); return; } tick(); }, 200);
    }
    show(st);
  });

  // ---------------------------------------------------------------- result + review
  P.route('/oa/review/:ref', async (app, a) => {
    let d;
    try { d = await P.api('/oa/attempt/review', { body: { token: a.ref } }); }
    catch (e) {
      const sess = saved();
      if (e.status === 403 && sess) { location.hash = '#/oa/run'; return; }
      app.innerHTML = '<p><a href="#/oa">← Assessments</a></p><div class="card">' + esc(e.message) + '</div>'; return;
    }
    const r = d.result;
    const pctl = r.percentile == null ? 'First taker' : 'Better than ' + r.percentile + '%';
    app.innerHTML = '<p><a href="#/oa">← Assessments</a></p><h1>Results</h1><div class="card oa-sum"><div class="oa-grade">' + esc(r.grade) + '</div><div><div class="oa-score">' + r.score + '<span> / 100</span></div>' +
      '<div class="muted">' + (d.name ? esc(d.name) + ' · ' : '') + 'Code ' + esc(d.code) + (r.is_retake ? ' · retake' : '') + '</div></div>' +
      '<div class="oa-stats"><div><b>' + r.correct + ' / ' + r.n + '</b><span>Correct</span></div><div><b>' + mmss(r.time_used) + '</b><span>Time used of ' + mmss(r.time_total) + '</span></div>' +
      '<div><b>' + pctl + '</b><span>' + (r.others ? 'of ' + r.others + ' other taker' + (r.others === 1 ? '' : 's') : 'on this code') + '</span></div>' +
      '<div><b>' + (r.rank ? '#' + r.rank : 'Not ranked') + '</b><span>' + (r.on_board ? 'Leaderboard' : 'Log in to be ranked') + '</span></div></div>' +
      '<div class="row" style="width:100%"><a class="btn primary" href="#/oa/c/' + esc(d.code) + '">Leaderboard and retake</a><button class="btn" id="o-sh">Share code</button><a class="btn ghost" href="#/oa">New assessment</a></div>' +
      (r.on_board ? '' : '<p class="oa-note" style="width:100%;margin:0">Guests can take any assessment, but only logged-in users appear on leaderboards.</p>') + '</div>' +
      '<h2 style="margin-top:26px">Review</h2><div id="rv"></div>';
    $('#o-sh').onclick = () => copy(link(d.code), 'Link copied');
    if (r.score >= 90) P.confetti(r.score >= 97 ? 1.6 : 1);
    d.problems.forEach((p) => {
      const stLabel = p.ok ? 'Correct' : p.status === 'timeout' ? 'Timed out' : p.status === 'skipped' ? 'Skipped' : p.status === 'abandoned' ? 'Left unanswered' : 'Incorrect';
      const origin = p.origin === 'practice' ? '<span class="chip">From the practice bank</span>' : '<span class="chip">New to you</span>';
      const lnk = p.practice_id ? ' <a class="small" href="#/q/' + encodeURIComponent(p.practice_id) + '">' + (p.variant ? 'Practice the original' : 'Open in practice') + '</a>' + (p.solved_in_practice ? ' <span class="chip">solved in practice</span>' : '') : '';
      const el = h('<div class="card oa-rv"><div class="hd"><b>Problem ' + p.number + '</b><span class="pill ' + (p.ok ? 'ok' : 'no') + '">' + stLabel + '</span>' + P.diffChip(p.difficulty) + origin + lnk + '<span class="muted small" style="margin-left:auto">' + mmss(p.used) + ' used</span></div>' +
        '<div class="stmt st"></div><dl class="ans"><dt>Your answer</dt><dd class="ya"></dd><dt>Correct answer</dt><dd class="ca"></dd></dl><details ' + (p.ok ? '' : 'open') + '><summary>Solution</summary><div class="stmt ex"></div></details></div>');
      P.setMd($('.st', el), p.statement);
      if (p.your_answer) P.setMd($('.ya', el), p.your_answer, true); else $('.ya', el).innerHTML = '<span class="muted">No answer</span>';
      P.setMd($('.ca', el), p.correct_answer, true);
      P.setMd($('.ex', el), p.explanation);
      $('#rv').appendChild(el);
    });
  });

  // ---------------------------------------------------------------- tab highlight and account card
  const baseSetTab = P.setTab;
  P.setTab = function (path) {
    baseSetTab(path);
    if (path.split('/')[1] === 'oa') P.$$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === 'oa'));
  };

  P.hooks = P.hooks || {};
  P.hooks.account = function (app, s) {
    const o = s && s.oa; const anchor = $('#rn');
    if (!anchor) return;
    const rows = o && o.recent.length ? '<table class="lb oa-lb" style="margin-top:10px"><thead><tr><th>Code</th><th>Score</th><th>Date</th><th></th></tr></thead><tbody>' +
      o.recent.map((x) => '<tr><td><a href="#/oa/c/' + esc(x.code) + '">' + esc(x.code) + '</a>' + (x.is_retake ? ' <span class="chip">retake</span>' : '') + '</td><td class="sc">' + x.score + ' · ' + esc(x.grade) + '</td><td class="rt">' + P.fmtDate(x.finished) + '</td><td><a href="#/oa/review/' + esc(x.id) + '">Review</a></td></tr>').join('') + '</tbody></table>' : '<p class="muted">No assessments yet. <a href="#/oa">Try one</a>.</p>';
    const card = h('<div class="card" style="margin-top:14px"><h3>Assessments</h3><div class="muted small">' + (o ? o.taken + ' taken · best ' + o.best + ' · average ' + o.avg : '') + ' (not part of the overall score)</div>' + rows + '</div>');
    anchor.closest('.row').before(card);
  };
})();
