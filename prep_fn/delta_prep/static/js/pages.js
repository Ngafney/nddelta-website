/* Delta Prep: games hub, opportunities, resources, leaderboard, account. */
(function () {
  const P = window.PrepApp;
  const { $, $$, esc, h } = P;

  // ---------------------------------------------------------------- games hub
  P.route('/games', async (app) => {
    app.innerHTML = '<h1>Mental Math &amp; Games</h1><p class="muted">Speed, estimation and market making. Market making means quoting a buy price (bid) and a sell price (ask) and trading against others.</p>' +
      '<div class="grid hub">' +
      card('/prep/zetamac', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/></svg>', 'Arithmetic Game', 'The classic 120-second speed drill. Your best score is ranked.', true) +
      card('/prep/zetamac?mode=audio', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg>', 'Audio Arithmetic', 'Hear each problem, then type or say the answer.', true) +
      card('#/games/fermi', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>', 'Fermi Market Making', 'Break a real Fermi question into steps (gas stations in the US, piano tuners in Chicago), then quote a market against a bot that knows a sourced reference figure.') +
      card('#/games/cards', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="6.5" width="10" height="14" rx="2" transform="rotate(-9 8.5 13.5)"/><rect x="10.5" y="3.5" width="10" height="14" rx="2" transform="rotate(8 15.5 10.5)"/></svg>', 'Card Market Making', 'Trade the sum of the cards. Flash mode is a speed drill (buy, sell or pass against a quoted market), Table mode is a full round against bots.') +
      '</div>';
    function card(href, icon, title, text, ext) {
      return '<a class="card gcard" href="' + href + '"><div class="ico">' + icon + '</div><h3 style="margin:0">' + title + '</h3><div class="muted">' + text + '</div></a>';
    }
  });
  P.route('/games/:name', async (app, a) => {
    const g = P.games[a.name];
    if (!g) { app.innerHTML = '<div class="card">That game is not available yet. <a href="#/games">Back</a></div>'; return; }
    app.innerHTML = '<p><a href="#/games">← Games</a></p><h1>' + esc(g.title) + '</h1>';
    const box = h('<div></div>'); app.appendChild(box);
    P.cleanup = g.unmount ? () => g.unmount() : null;
    g.mount(box, { P, api: P.api, md: P.md, confetti: P.confetti, beep: P.beep, toast: P.toast });
  });

  // ---------------------------------------------------------------- opportunities
  const STATUS_ORDER = { 'Open': 0, 'Not open yet': 1, 'Check site': 2, 'Could not verify': 3, 'Closed': 4 };
  const badgeCls = (s) => ({ 'Open': 'open', 'Not open yet': 'soon', 'Closed': 'closed' }[s] || 'unk');
  const pickMark = (r) => (r.featured ? ' <span class="top-pick" title="' + esc(r.pick_note || 'Delta officer pick') + '">Top pick</span>' + (r.pick_note ? '<div class="pick-note small">' + esc(r.pick_note) + '</div>' : '') : '');
  function detailsOf(r) {
    const g = r._guide, parts = [];
    if (r.notes) parts.push(esc(r.notes));
    if (g) {
      if (g.eligibility) parts.push('<b>Eligibility:</b> ' + esc(g.eligibility));
      if (g.window && g.window !== r.deadline) parts.push('<b>Window:</b> ' + esc(g.window));
      if (g.note && g.note !== r.notes) parts.push(esc(g.note));
    }
    return parts.join('<br>');
  }
  function parseDeadline(s) { const m = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/.exec(s || ''); return m ? new Date(m[1] + ' ' + m[2] + ' ' + m[3]).getTime() : null; }

  // The table now lives on Careers > Timeline (careers.js calls P.renderOpportunities); the old route redirects there.
  P.route('/opportunities', (app) => { location.replace('#/careers/timeline'); });
  P.renderOpportunities = async function (app, embed) {
    const data = await P.cached('/programs'); const res = await P.cached('/resources');
    const rows = data.rows.map((r, i) => Object.assign({ _i: i, _dl: parseDeadline(r.deadline) }, r));
    const state = { q: '', year: '', status: 'Open', type: '', sort: 'status', dir: 1 };
    const years = ['Freshman', 'Sophomore', 'Both']; const statuses = ['Open', 'Not open yet', 'Check site', 'Could not verify', 'Closed'];
    const fk = (n) => (/citadel/i.test(n) ? 'Citadel and Citadel Securities' : n);
    const firms = [...new Set(rows.map((r) => fk(r.firm)))].sort();
    const jobs = (res.groups.find((g) => g.name === 'Programs and job boards') || { items: [] }).items;
    app.innerHTML = (embed ? '' : '<h1>Opportunities</h1><p class="muted">Programs for first- and second-years. Check dates on each firm\'s page.</p>') +
      '<div class="grid g3" style="margin-bottom:16px">' + jobs.map((j) => '<a class="card res" href="' + esc(j.url) + '" target="_blank" rel="noopener"><b>' + esc(j.title) + ' ↗</b><div class="muted small">' + esc(j.blurb) + '</div></a>').join('') + '</div>' +
      '<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Freshman &amp; sophomore programs <span class="muted small" id="pcount"></span></h2><span class="muted small">Updated ' + esc(data.updated || '') + '</span></div>' +
      '<div class="tools" style="margin-top:12px"><input type="search" id="pq" placeholder="Search firm, program, notes">' +
      '<select id="py"><option value="">Any class year</option>' + years.map((y) => '<option>' + y + '</option>').join('') + '</select>' +
      '<select id="pf"><option value="">Any firm</option>' + firms.map((f) => '<option>' + esc(f) + '</option>').join('') + '</select></div>' +
      '<div class="row" id="pst" style="margin-bottom:10px"></div><div id="ptab"></div></div>' +
      '<p class="muted small">' + esc(data.note || '') + '</p>';
    $('#pst').innerHTML = '<span class="chip btnlike" data-s="">All statuses</span>' + statuses.map((s) => '<span class="chip btnlike" data-s="' + s + '">' + s + '</span>').join('');
    const draw = () => {
      const q = state.q.toLowerCase();
      let list = rows.filter((r) => (!q || (r.firm + ' ' + r.program + ' ' + r.type + ' ' + r.notes).toLowerCase().includes(q)) && (!state.year || r.year === state.year || (state.year !== 'Both' && r.year === 'Both')) &&
        (!state.status || r.status === state.status) && (!state.firm || fk(r.firm) === state.firm));
      const key = { firm: (r) => r.firm.toLowerCase(), program: (r) => r.program.toLowerCase(), year: (r) => r.year, status: (r) => STATUS_ORDER[r.status] ?? 9, deadline: (r) => (r._dl == null ? 9e15 : r._dl) }[state.sort];
      list.sort((a, b) => { const x = key(a), y = key(b); return (!!b.featured - !!a.featured) || (x < y ? -1 : x > y ? 1 : (a._dl || 9e15) - (b._dl || 9e15) || a._i - b._i) * state.dir; }); // officers' picks stay first
      $('#pcount').textContent = '(' + list.length + ')';
      $$('#pst .chip').forEach((c) => c.classList.toggle('on', c.dataset.s === state.status));
      const th = (k, label) => '<th data-k="' + k + '">' + label + (state.sort === k ? (state.dir > 0 ? ' ▲' : ' ▼') : '') + '</th>';
      if (!list.length) { $('#ptab').innerHTML = '<p class="muted">Nothing matches. Try All statuses.</p>'; return; }
      $('#ptab').innerHTML = '<table class="ptable"><thead><tr>' + th('firm', 'Firm') + th('program', 'Program') + th('year', 'Class year') + th('status', 'Status') + th('deadline', 'Deadline') + '<th>Apply</th></tr></thead><tbody>' +
        list.map((r) => '<tr' + (r.featured ? ' class="pick"' : '') + '><td class="firm">' + esc(r.firm) + '</td><td>' + esc(r.program) + pickMark(r) + '<div class="muted small">' + esc(r.type) + '</div>' + (detailsOf(r) ? '<details><summary class="small muted" style="cursor:pointer">Details</summary><div class="notes">' + detailsOf(r) + '</div></details>' : '') + '</td>' +
          '<td>' + esc(r.year) + '</td><td><span class="badge ' + badgeCls(r.status) + '">' + esc(r.status) + '</span></td><td>' + esc(r.deadline) + '</td><td>' + (r.link ? '<a class="btn" href="' + esc(r.link) + '" target="_blank" rel="noopener">Apply ↗</a>' : '') + '</td></tr>').join('') + '</tbody></table>' +
        '<div class="pcards">' + list.map((r) => '<div class="card' + (r.featured ? ' pick' : '') + '"><div class="row"><span class="firm">' + esc(r.firm) + '</span><span class="badge ' + badgeCls(r.status) + ' right">' + esc(r.status) + '</span></div><div>' + esc(r.program) + pickMark(r) + '</div><div class="muted small">' + esc(r.type) + ' · ' + esc(r.year) + ' · ' + esc(r.deadline) + '</div>' +
          (detailsOf(r) ? '<details><summary class="small muted">Details</summary><div class="notes">' + detailsOf(r) + '</div></details>' : '') + (r.link ? '<p><a class="btn" href="' + esc(r.link) + '" target="_blank" rel="noopener">Apply ↗</a></p>' : '') + '</div>').join('') + '</div>';
      $$('#ptab th[data-k]').forEach((t) => t.onclick = () => { if (state.sort === t.dataset.k) state.dir *= -1; else { state.sort = t.dataset.k; state.dir = 1; } draw(); });
    };
    $('#pq').oninput = (e) => { state.q = e.target.value; draw(); };
    $('#py').onchange = (e) => { state.year = e.target.value; draw(); };
    $('#pf').onchange = (e) => { state.firm = e.target.value; draw(); };
    $('#pst').onclick = (e) => { const c = e.target.closest('.chip'); if (c) { state.status = c.dataset.s; draw(); } };
    draw();
  };

  // ---------------------------------------------------------------- resources
  P.route('/resources', async (app) => {
    const res = await P.cached('/resources');
    app.innerHTML = '<h1>' + esc(res.title) + '</h1><p class="muted">' + 'More places to practice, grouped by use.' + '</p>' +
      res.groups.map((g) => '<h3 style="margin-top:22px">' + esc(g.name) + '</h3><div class="grid g2">' + g.items.map((i) => '<a class="card res" href="' + esc(i.url) + '" target="_blank" rel="noopener"><b>' + esc(i.title) + ' ↗</b><div class="muted">' + esc(i.blurb) + '</div></a>').join('') + '</div>').join('');
  });

  // ---------------------------------------------------------------- leaderboard
  const BOARDS = [['overall', 'Overall'], ['solved', 'Problems solved'], ['difficulty', 'Difficulty points'], ['zetamac', 'Arithmetic (120 s)'], ['audio', 'Audio arithmetic']];
  const UNITS = { overall: 'pts', solved: 'solved', difficulty: 'diff pts', zetamac: 'correct', audio: 'correct' };
  P.route('/leaderboard/:board', async (app, a) => {
    if (!BOARDS.some(([k]) => k === a.board)) { location.replace('#/leaderboard/overall'); return; }
    let d;
    try { d = await P.api('/leaderboard/' + encodeURIComponent(a.board)); }
    catch (e) { app.innerHTML = '<h1>Leaderboard</h1><div class="card"><b>Could not load this board.</b><p class="muted">' + esc(e.message) + '</p><a class="btn primary" href="#/leaderboard/overall">Overall board</a></div>'; return; }
    const medal = (r) => (r <= 3 ? '<span class="medal m' + r + '">' + r + '</span>' : r);
    app.innerHTML = '<h1>' + esc(d.title || 'Leaderboard') + '</h1><div class="sub wrapit">' + BOARDS.map(([k, l]) => '<a href="#/leaderboard/' + k + '" class="' + (k === a.board ? 'on' : '') + '">' + l + '</a>').join('') + '</div>' +
      '<div class="lbgrid"><div class="card">' +
      (d.rows.length ? '<table class="lb"><thead><tr><th>#</th><th>Name</th><th style="text-align:right">' + UNITS[a.board] + '</th></tr></thead><tbody>' +
        d.rows.map((r) => '<tr class="' + (r.me ? 'me' : '') + '"><td class="rk">' + medal(r.rank) + '</td><td>' + esc(r.name) + (r.me ? ' (you)' : '') + '</td><td class="sc">' + r.score + '</td></tr>').join('') + '</tbody></table>' : '<div style="text-align:center;padding:34px 10px"><h3 style="margin-bottom:6px">Be first.</h3><p class="muted" style="margin:0 0 16px">' + esc(d.empty || 'No scores yet.') + '</p><a class="btn primary" href="' + (a.board === 'zetamac' ? '/prep/zetamac' : a.board === 'audio' ? '/prep/zetamac?mode=audio' : '#/questions') + '">' + (d.kind === 'game' ? 'Play now' : 'Start solving') + '</a></div>') +
      (d.me && d.me.rank > 100 ? '<p class="muted">Your rank: #' + d.me.rank + ' (' + d.me.score + ')</p>' : '') + '</div>' +
      '<details class="card" style="padding:16px 20px"><summary style="cursor:pointer;font-weight:600">How scoring works</summary><ul class="small muted" style="padding-left:18px;margin:10px 0 0">' +
      '<li><b>Problems solved:</b> one per problem you solve (follow-ups count). Problems you reveal the solution for after trying may still count here.</li><li><b>Difficulty points:</b> the problem\'s 1-10 difficulty, added up.</li>' +
      '<li><b>Overall:</b> 10 × difficulty per problem, minus 20% / 35% for 1 / 2 hints and 10% per wrong try (never below half), plus <b>2 points per correct answer</b> in your best 120-second arithmetic game and in your best audio game.</li>' +
      '<li><b>Arithmetic:</b> best score with the default settings (120 s, all four operations).</li></ul></details></div>';
  });

  // ---------------------------------------------------------------- account
  P.route('/account', async (app) => {
    if (!P.me) { app.innerHTML = '<div class="card" style="max-width:420px"><h2>Your progress</h2><p class="muted">Log in to see it here.</p><button class="btn primary" id="lg">Log in / Sign up</button></div>'; $('#lg').onclick = () => P.authModal('login'); return; }
    await P.refreshMe(); const s = P.stats; const z = await P.api('/zeta/mine');
    const ql = (await P.cached('/questions')).questions, sset = new Set(s.solved_ids || []);
    const tot = { Easy: 0, Medium: 0, Hard: 0 }, by = { Easy: 0, Medium: 0, Hard: 0 };
    ql.forEach((x) => { tot[x.tier]++; if (sset.has(x.id)) by[x.tier]++; });
    const bar = (k) => '<div class="stat"><span>' + k + '</span><span>' + by[k] + ' / ' + tot[k] + '</span></div><div class="bar ' + k.toLowerCase() + '"><i style="width:' + (tot[k] ? Math.max(by[k] ? 3 : 0, Math.round(100 * by[k] / tot[k])) : 0) + '%"></i></div>';
    const topics = Object.entries(s.by_topic).sort((a, b) => b[1] - a[1]);
    app.innerHTML = '<h1>' + esc(P.me.name) + '</h1><p class="muted">' + esc(P.me.email) + '</p><div class="grid g3">' +
      '<div class="card"><div class="muted small">Problems solved</div><div class="kpi">' + s.solved + '</div></div>' +
      '<div class="card"><div class="muted small">Difficulty points</div><div class="kpi">' + s.difficulty_points + '</div></div>' +
      '<div class="card"><div class="muted small">Overall score</div><div class="kpi">' + s.overall + '</div></div></div>' +
      '<p class="muted small" style="margin:8px 0 0">' + (s.counts ? 'Of ' + s.counts.listed + ' listed problems you have solved ' + (s.solved_listed != null ? s.solved_listed : '?') + '. ' : '') + 'Problems solved counts follow-ups too, the bars below count main problems only. Overall score weights harder problems more, minus hint and wrong-try penalties, plus arithmetic-game bonuses (see How scoring works on the Leaderboard).</p>' +
      '<div class="grid g2" style="margin-top:14px"><div class="card"><h3>By difficulty</h3>' + bar('Easy') + bar('Medium') + bar('Hard') + '</div>' +
      '<div class="card"><h3>By topic</h3>' + (topics.length ? topics.slice(0, 6).map(([t, n]) => '<div class="stat"><span>' + esc(t) + '</span><span>' + n + '</span></div>').join('') : '<p class="muted small" style="margin:6px 0 0">Solve a problem and your topics show up here.</p>') + '</div></div>' +
      '<div class="card" style="margin-top:14px"><h3>Arithmetic game over time</h3><div class="muted small">Best: ' + z.best.visual + ' (visual) · ' + z.best.audio + ' (audio)</div><div id="zchart"></div></div>' +
      '<div class="row" style="margin-top:18px;gap:18px"><a href="#" class="small muted" id="rn">Change display name</a><a href="#" class="small muted" id="lo">Log out</a></div>';
    if (P.hooks && P.hooks.account) P.hooks.account(app, s);
    $('#rn').onclick = (ev) => { ev.preventDefault();
      const m = P.modal('<h3>Display name</h3><form id="rnf"><input type="text" name="n" maxlength="24" value="' + esc(P.me.name) + '" style="width:100%" required><div class="row" style="margin-top:12px"><button class="btn primary">Save</button></div></form>');
      $('#rnf', m).onsubmit = async (e) => { e.preventDefault(); try { await P.api('/auth/rename', { body: { name: new FormData(e.target).get('n') } }); P.closeModal(); await P.refreshMe(); P.route(); } catch (ex) { P.toast(ex.message); } };
    };
    $('#lo').onclick = async (ev) => { ev.preventDefault(); await P.api('/auth/logout', { body: {} }); P.me = null; P.stats = null; await P.refreshMe(); location.hash = '#/questions'; };
    const runs = z.runs.filter((r) => r.is_default).slice().reverse();
    if (runs.length > 1) {
      const W = 640, H = 160, max = Math.max(...runs.map((r) => r.score), 10);
      const pts = runs.map((r, i) => [20 + (W - 40) * i / (runs.length - 1), H - 20 - (H - 40) * r.score / max, r]);
      $('#zchart').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;max-width:700px"><polyline fill="none" stroke="var(--gold)" stroke-width="3" points="' + pts.map((p) => p[0] + ',' + p[1]).join(' ') + '"/>' +
        pts.map((p) => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="' + (p[2].mode === 'audio' ? 'var(--link)' : 'var(--gold)') + '"><title>' + p[2].score + ' (' + p[2].mode + ', ' + P.fmtDate(p[2].created) + ')</title></circle>').join('') + '</svg><div class="muted small">Gold = visual, blue = audio</div>';
    } else $('#zchart').innerHTML = '<p class="muted">Play a couple of 120-second games to see your curve.</p>';
  });
})();
