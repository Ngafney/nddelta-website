/* Delta Prep: questions list, best-of list, learn mode, question page. */
(function () {
  const P = window.PrepApp;
  const { $, $$, esc, h } = P;

  const VIEWS = [
    ['learn', 'Learn'], ['bestof', 'Best of'], ['core', 'Core problems'], ['options', 'Options & Market Making'], ['brain', 'Brain Teasers'],
  ];
  async function hasBest() { try { const b = await P.cached('/bestof'); return b.groups.some((g) => g.items.length); } catch (e) { return false; } }
  function subnav(active, best) {
    return '<div class="sub">' + VIEWS.filter(([k]) => k !== 'bestof' || best !== false).map(([k, label]) => '<a href="#/' + (k === 'learn' || k === 'bestof' ? k : 'questions?view=' + k) + '" class="' + (k === active ? 'on' : '') + '">' + label + '</a>').join('') + '</div>';
  }

  function topicGroup(name, done, total, body, open) {
    const pct = total ? Math.round(100 * done / total) : 0;
    return '<details class="topic" data-t="' + esc(name) + '"' + (open ? ' open' : '') + '><summary aria-expanded="' + (open ? 'true' : 'false') + '"><span class="tn">' + esc(name) + '</span>' +
      '<span class="tbar" aria-hidden="true"><i style="width:' + pct + '%"></i></span><span class="cnt">' + done + ' / ' + total + ' solved</span></summary><div class="tbody">' + body + '</div></details>';
  }
  function wireGroups(root, openSet) {
    $$('details.topic', root).forEach((d) => d.addEventListener('toggle', () => {
      const sm = d.querySelector('summary'); if (sm) sm.setAttribute('aria-expanded', d.open ? 'true' : 'false');
      if (openSet) { if (d.open) openSet.add(d.dataset.t); else openSet.delete(d.dataset.t); }
    }));
  }

  function solvedSet() { return new Set(P.me && P.stats ? P.stats.solved_ids : P.localSolved()); }

  function progressCards(all) {
    if (!P.me) {
      return '<div class="hero"><div class="card"><h3>Practice. Struggle a little. Then it clicks.</h3><p class="muted" style="margin:0">Hints and full explanations. Sign up to save progress.</p><div class="row"><a class="btn primary" href="#/learn">Start with Learn mode</a>' +
        '<button class="btn" id="hero-su">Create account</button></div></div></div>';
    }
    const solved = solvedSet(); const tot = { Easy: 0, Medium: 0, Hard: 0 }; const by = { Easy: 0, Medium: 0, Hard: 0 };
    all.forEach((x) => { tot[x.tier]++; if (solved.has(x.id)) by[x.tier]++; });
    const n = by.Easy + by.Medium + by.Hard;
    const bar = (k) => '<div><div class="stat"><span>' + k + '</span><span>' + by[k] + ' / ' + tot[k] + '</span></div><div class="bar ' + k.toLowerCase() + '"><i style="width:' + (tot[k] ? Math.max(by[k] ? 3 : 0, Math.round(100 * by[k] / tot[k])) : 0) + '%"></i></div></div>';
    return '<div class="hero"><div class="card lite"><div class="row" style="justify-content:space-between;margin:0"><b>' + esc(P.me.name) + '</b><span class="muted small">' + n + ' of ' + all.length + ' solved</span></div>' +
      '<div class="tiers">' + bar('Easy') + bar('Medium') + bar('Hard') + '</div></div></div>';
  }

  // ---------------------------------------------------------------- list
  P.route('/questions', async (app, _a, params) => {
    const view = params.view || 'core';
    const data = await P.api('/questions');
    const solved = solvedSet();
    let items = data.questions;
    if (view === 'core') items = items.filter((q) => q.section === 'core' && q.topic !== 'Options & Market Making');
    else if (view === 'options') items = items.filter((q) => q.topic === 'Options & Market Making');
    else if (view === 'brain') items = items.filter((q) => q.section === 'brainteaser');
    const best = await hasBest();
    app.innerHTML = '<h1>Questions</h1>' + subnav(view, best) + progressCards(items) +
      '<p class="muted small sub-note" style="margin:-8px 0 12px">' + (data.counts ? data.counts.listed + ' problems are listed here; ' + data.counts.followups + ' follow-ups unlock as you solve them. ' : '') + '▲ is the upvote count from the source site. <b>+1</b>, <b>+2</b> mean that many harder follow-up questions unlock after you solve a problem.</p><div class="tools"><input type="search" id="qs" placeholder="Search ' + items.length + ' problems" value="' + esc(params.q || '') + '" aria-label="Search problems">' +
      '<select id="tier"><option value="">Any difficulty</option><option>Easy</option><option>Medium</option><option>Hard</option></select>' +
      '<select id="status"><option value="">Any status</option><option value="todo">Not solved</option><option value="done">Solved</option></select>' +
      '<select id="sort"><option value="topic">Group by topic</option><option value="up">Most upvoted</option><option value="easy">Easiest first</option><option value="hard">Hardest first</option></select></div>' +
      (view === 'options' ? '<div id="primer" class="card" style="margin-bottom:14px"></div>' : '') +
      '<div id="qlist"></div>';
    const su = $('#hero-su'); if (su) su.onclick = () => P.authModal('signup');
    if (view === 'options') {
      const pr = await P.cached('/primer');
      const box = $('#primer');
      box.innerHTML = '<details><summary style="cursor:pointer;font-weight:700">Options and market making in plain English</summary><div class="stmt" id="pm" style="margin-top:10px"></div></details>';
      P.setMd($('#pm'), pr.primer);
    }
    const openSet = new Set();
    const draw = () => {
      const q = $('#qs').value.trim().toLowerCase(); const tier = $('#tier').value; const st = $('#status').value; const sort = $('#sort').value;
      const filtering = !!(q || tier || st);
      let rows = items.filter((x) => (!q || (x.title + ' ' + x.topic + ' ' + (x.tags || []).join(' ')).toLowerCase().includes(q)) && (!tier || x.tier === tier) &&
        (!st || (st === 'done') === solved.has(x.id)));
      const CHK = '<span class="sdone" title="Solved"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.4 5 8.9 9.5 3.6"/></svg></span>';
      const rowHtml = (x) => '<tr class="' + (solved.has(x.id) ? 'done' : '') + '"><td class="st">' + (solved.has(x.id) ? CHK : (x.status === 'revealed' ? '<span class="rvl" title="You viewed the solution (no points)"></span>' : x.status === 'tried' ? '<span class="try" title="Attempted">•</span>' : '')) + '</td>' +
        '<td class="ti"><a href="#/q/' + encodeURIComponent(x.id) + '">' + esc(x.title) + '</a></td>' +
        '<td class="df">' + P.diffChip(x.difficulty) + '</td><td class="up">' + (x.upvotes ? '<span title="Upvotes on the source site">▲ ' + x.upvotes + '</span>' : '') + '</td><td class="fu">' + (x.followups.length ? '<span title="' + x.followups.length + ' harder follow-up question' + (x.followups.length > 1 ? 's' : '') + ' unlock after you solve this one">+' + x.followups.length + '</span>' : '') + '</td></tr>';
      const list = $('#qlist');
      if (!rows.length) { list.innerHTML = '<div class="card muted">No problems match.</div>'; return; }
      if (sort === 'topic') {
        const groups = {}; rows.forEach((x) => { (groups[x.topic] = groups[x.topic] || []).push(x); });
        const order = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
        list.innerHTML = order.map((tp) => {
          const g = groups[tp].sort((a, b) => a.difficulty - b.difficulty || b.upvotes - a.upvotes);
          const done = g.filter((x) => solved.has(x.id)).length;
          return topicGroup(tp, done, g.length, '<table class="qtable">' + g.map(rowHtml).join('') + '</table>', filtering || openSet.has(tp));
        }).join('');
        wireGroups(list, openSet);
      } else {
        rows.sort(sort === 'up' ? (a, b) => b.upvotes - a.upvotes : sort === 'easy' ? (a, b) => a.difficulty - b.difficulty : (a, b) => b.difficulty - a.difficulty);
        list.innerHTML = '<table class="qtable" style="border-top:1px solid var(--line);border-radius:12px">' + rows.map(rowHtml).join('') + '</table>';
      }
    };
    ['qs', 'tier', 'status', 'sort'].forEach((id) => { $('#' + id).oninput = draw; $('#' + id).onchange = draw; });
    draw();
  });

  // ---------------------------------------------------------------- best of
  P.route('/bestof', async (app) => {
    const data = await P.api('/bestof'); const solved = solvedSet();
    const all = data.groups.flatMap((g) => g.items); const done = all.filter((x) => solved.has(x.id)).length;
    app.innerHTML = '<h1>Best of' + (all.length ? ' ' + all.length : '') + '</h1>' + subnav('bestof', all.length > 0) +
      '<div class="card" style="margin-bottom:14px"><p style="margin-top:0" class="muted">' + esc(data.blurb || 'A short, curated path through the problem types that come up most.') +
      '</p><div class="stat"><span>Progress</span><span>' + done + ' / ' + all.length + '</span></div><div class="bar"><i style="width:' + (all.length ? Math.round(100 * done / all.length) : 0) + '%"></i></div></div>' +
      (all.length ? '' : '<div class="card muted">Nothing here yet.</div>');
    let n = 0;
    data.groups.forEach((g) => {
      const gd = g.items.filter((x) => solved.has(x.id)).length;
      const box = h(topicGroup(g.topic, gd, g.items.length, '<table class="qtable">' +
        g.items.map((x) => { n++; return '<tr class="' + (solved.has(x.id) ? 'done' : '') + '"><td class="st">' + (solved.has(x.id) ? '<span class="sdone" title="Solved"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.4 5 8.9 9.5 3.6"/></svg></span>' : '<span class="muted small">' + n + '</span>') + '</td><td class="ti"><a href="#/q/' + encodeURIComponent(x.id) + '">' + esc(x.title) + '</a></td><td class="df">' + P.diffChip(x.difficulty) + '</td><td class="up">' + (x.upvotes ? '▲ ' + x.upvotes : '') + '</td></tr>'; }).join('') + '</table>', false));
      app.appendChild(box); wireGroups(box);
    });
  });

  // ---------------------------------------------------------------- learn mode
  P.route('/learn', async (app) => {
    const { lessons } = await P.api('/lessons'); const solved = solvedSet();
    const best = await hasBest();
    app.innerHTML = '<h1>Learn</h1>' + subnav('learn', best) +
      '<p class="muted" style="margin:-6px 0 18px">New here? Each lesson teaches one idea in a few minutes, then you try problems before seeing any solution.</p><div class="lessons" id="ls"></div>';
    lessons.forEach((l, i) => {
      const done = l.problems.filter((p) => solved.has(p.id)).length;
      $('#ls').appendChild(h('<a class="card lesson ' + (done === l.problems.length && l.problems.length ? 'done' : '') + '" href="#/learn/' + encodeURIComponent(l.id) + '" style="color:inherit"><div class="num">' + (done === l.problems.length && l.problems.length ? '✓' : i + 1) + '</div>' +
        '<div style="flex:1"><h3 style="margin:0">' + esc(l.title) + '</h3><div class="muted small">' + esc(l.blurb || '') + '</div></div><div class="muted small">' + done + '/' + l.problems.length + ' solved' + (l.minutes ? ' · ~' + l.minutes + ' min' : '') + '</div></a>'));
    });
  });

  P.route('/learn/:id', async (app, a) => {
    const { lessons } = await P.api('/lessons');
    const idx = lessons.findIndex((l) => l.id === a.id); const L = lessons[idx];
    if (!L) { app.innerHTML = '<div class="card"><b>Lesson not found.</b><p class="muted">The link may have a typo.</p><a class="btn primary" href="#/learn">All lessons</a></div>'; return; }
    const solved = solvedSet();
    app.innerHTML = '<p><a href="#/learn">← All lessons</a></p><h1>' + esc(L.title) + '</h1><p class="muted">Lesson ' + (idx + 1) + ' of ' + lessons.length + '</p>' +
      '<div class="card" style="margin-bottom:14px"><div class="stmt" id="intro"></div></div><div class="card" style="margin-bottom:14px"><h3>The idea</h3><div class="stmt" id="tech"></div></div>' +
      '<h2>Now you try</h2><p class="muted">Write on paper. Estimate the answer before you compute it.</p><div id="probs"></div><div id="after"></div>';
    P.setMd($('#intro'), L.intro); P.setMd($('#tech'), L.technique);
    const probs = $('#probs');
    const total = L.problems.length; let doneCount = L.problems.filter((p) => solved.has(p.id)).length;
    const fin = () => {
      if (doneCount < total) return;
      const nxt = lessons[idx + 1];
      $('#after').innerHTML = '<div class="card pop"><h3>Lesson complete</h3><ul>' + (L.takeaways || []).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul><p class="muted">' + esc(L.next || '') + '</p>' +
        '<div class="row">' + (nxt ? '<a class="btn primary" href="#/learn/' + encodeURIComponent(nxt.id) + '">Next lesson: ' + esc(nxt.title) + '</a>' : '<a class="btn primary" href="#/bestof">On to the Best of list</a>') + '</div></div>';
    };
    L.problems.forEach((p, i) => {
      const box = h('<div class="card" style="margin-bottom:14px"><div class="steps"></div></div>'); probs.appendChild(box);
      const slot = h('<div></div>'); box.appendChild(slot);
      P.renderQuestion(slot, p.id, { learn: true, label: 'Problem ' + (i + 1) + ' of ' + total, onSolved: () => { doneCount++; fin(); } });
    });
    fin();
  });

  // ---------------------------------------------------------------- question page
  P.route('/q/:id', async (app, a) => {
    const slot = h('<div></div>'); app.appendChild(slot);
    await P.renderQuestion(slot, a.id, { page: true });
  });

  P.renderQuestion = async function (root, qid, opts) {
    opts = opts || {};
    let q;
    try { q = await P.api('/questions/' + encodeURIComponent(qid)); } catch (e) { root.innerHTML = '<div class="card"><b>' + (e.status === 404 ? 'No such question.' : esc(e.message)) + '</b><p class="muted">The link may have a typo.</p><a class="btn primary" href="#/questions">Back to Questions</a></div>'; return; }
    const hintDelay = opts.learn ? 45 : 20;
    const state = { attempts: (q.state && q.state.attempts) || 0, hints: (q.state && q.state.hints) || 0, solved: !!(q.state && q.state.solved), canReveal: !!(q.state && q.state.can_reveal), choice: null, t0: Date.now(), wrong: 0, revealed: !!(q.state && q.state.revealed) };
    const src = q.source || {};
    const side = '<div class="card" style="align-self:start"><div class="row"><b>Hints</b><span class="muted small" id="hn"></span></div><div id="hints"></div><div class="row" style="margin-top:8px"><button class="btn" id="hbtn"></button></div>' +
      '<div class="lock" id="hlock"></div><div id="solbox"><hr style="border:0;border-top:1px solid var(--line);margin:14px 0"><div class="row"><b>Solution</b></div><div class="lock" id="rlock">Solve it, or try 3 times, to unlock the explanation.</div><div class="row" style="margin-top:8px"><button class="btn" id="rbtn" hidden>Show solution (no points)</button></div></div></div>';
    root.innerHTML = '<div class="qpage"><div><div class="card">' +
      (opts.label ? '<div class="muted small">' + esc(opts.label) + '</div>' : '') +
      (opts.page ? '<p class="small" style="margin-top:0"><a href="#/questions">← Questions</a>' + (q.parent ? ' · follow-up to <a href="#/q/' + encodeURIComponent(q.parent) + '">the main question</a>' : '') + '</p>' : '') +
      '<h2 style="margin-bottom:6px">' + esc(q.title) + '</h2><div class="row" style="margin-bottom:6px">' + P.diffChip(q.difficulty) + '<span class="chip">' + esc(q.topic || '') + '</span>' +
      (q.upvotes ? '<span class="chip" title="Upvotes this problem got on the source site, a rough popularity signal">▲ ' + q.upvotes + '</span>' : '') + '</div>' +
      '<div class="stmt" id="stmt"></div><div id="ansarea"></div><div id="fb"></div><div id="after"></div>' +
      '<div class="src" style="margin-top:12px">' + (src.name ? 'Problem adapted from ' + (src.url ? '<a href="' + esc(src.url) + '" target="_blank" rel="noopener">' + esc(src.name) + '</a>' : esc(src.name)) + (src.author && src.author !== src.name ? ' (by ' + esc(src.author) + ')' : '') + '. Explanation by Delta.' : '') + '</div>' +
      '</div></div>' + side + '</div>';
    P.setMd($('#stmt', root), q.statement);

    const ans = $('#ansarea', root);
    if (q.answer.type === 'choice') {
      ans.innerHTML = '<div class="choices">' + q.answer.choices.map((c, i) => '<button class="choice" data-i="' + i + '"><b>' + 'ABCDEFGH'[i] + '.</b><span>' + P.md(c, true) + '</span></button>').join('') + '</div><button class="btn primary" id="chk" disabled>Check answer</button>';
      P.typeset(ans);
      $$('.choice', ans).forEach((b) => b.onclick = () => { if (state.solved) return; state.choice = +b.dataset.i; $$('.choice', ans).forEach((x) => x.classList.toggle('sel', x === b)); $('#chk', root).disabled = false; });
    } else {
      const fh = ((q.answer && q.answer.format_hint) || q.format_hint || '').toString().trim();
      const ph = (q.answer && q.answer.placeholder) || (q.answer.type === 'text' ? 'Type your answer' : 'Your answer');
      const kind = (q.answer && q.answer.format_kind) || '';
      ans.innerHTML = '<div class="answer"><input type="text" id="inp" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="' + (q.answer.type === 'text' || kind === 'text' ? 'text' : kind === 'integer' ? 'numeric' : 'decimal') + '" aria-label="Your answer" placeholder="' + esc(ph) + '"><button class="btn primary" id="chk">Check</button></div>' +
        (fh ? '<div class="fmt-hint">' + esc(fh) + '</div>' : '');
      $('#inp', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#chk', root).click(); });
      $('#inp', root).addEventListener('input', () => { const f = $('#fb .fb.bad', root); if (f) f.remove(); const e = $('#ferr', root); if (e) e.remove(); });
      if (!opts.noFocus && !opts.learn) setTimeout(() => { const i = $('#inp', root); if (i) i.focus({ preventScroll: true }); }, 50);
    }

    function showHints(list) {
      $('#hints', root).innerHTML = list.map((t, i) => '<div class="hintbox"><b>Hint ' + (i + 1) + '.</b> <span class="hm"></span></div>').join('');
      $$('#hints .hm', root).forEach((el, i) => P.setMd(el, list[i], true));
    }
    const hbtn = $('#hbtn', root);
    const shown = (q.hints_shown || []);
    if (shown.length) showHints(shown);
    function updateHint() {
      if (!q.n_hints) { hbtn.style.display = 'none'; $('#hlock', root).textContent = 'No hints for this one.'; return; }
      $('#hn', root).textContent = state.hints + ' / ' + q.n_hints + ' used';
      if (state.hints >= q.n_hints) { hbtn.disabled = true; hbtn.textContent = 'No more hints'; $('#hlock', root).textContent = ''; return; }
      const waited = (Date.now() - state.t0) / 1000;
      const ready = state.wrong >= 1 || state.hints > 0 || waited >= hintDelay || state.solved;
      hbtn.textContent = state.hints ? 'Next hint' : 'Show a hint';
      hbtn.disabled = !ready;
      $('#hlock', root).textContent = ready ? (state.hints ? '' : 'Each hint costs some points (about 20% of the problem\'s score for the first, 35% in total for two).') : 'A hint unlocks in ' + Math.max(1, Math.ceil(hintDelay - waited)) + 's, or after your first attempt.';
    }
    updateHint();
    const tick = setInterval(() => { if (!document.body.contains(root)) { clearInterval(tick); return; } updateHint(); }, 1000);
    hbtn.onclick = async () => {
      const n = state.hints + 1;
      try { const r = await P.api('/questions/' + encodeURIComponent(qid) + '/hint', { body: { n } }); state.hints = n; showHints(((q.hints_shown = (q.hints_shown || [])).push(r.hint), q.hints_shown)); updateHint(); }
      catch (e) { P.toast(e.message); }
    };

    function lockText() {
      const can = state.solved || state.canReveal || state.attempts >= 3;
      $('#rbtn', root).hidden = !can || state.solved; $('#solbox', root).hidden = state.solved || state.revealed;
      $('#rlock', root).textContent = state.solved ? '' : (can ? 'Showing the solution forfeits the points.' : 'Solve it, or try 3 times (' + Math.min(state.attempts, 3) + '/3), to unlock the explanation.');
    }
    lockText();
    function showExplanation(text, answerText, followups) {
      const ex = h('<div class="expl pop"><h3>Explanation</h3>' + (answerText ? '<p><b>Answer:</b> <span class="am"></span></p>' : '') + '<div class="stmt exm"></div></div>');
      if (answerText) P.setMd($('.am', ex), answerText, true);
      P.setMd($('.exm', ex), text);
      $('#after', root).innerHTML = ''; $('#after', root).appendChild(ex);
      if (followups && followups.length) {
        const f = h('<div class="card pop" style="margin-top:14px"><b>Follow-up' + (followups.length > 1 ? 's' : '') + ' unlocked</b><div class="row" style="margin-top:8px">' +
          followups.map((x) => '<a class="btn primary" href="#/q/' + encodeURIComponent(x.id) + '">' + esc(x.title) + ' →</a>').join('') + '</div></div>');
        $('#after', root).appendChild(f);
      }
    }
    $('#rbtn', root).onclick = async () => {
      try { const r = await P.api('/questions/' + encodeURIComponent(qid) + '/reveal', { body: {} }); state.revealed = true; $('#fb', root).innerHTML = ''; showExplanation(r.explanation, r.answer_text, r.followups); lockText(); }
      catch (e) { P.toast(e.message); }
    };
    if (state.revealed && !state.solved) $('#fb', root).innerHTML = '<div class="fb info">You viewed the solution, so this one earns no points.</div>';
    if (q.explanation && (state.solved || (q.state && q.state.revealed))) showExplanation(q.explanation, q.revealed_answer, q.followup_titles);
    if (state.solved) { $('#fb', root).innerHTML = '<div class="fb ok">Solved</div>'; }

    let inflight = false;
    $('#chk', root).onclick = async () => {
      if (state.solved || inflight) return;
      const val = q.answer.type === 'choice' ? state.choice : $('#inp', root).value.trim();
      const fb = $('#fb', root);
      if (val === null || val === '') { fb.innerHTML = '<div class="fb bad" id="ferr">' + (q.answer.type === 'choice' ? 'Pick one of the choices first.' : 'Type an answer first.') + '</div>'; return; }
      if (q.answer.type === 'number' && !/\d/.test(val)) { fb.innerHTML = '<div class="fb bad" id="ferr">That is not a number. Enter a number like 12.5 or a fraction like 3/8.</div>'; return; }
      inflight = true; const cb = $('#chk', root); cb.disabled = true; const cbt = cb.textContent; cb.textContent = 'Checking';
      try {
        const r = await P.api('/questions/' + encodeURIComponent(qid) + '/check', { body: { answer: val } });
        if (r.can_reveal) state.canReveal = true;
        if (r.correct && r.revealed) {
          // typed the answer after viewing the solution: no points, not marked solved, no celebration
          state.revealed = true; P.beep('tick');
          fb.innerHTML = '<div class="fb info">That is the right answer, but you already viewed the solution, so no points and it does not count as solved.</div>';
          if (r.explanation) showExplanation(r.explanation, r.answer_text, r.followups);
          lockText();
        } else if (r.correct) {
          state.solved = true;
          const big = q.difficulty >= 8 ? 2 : q.difficulty >= 4 ? 1.4 : 1;
          P.confetti(big); P.beep('win');
          fb.innerHTML = '<div class="fb ok pop">Correct. ' + (r.already_solved ? 'You had already solved this. ' : '') + (r.points ? '+' + r.points + ' points' : (P.me ? '' : 'Sign up to save your progress and earn points.')) + '</div>';
          if (r.stats) { P.stats = r.stats; P.me && P.refreshMe(); } else if (!P.me) P.addLocalSolved(qid);
          if (q.answer.type === 'choice') $$('.choice', root).forEach((b) => b.classList.toggle('right', +b.dataset.i === state.choice));
          showExplanation(r.explanation, r.answer_text, r.followups);
          $('#rbtn', root).hidden = true; $('#rlock', root).textContent = ''; $('#solbox', root).hidden = true;
          opts.onSolved && opts.onSolved(qid);
        } else {
          state.attempts = r.attempts != null ? r.attempts : state.attempts + (r.duplicate ? 0 : 1); if (!r.duplicate) state.wrong++; P.beep('bad');
          const el = q.answer.type === 'choice' ? $('.choices', root) : $('.answer', root); el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
          fb.innerHTML = '<div class="fb bad">' + (r.duplicate ? 'Same answer again, so it was not counted twice. Try something different.' : 'Not quite. ' + (state.wrong === 1 ? 'Re-read and try again.' : 'Try a smaller case, or take a hint.')) + '</div>';
          if (q.answer.type === 'choice') { const b = $('.choice[data-i="' + state.choice + '"]', root); if (b) b.classList.add('wrong'); }
          lockText(); updateHint();
        }
      } catch (e) { fb.innerHTML = '<div class="fb bad">' + esc(e.message) + '</div>'; }
      finally { inflight = false; cb.textContent = cbt; if (!state.solved && !(q.answer.type === 'choice' && state.choice === null)) cb.disabled = false; else if (state.solved) cb.disabled = true; }
    };
  };
})();
