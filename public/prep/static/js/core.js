/* Delta Prep core: api, markdown+math, confetti, sound, auth modal, router. */
(function () {
  const P = {
    me: null, stats: null, config: {}, routes: [], games: {}, cache: {},
  };
  window.PrepApp = P;
  window.PrepGames = P.games; // game modules register: PrepGames.fermi = {title, mount(el, ctx)}

  // ---------- helpers
  P.$ = (s, r) => (r || document).querySelector(s);
  P.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  P.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  P.h = function (html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

  P.api = async function (path, opts) {
    opts = opts || {};
    const init = { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: {}, credentials: 'same-origin' };
    if (opts.body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    let r;
    try { r = await fetch('/prep/api' + path, init); } catch (e) { const err = new Error('Could not reach the server. Check your connection and try again.'); err.status = 0; throw err; }
    let data = {};
    try { data = await r.json(); } catch (e) { /* empty */ }
    if (!r.ok) { const err = new Error(typeof data.detail === 'string' && data.detail ? data.detail : r.status === 429 ? 'Too many tries. Wait a minute and try again.' : ('Error ' + r.status)); err.status = r.status; err.retry = r.headers.get('Retry-After'); throw err; }
    return data;
  };
  P.cached = async function (path) { if (!P.cache[path]) P.cache[path] = await P.api(path); return P.cache[path]; };

  // ---------- markdown + math
  P.md = function (text, inline) {
    const maths = [];
    // Escaped dollars (\$) are literal money, never math delimiters: consume them first, left to right.
    let s = String(text || '').replace(/\\\$|\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\\n])+?\$/g, (m) => { if (m === '\\$') return '@@D@@'; maths.push(m); return '@@M' + (maths.length - 1) + '@@'; });
    let html = inline ? marked.parseInline(s, { breaks: false }) : marked.parse(s, { breaks: false });
    html = html.replace(/@@M(\d+)@@/g, (_, i) => P.esc(maths[+i])).replace(/@@D@@/g, () => '<span class="dl">$</span>');
    html = DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
    return html;
  };
  P.typeset = function (el) {
    if (window.renderMathInElement) {
      try {
        renderMathInElement(el, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }], throwOnError: false });
      } catch (e) { /* ignore */ }
    }
  };
  P.setMd = function (el, text, inline) { el.innerHTML = P.md(text, inline); P.typeset(el); };

  // ---------- sound
  let audioCtx = null;
  P.muted = localStorage.getItem('prep_mute') === '1';
  P.beep = function (kind) {
    if (P.muted) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const notes = kind === 'win' ? [523, 659, 784, 1047] : kind === 'bad' ? [180] : [660];
      notes.forEach((f, i) => {
        const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
        o.type = kind === 'bad' ? 'sawtooth' : 'sine'; o.frequency.value = f;
        const t = audioCtx.currentTime + i * 0.09;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + 0.3);
      });
    } catch (e) { /* ignore */ }
  };

  // ---------- confetti (own canvas implementation)
  P.confetti = function (power) {
    power = power || 1;
    const cv = document.getElementById('confetti'); const ctx = cv.getContext('2d');
    cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio;
    const colors = document.documentElement.dataset.theme === 'dark' ? ['#e0b030', '#ffd45e', '#3ddc97', '#ffffff'] : ['#c99700', '#e0b030', '#ffd45e', '#12805c', '#3ddc97'];
    const parts = [];
    const burst = (x, y, n, spread, dir) => {
      for (let i = 0; i < n; i++) {
        const a = dir + (Math.random() - 0.5) * spread; const v = (5 + Math.random() * 8) * devicePixelRatio;
        parts.push({ x: x * devicePixelRatio, y: y * devicePixelRatio, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: (6 + Math.random() * 7) * devicePixelRatio,
          h: (4 + Math.random() * 6) * devicePixelRatio, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.4, c: colors[(Math.random() * colors.length) | 0],
          life: 0, max: 150 + Math.random() * 90, shape: Math.random() < 0.25 ? 'c' : 'r' });
      }
    };
    const n = Math.round(55 * power);
    burst(innerWidth * 0.5, innerHeight * 0.55, n, 2.6, -Math.PI / 2);
    burst(0, innerHeight * 0.75, Math.round(n * 0.7), 1.1, -Math.PI / 3);
    burst(innerWidth, innerHeight * 0.75, Math.round(n * 0.7), 1.1, -Math.PI * 2 / 3);
    if (power > 1.2) setTimeout(() => burst(innerWidth * 0.5, innerHeight * 0.35, n, 3.6, -Math.PI / 2), 350);
    let raf = null;
    (function frame() {
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]; p.life++; p.vy += 0.2 * devicePixelRatio; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        if (p.life > p.max || p.y > cv.height + 40) { parts.splice(i, 1); continue; }
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p.life / p.max); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        if (p.shape === 'c') { ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, 6.28); ctx.fill(); } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (parts.length) raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, cv.width, cv.height);
    })();
  };

  P.toast = function (msg) {
    const t = P.h('<div class="toast"></div>'); t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
  };

  // ---------- auth modal
  P.modal = function (html) { const m = document.getElementById('modal'); P._prevFocus = document.activeElement; m.innerHTML = '<div class="card"><button type="button" class="icon mclose" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' + html + '</div>'; m.hidden = false;
    m.onclick = (e) => { if (e.target === m) P.closeModal(); };
    m.querySelector('.mclose').onclick = () => P.closeModal();
    setTimeout(() => { const f = m.querySelector('input:not([type=hidden])') || m.querySelector('.btn.primary'); if (f) f.focus(); }, 30);
    return m; };
  P.closeModal = () => { const m = document.getElementById('modal'); if (m.hidden) return; m.hidden = true; const f = P._prevFocus; P._prevFocus = null; if (f && f.focus && document.body.contains(f)) { try { f.focus(); } catch (e) { /* ignore */ } } };
  P.afterAuth = async function () { P.closeModal(); await P.refreshMe(); if (P.afterLogin) { const n = P.afterLogin; P.afterLogin = null; if (/^\/prep\//.test(n)) { location.href = n; return; } } P.route(); };

  P.authModal = function (mode) {
    mode = mode || 'login';
    const dom = (P.config.email_domains || ['nd.edu']).map((d) => '@' + d).join(' or ');
    const m = P.modal(
      '<h2>' + (mode === 'login' ? 'Log in' : 'Create your account') + '</h2>' +
      '<p class="muted small">' + (mode === 'login' ? 'Welcome back.' : 'Use your Notre Dame email (' + P.esc(dom) + '). We send a 6-digit code to confirm it.') + '</p>' +
      '<form id="authf" novalidate>' +
      (mode === 'signup' ? '<label>Display name</label><input name="name" type="text" maxlength="24" placeholder="e.g. Alex R.">' : '') +
      '<label>Email</label><input name="email" type="email" autocomplete="email">' +
      '<label>Password</label><input name="password" type="password" autocomplete="' + (mode === 'login' ? 'current-password' : 'new-password') + '" ' + (mode === 'signup' ? ' placeholder="At least 8 characters" minlength="8" aria-describedby="pwrule"' : '') + '>' + (mode === 'signup' ? '<div id="pwrule" class="fmt-hint">Password: at least 8 characters.</div>' : '') +
      '<div id="autherr" class="fb bad" hidden></div>' +
      (mode === 'signup' ? '<p class="muted small" style="margin:10px 0 0">By signing up you agree to the <a href="/prep/terms" target="_blank" rel="noopener">Terms</a> and <a href="/prep/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</p>' : '') +
      '<div class="row" style="margin-top:14px"><button class="btn primary" type="submit">' + (mode === 'login' ? 'Log in' : 'Sign up') + '</button>' +
      '<a href="#" id="swap" class="small">' + (mode === 'login' ? 'Need an account? Sign up' : 'Have an account? Log in') + '</a></div></form>');
    if (P.config.google_client_id) {
      const gbox = P.h('<div style="margin:14px 0 4px"><div id="gbtn"></div><div class="muted small" style="margin:10px 0 0;text-align:center">or use email</div></div>');
      m.querySelector('form').before(gbox);
      P.loadGoogle(() => {
        google.accounts.id.initialize({ client_id: P.config.google_client_id, hd: 'nd.edu', callback: async (resp) => {
          try { await P.api('/auth/google', { body: { credential: resp.credential } }); P.toast('Signed in'); await P.afterAuth(); }
          catch (ex) { const er = P.$('#autherr', m); er.textContent = ex.message; er.hidden = false; }
        } });
        google.accounts.id.renderButton(P.$('#gbtn', m), { theme: 'outline', size: 'large', text: 'continue_with', width: 320 });
      });
    }
    P.$('#swap', m).onclick = (e) => { e.preventDefault(); P.authModal(mode === 'login' ? 'signup' : 'login'); };
    P.$('#authf', m).onsubmit = async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target).entries());
      const err = P.$('#autherr', m); err.hidden = true;
      const bad = (msg) => { err.textContent = msg; err.hidden = false; };
      if (mode === 'signup' && !(f.name || '').trim()) return bad('Add a display name.');
      if (!/^\S+@\S+\.\S+$/.test(f.email || '')) return bad('Enter a valid email address.');
      if (!f.password || (mode === 'signup' && f.password.length < 8)) return bad(mode === 'signup' ? 'Use at least 8 characters for your password.' : 'Enter your password.');
      const sb = P.$('button[type=submit]', e.target); if (sb.disabled) return; sb.disabled = true;
      try {
        if (mode === 'login') { await P.api('/auth/login', { body: f }); await P.afterAuth(); }
        else { const r = await P.api('/auth/signup', { body: f }); P.verifyModal(f.email, r); }
      } catch (ex) {
        sb.disabled = false;
        err.textContent = ex.message; err.hidden = false;
        if (ex.status === 403 && /verify/i.test(ex.message)) { await P.api('/auth/resend', { body: { email: f.email } }).catch(() => {}); P.verifyModal(f.email, {}); }
      }
    };
  };
  P.verifyModal = function (email, info) {
    const m = P.modal('<h2>Check your email</h2><p class="muted small">We sent a 6-digit code to <b>' + P.esc(email) + '</b>. It expires in 15 minutes.' +
      (info.email_sent === false ? ' <br><b>Email delivery is not set up on this server yet</b>, so ask an officer for your code.' : '') + '</p>' +
      (info.dev_code ? '<div class="fb info">Dev mode code: <b>' + P.esc(info.dev_code) + '</b></div>' : '') +
      '<form id="vf" novalidate><input name="code" class="codef" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code">' +
      '<div id="verr" class="fb bad" hidden></div><div class="row" style="margin-top:14px"><button class="btn primary">Confirm</button><a href="#" id="resend" class="small">Resend code</a></div></form>');
    P.$('#vf', m).onsubmit = async (e) => {
      e.preventDefault(); const code = String(new FormData(e.target).get('code') || '').trim();
      if (!/^\d{6}$/.test(code)) { const er = P.$('#verr', m); er.textContent = 'Enter the 6-digit code.'; er.hidden = false; return; }
      try { await P.api('/auth/verify', { body: { email, code } }); P.toast('Welcome to Delta Prep'); await P.afterAuth(); }
      catch (ex) { const er = P.$('#verr', m); er.textContent = ex.message; er.hidden = false; }
    };
    P.$('#resend', m).onclick = async (e) => { e.preventDefault(); try { const r = await P.api('/auth/resend', { body: { email } }); P.toast('If that address has a pending signup, a new code is on its way.'); if (r.dev_code) P.verifyModal(email, r); } catch (ex) { const er = P.$('#verr', m); er.textContent = ex.message; er.hidden = false; } };
  };
  P.loadGoogle = function (cb) {
    if (window.google && google.accounts) return cb();
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = cb; document.head.appendChild(s);
  };
  P.needLogin = function (why) { if (P.me) return true; P.authModal('signup'); if (why) P.toast(why); return false; };

  P.refreshMe = async function () {
    const r = await P.api('/me');
    P.me = r.user; P.stats = r.stats || null;
    const who = document.getElementById('who');
    if (P.me) {
      who.innerHTML = '<a href="#/account" class="btn" title="Your progress and points">' + P.esc(P.me.name) + ' · ' + (P.stats ? P.stats.overall : 0) + ' pts</a>';
    } else {
      who.innerHTML = '<button class="btn" id="li">Log in</button> <button class="btn primary" id="su">Sign up</button>';
      document.getElementById('li').onclick = () => P.authModal('login');
      document.getElementById('su').onclick = () => P.authModal('signup');
    }
  };

  // ---------- local progress for logged-out visitors
  P.localSolved = () => { try { return JSON.parse(localStorage.getItem('prep_local_solved') || '[]'); } catch (e) { return []; } };
  P.addLocalSolved = (id) => { const s = new Set(P.localSolved()); s.add(id); localStorage.setItem('prep_local_solved', JSON.stringify([...s])); };

  // ---------- router
  P.route = function (pattern, fn) { /* register or run */
    if (fn) { P.routes.push([pattern, fn]); return; }
    const hash = location.hash.replace(/^#/, '') || '/questions';
    const [path, qs] = hash.split('?');
    let params = {};
    try { params = Object.fromEntries(new URLSearchParams(qs || '').entries()); } catch (e) { /* ignore */ }
    const app = document.getElementById('app');
    P.closeNav && P.closeNav();
    if (path === '/leaderboard' || path === '/leaderboard/') { location.replace('#/leaderboard/overall'); return; }
    for (const [pat, f] of P.routes) {
      const names = []; const re = new RegExp('^' + pat.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
      const m = path.match(re);
      if (m) {
        const args = {};
        try { names.forEach((n, i) => { args[n] = decodeURIComponent(m[i + 1]); }); }
        catch (e) { P.notFound(app, 'That link looks broken.'); return; }
        P.setTab(path);
        app.innerHTML = ''; window.scrollTo(0, 0);
        P.cleanup && P.cleanup(); P.cleanup = null;
        const fail = (e) => { app.innerHTML = '<div class="card"><b>' + P.esc(e && e.status === 404 ? 'We could not find that.' : 'Something went wrong.') + '</b><p class="muted">' + P.esc(e && e.message ? e.message : '') + '</p><a class="btn" href="#/questions">Back to Questions</a></div>'; console.error(e); };
        try { Promise.resolve(f(app, args, params)).catch(fail).then(() => P.setTitle()); } catch (e) { fail(e); }
        return;
      }
    }
    P.notFound(app);
  };
  P.notFound = function (app, msg) {
    P.cleanup && P.cleanup(); P.cleanup = null; P.setTab('/');
    app.innerHTML = '<div class="card" style="max-width:520px"><h2 style="margin-top:0">Page not found</h2><p class="muted">' + P.esc(msg || 'That page does not exist, or the link has a typo.') + '</p><div class="row"><a class="btn primary" href="#/questions">Go to Questions</a><a class="btn" href="#/games">Games</a><a class="btn" href="#/careers">Careers</a></div></div>';
    document.title = 'Not found - Delta Prep';
  };
  P.setTitle = function () {
    const h1 = document.querySelector('#app h1') || document.querySelector('#app h2');
    const t = h1 && h1.textContent.trim();
    document.title = (t ? t + ' - ' : '') + 'Delta Prep';
  };
  // login/signup deep links (used by the Arithmetic Game pages): #/login?next=/prep/zetamac
  P.route('/login', (app, _a, params) => { P.afterLogin = params.next || null; location.replace('#/questions'); setTimeout(() => P.authModal('login'), 30); });
  P.route('/signup', (app, _a, params) => { P.afterLogin = params.next || null; location.replace('#/questions'); setTimeout(() => P.authModal('signup'), 30); });
  P.setTab = function (path) {
    const tab = path.split('/')[1] || 'questions';
    const map = { q: 'questions', learn: 'questions', bestof: 'questions', questions: 'questions', games: 'games', opportunities: 'careers', careers: 'careers',
      resources: 'resources', leaderboard: 'leaderboard', oa: 'oa', account: '' };
    P.$$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === map[tab]));
    P.fades();
  };

  // right-edge fade on horizontally scrolling rows (phone)
  P.fades = function () {
    const upd = (el) => el.classList.toggle('fade-r', el.scrollWidth > el.clientWidth + el.scrollLeft + 4);
    setTimeout(() => P.$$('#nav, .sub').forEach((el) => { upd(el); if (!el._fd) { el._fd = 1; el.addEventListener('scroll', () => upd(el), { passive: true }); } }), 60);
  };

  P.start = async function () {
    document.documentElement.dataset.theme = 'dark';
    const mute = document.getElementById('mute'); const ICO_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>', ICO_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/></svg>'; const drawMute = () => { mute.innerHTML = P.muted ? ICO_OFF : ICO_ON; }; drawMute();
    mute.onclick = () => { P.muted = !P.muted; localStorage.setItem('prep_mute', P.muted ? '1' : '0'); drawMute(); };
    try { P.config = await P.api('/config'); } catch (e) { /* ignore */ }
    await P.refreshMe().catch(() => {});
    new MutationObserver(() => P.fades()).observe(document.getElementById('app'), { childList: true });
    addEventListener('resize', () => P.fades());
    addEventListener('hashchange', () => P.route());
    addEventListener('keydown', (e) => { if (e.key === 'Escape') { P.closeModal(); P.closeNav(); } });
    const tog = document.getElementById('navtog');
    P.closeNav = () => { document.body.classList.remove('navopen'); if (tog) tog.setAttribute('aria-expanded', 'false'); };
    if (tog) tog.onclick = () => { const o = document.body.classList.toggle('navopen'); tog.setAttribute('aria-expanded', o ? 'true' : 'false'); };
    // keep the header in step with the real session (another tab may have logged in or out)
    addEventListener('focus', () => { P.api('/me').then((r) => { const was = P.me && P.me.email, now = r.user && r.user.email; if (was !== now) P.refreshMe(); }).catch(() => {}); });
    P.route();
  };

  // ---------- shared small renderers
  P.tierOf = (d) => (d <= 3 ? 'Easy' : d <= 7 ? 'Medium' : 'Hard');
  P.diffChip = (d) => '<span class="chip ' + P.tierOf(d).toLowerCase() + '" title="Difficulty ' + d + ' of 10">' + P.tierOf(d) + ' · ' + d + '/10</span>';
  P.fmtDate = (t) => new Date(t * 1000).toLocaleDateString();
})();
