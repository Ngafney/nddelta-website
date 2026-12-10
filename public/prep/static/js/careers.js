/* Delta Prep: Careers (Start here, Roles, Firms, Timeline, Interviews, Offer). Data comes from /api/firms, /api/firm-types, /api/guide.
   All text is treated as data: plain fields go through esc(), markdown goes through P.md (marked + DOMPurify). */
(function () {
  const P = window.PrepApp;
  const { $, $$, esc, h } = P;

  // ---------- styles (own block; theme aware via the site's CSS variables)
  /* ===== Careers styles: start ===== */
  const css = `
.cr-lead{max-width:62ch;margin:0 0 4px}
.cr-h{font-size:12px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:600;margin:30px 0 12px}
.cr-md p{margin:.55em 0} .cr-md ul,.cr-md ol{padding-left:20px;margin:.5em 0} .cr-md li{margin:.25em 0}
.cr-md>:first-child{margin-top:0} .cr-md>:last-child{margin-bottom:0}
.cr-md strong{font-weight:620}
.cr-md a{text-decoration:underline;text-underline-offset:3px;text-decoration-color:color-mix(in srgb,var(--link) 40%,transparent)}
.nv{color:var(--muted);font-style:italic}
.cr-card{padding:20px 22px} .cr-card h3{font-size:16px;margin-bottom:.4em}
.cr-card.soft{box-shadow:none;background:var(--card-2)}
.cr-grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr))}
.cr-grid.c2{grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}
.cr-grid.c4{grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:16px}
/* competitions (inside Timeline) */
.cmp{display:flex;flex-direction:column;padding:18px 20px} .cmp[hidden]{display:none}
.cmp.feat{border-color:color-mix(in srgb,var(--gold) 45%,var(--line))}
.cmp-h{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap} .cmp-h h3{margin:0;font-size:16.5px;letter-spacing:-.01em}
.cmp-sum{font-size:14px;line-height:1.55;margin:0 0 10px}
.cmp-facts{display:grid;gap:8px;font-size:13.5px;line-height:1.5}
.cmp-r small{display:block;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.06em;font-weight:600}
.cmp-e.ok{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 40%,var(--line))}
.cmp-go{margin-top:auto;padding-top:14px}
.cmp-intro{margin-top:4px}
a.cmp-jump{margin-top:8px;color:var(--gold-ink);border-color:color-mix(in srgb,var(--gold) 40%,transparent)}
#competitions{scroll-margin-top:12px}
.cr-grid.c3{grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr))}
.cr-link{display:flex;flex-direction:column;gap:4px;color:inherit;padding:18px 20px;transition:border-color .15s,box-shadow .2s,transform .2s}
.cr-link:hover{text-decoration:none;border-color:var(--line-2);box-shadow:var(--shadow-h);transform:translateY(-1px)}
.cr-link b{font-weight:620} .cr-link .go{color:var(--gold-ink);font-size:13px;margin-top:auto;padding-top:6px}
.cr-callout{border-left:3px solid var(--gold);background:var(--gold-soft);border-radius:4px var(--r) var(--r) 4px;padding:16px 20px}
.cr-callout b{font-weight:620} .cr-callout .row{margin-top:8px;gap:6px}
.cr-callout .chip{background:var(--card);color:var(--ink)} a.chip:hover{text-decoration:none;border-color:var(--muted);color:var(--ink)}
.cr-q{margin-top:8px;font-size:13px;color:var(--muted)} .cr-q a{color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-2);text-underline-offset:3px} .cr-q a:hover{color:var(--ink)}
.cr-check{display:grid;gap:2px;margin:6px 0 0}
.cr-check label{display:flex;gap:11px;align-items:flex-start;padding:7px 4px;border-radius:8px;cursor:pointer;line-height:1.5;transition:background .12s}
.cr-check label:hover{background:var(--card-2)}
.cr-check input{margin-top:4px;flex:none;width:16px;height:16px}
.cr-check input:checked+span{color:var(--muted);text-decoration:line-through;text-decoration-color:var(--line-2)}
.cr-top{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;justify-content:space-between}
.top-pick{display:inline-block;font-size:11px;font-weight:650;color:var(--gold-ink);background:var(--gold-soft);border:1px solid color-mix(in srgb,var(--gold) 40%,transparent);padding:0 8px;border-radius:99px;margin-left:6px;white-space:nowrap;line-height:1.7;vertical-align:1px}
.pick-note{color:var(--gold-ink);margin-top:2px;max-width:430px}
.ptable tr.pick td{background:var(--gold-soft)} .ptable tr.pick td:first-child{box-shadow:inset 3px 0 0 var(--gold)}
.pcards .card.pick{border-color:color-mix(in srgb,var(--gold) 45%,var(--line))}
/* roles */
.cr-role{display:flex;flex-direction:column;gap:6px;padding:22px}
.cr-role .code{width:44px;height:44px;border-radius:12px;background:var(--gold-soft);color:var(--gold-ink);display:grid;place-items:center;font-weight:700;letter-spacing:.02em;margin-bottom:6px}
.cr-role h3{margin:0;font-size:17px;text-transform:capitalize}
/* firm types strip */
.cr-strip{display:flex;gap:10px;overflow-x:auto;padding:2px 2px 12px;scroll-snap-type:x proximity;align-items:flex-start;scrollbar-width:thin}
.cr-strip.fade-r{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 36px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 36px),transparent)}
.cr-type{flex:0 0 212px;scroll-snap-align:start;text-align:left;font:inherit;color:inherit;cursor:pointer;padding:14px 16px;border-radius:var(--r);border:1px solid var(--line);background:var(--card);box-shadow:none;transition:border-color .15s,background .15s}
.cr-type:hover{border-color:var(--line-2);background:var(--card-2)}
.cr-type b{display:block;font-size:13.5px;font-weight:620;margin-bottom:3px}
.cr-type .ex{font-size:12.5px;line-height:1.5;color:var(--muted);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.cr-type .more{display:none;font-size:12.5px;line-height:1.5;color:var(--muted);margin-top:8px;padding-top:8px;border-top:1px solid var(--line)}
.cr-type .more i{font-style:normal;color:var(--ink);font-weight:560}
.cr-type.open .ex{-webkit-line-clamp:unset;display:block} .cr-type.open .more{display:block} .cr-type.open{background:var(--card-2);flex-basis:300px}
/* directory */
.cr-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:4px 0 12px}
.cr-bar input[type=search]{flex:1;min-width:200px}
.cr-bar .seg button{padding:8px 14px;font-size:14px}
.cr-bar2{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px}
.cr-count{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:10px 0 4px;font-size:13px}
.cr-gh{display:flex;align-items:baseline;gap:10px;margin:28px 0 12px;padding-bottom:8px;border-bottom:1px solid var(--line)}
.cr-gh h2{font-size:17px;margin:0} .cr-gh .muted{font-size:13px}
.cr-firms{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}
.cr-firm{display:flex;flex-direction:column;gap:8px;color:inherit;padding:16px 18px;transition:border-color .15s,box-shadow .2s,transform .2s}
.cr-firm:hover{text-decoration:none;border-color:var(--line-2);box-shadow:var(--shadow-h);transform:translateY(-1px)}
.cr-firm .nm{display:flex;justify-content:space-between;gap:10px;align-items:center}
.cr-firm .nm b{font-size:15.5px;font-weight:640;letter-spacing:-.01em}
.cr-firm .chips{display:flex;flex-wrap:wrap;gap:5px}
.cr-firm .desc{font-size:13.5px;line-height:1.5;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.chip.hq{color:var(--gold-ink);border-color:color-mix(in srgb,var(--gold) 45%,transparent)}
.chip.cat{color:var(--ink);background:var(--card-2)}
.cr-badges{display:inline-flex;align-items:center;gap:8px;flex:none}
.cr-tier{font-size:11.5px;font-weight:650;padding:1px 9px;border-radius:99px;white-space:nowrap;border:1px solid var(--line);color:var(--muted);background:transparent}
.cr-tier.t1{background:color-mix(in srgb,var(--gold) 20%,transparent);color:var(--gold-ink);border-color:color-mix(in srgb,var(--gold) 45%,transparent)}
.cr-tier.t2{background:var(--gold-soft);color:var(--gold-ink);border-color:color-mix(in srgb,var(--gold) 25%,transparent)}
.cr-conf{display:inline-flex;gap:2px;align-items:flex-end;height:12px;cursor:help}
.cr-conf i{width:3px;border-radius:1px;background:var(--line-2)} .cr-conf i:nth-child(1){height:5px} .cr-conf i:nth-child(2){height:8px} .cr-conf i:nth-child(3){height:11px}
.cr-conf i.on{background:var(--gold)}
.cr-empty{padding:34px 10px;text-align:center}
.cr-swipe{display:none;margin:-4px 0 10px}
@media(max-width:760px){.cr-swipe{display:block}.cr-strip{scrollbar-width:auto;padding-bottom:14px}.cr-strip::-webkit-scrollbar{height:6px;display:block}.cr-strip::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:99px}}
abbr.jarg{text-decoration:none;border-bottom:1px dotted var(--muted);cursor:help}
.cr-gloss dt{font-weight:620;margin-top:8px} .cr-gloss dd{margin:2px 0 0;color:var(--muted);font-size:13.5px}
/* firm detail */
.cr-back{display:inline-block;margin-bottom:10px;font-size:14px;color:var(--muted)} .cr-back:hover{color:var(--ink);text-decoration:none}
.cr-head{display:flex;gap:14px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;margin-bottom:6px}
.cr-head h1{margin:0 0 8px}
.cr-actions{display:flex;gap:8px;flex-wrap:wrap}
.cr-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:18px 0}
.cr-facts div{background:var(--card);border:1px solid var(--line);border-radius:var(--r-s);padding:11px 14px}
.cr-facts small{display:block;color:var(--muted);font-size:11.5px;text-transform:uppercase;letter-spacing:.06em;font-weight:600;margin-bottom:2px}
.cr-sec{margin:22px 0} .cr-sec h3{font-size:12px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:600;margin-bottom:8px}
.cr-sec p{margin:.3em 0;max-width:72ch}
.cr-two{display:grid;gap:0 36px;grid-template-columns:minmax(0,1fr) minmax(0,1fr)} @media(max-width:760px){.cr-two{grid-template-columns:1fr}}
.cr-sources{list-style:none;padding:0;margin:0;display:grid;gap:4px;font-size:13.5px} .cr-sources li{overflow-wrap:anywhere}
.cr-prest{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
details.cr-d>summary{cursor:pointer;color:var(--muted);font-size:13.5px;margin-top:8px} details.cr-d>div{margin-top:8px;font-size:13.5px;color:var(--muted);max-width:72ch}
/* timeline */
.cr-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;counter-reset:s}
@media(max-width:1000px){.cr-steps{grid-template-columns:repeat(2,minmax(0,1fr))}} @media(max-width:620px){.cr-steps{grid-template-columns:1fr}}
.cr-step{padding:18px 18px 16px;border-top:3px solid var(--gold);font-size:13.5px}
.cr-step:nth-child(2){border-top-color:color-mix(in srgb,var(--gold) 75%,var(--line))} .cr-step:nth-child(3){border-top-color:color-mix(in srgb,var(--gold) 50%,var(--line))} .cr-step:nth-child(4){border-top-color:color-mix(in srgb,var(--gold) 28%,var(--line))}
.cr-step .n{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--card-2);border:1px solid var(--line);font-size:12px;font-weight:650;margin-right:8px}
.cr-step h3{font-size:14.5px;display:flex;align-items:center;margin-bottom:.6em}
.cr-step.cr-md ul{padding-left:17px}
.cr-prog{display:flex;flex-direction:column;gap:5px;padding:16px 18px}
.cr-prog .top{display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}
.cr-mark{font-size:12px;font-weight:600;white-space:nowrap;display:inline-flex;align-items:center;gap:5px;color:var(--muted)}
.cr-mark::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--muted)}
.cr-mark.ok{color:var(--ok)} .cr-mark.ok::before{background:var(--ok)} .cr-mark.warn{color:var(--med)} .cr-mark.warn::before{background:var(--med)}
.cr-prog .meta{font-size:13px;color:var(--muted)}
/* interviews */
.cr-topic h3{font-size:15.5px} .cr-topic{padding:18px 20px}
.cr-site{display:flex;gap:8px;flex-wrap:wrap}
.cr-thread{display:block;padding:12px 16px;border:1px solid var(--line);border-radius:var(--r-s);background:var(--card);color:inherit}
.cr-thread:hover{text-decoration:none;border-color:var(--line-2)}
.cr-disagree{font-size:13px;color:var(--muted);border-left:2px solid var(--line-2);padding:2px 0 2px 12px;margin:10px 0}
`;
  if (!document.getElementById('careers-css')) { const st = document.createElement('style'); st.id = 'careers-css'; st.textContent = css; document.head.appendChild(st); }
  /* ===== Careers styles: end ===== */

  // ---------- helpers
  const SUBS = [['', 'Start here'], ['roles', 'Roles'], ['firms', 'Firms'], ['timeline', 'Timeline'], ['interviews', 'Interviews'], ['offer', 'Offer']];
  const TIER = { 1: 'Top', 2: 'Strong', 3: 'Solid', 4: 'Smaller' };
  const KINDS = [['market_maker', 'Market makers'], ['hft_prop', 'HFT and prop'], ['hedge_fund', 'Hedge funds'], ['bank', 'Banks']];
  const CONF = { high: 3, medium: 2, low: 1 };
  const CITY_FIRST = ['New York', 'Chicago', 'London', 'Amsterdam', 'Hong Kong', 'Singapore', 'Austin'];
  const REDDIT_SEARCH = 'https://www.reddit.com/search/?q=';

  /** Markdown through the site's marked + DOMPurify path. "$" is neutralized so prices are never treated as math. */
  function md(text) {
    const html = P.md(String(text || '').replace(/\$/g, '&#36;'));
    const t = document.createElement('div'); t.innerHTML = html;
    $$('a[href]', t).forEach((a) => { if (/^https?:/i.test(a.getAttribute('href'))) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } });
    return t.innerHTML;
  }
  const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());
  const NV = '<span class="nv">Not verified</span>';
  /** Plain text field; anything that says "Not verified" (or is missing) is shown muted. */
  function val(s) {
    if (s == null || s === '') return NV;
    if (/^not verified\.?$/i.test(String(s).trim())) return NV;
    if (/^not (verified|stated|disclosed)/i.test(String(s).trim())) return '<span class="nv">' + esc(s) + '</span>';
    return esc(s);
  }
  const para = (s) => '<p>' + val(s) + '</p>';
  const urlOf = (s) => { const m = /https?:\/\/[^\s)]+/.exec(String(s)); return m ? m[0] : ''; };
  const prestigeKey = (f) => [f.is_bank ? 1 : 0, f.prestige_tier, f.list === 'funds' ? 1 : 0, f.prestige_rank];
  const byPrestige = (a, b) => { const x = prestigeKey(a), y = prestigeKey(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  const tierLabel = (f) => (f.is_bank ? 'Bank tier ' : 'Tier ') + f.prestige_tier;
  const tierBadge = (f) => '<span class="cr-tier t' + f.prestige_tier + '" title="' + esc((f.is_bank ? 'Bank scale. ' : '') + TIER[f.prestige_tier] + '. Ranking is community opinion; sources disagree.') + '">' + esc(tierLabel(f)) + '</span>';
  const confMark = (f) => { const n = CONF[f.prestige_confidence] || 1; return '<span class="cr-conf" title="Ranking confidence: ' + esc(f.prestige_confidence) + '" aria-label="Ranking confidence ' + esc(f.prestige_confidence) + '"><i class="' + (n >= 1 ? 'on' : '') + '"></i><i class="' + (n >= 2 ? 'on' : '') + '"></i><i class="' + (n >= 3 ? 'on' : '') + '"></i></span>'; };
  const search = (q) => REDDIT_SEARCH + encodeURIComponent(q);

  // ---------- plain-English glossary: first mention of a term in a page gets a tooltip; the full list is on Start here
  const GLOSS = [
    ['Delta officers', 'Delta officers', 'Officers of the Notre Dame Delta trading club, who give the practitioner advice and top picks on this site.'],
    ['superday', 'Superday', 'A single day of back-to-back final-round interviews at a firm, usually decisive for an offer.'],
    ['Green Book', 'Green Book', 'Nickname for "A Practical Guide to Quantitative Finance Interviews" by Xinfeng Zhou, a popular book of interview problems.'],
    ['FTTP', 'FTTP', 'Jane Street\'s early-career trading program for first-years. Check the firm page for the current name and dates.'],
    ['prop', 'Prop (proprietary) trading', 'Trading a firm\'s own money rather than clients\' money. Prop firms and market makers hire many undergraduates directly.'],
    ['market making', 'Market making', 'Quoting both a price to buy (bid) and a price to sell (ask) and earning the gap between them.'],
    ['bid and ask', 'Bid and ask', 'The bid is the price you will buy at and the ask is the price you will sell at. A market maker quotes both.'],
    ['edge', 'Edge', 'Your expected profit per trade, the gap between a trade\'s price and what you think it is really worth.'],
    ['HRT', 'HRT', 'Hudson River Trading, a high-frequency trading firm.'],
    ['SIG', 'SIG', 'Susquehanna International Group, a trading firm.'],
  ];
  const GL_RE = { 'Delta officers': /\bDelta officers?\b/, superday: /\bsuperdays?\b/i, 'Green Book': /\bGreen Book\b/, FTTP: /\bFTTP\b/, prop: /\bprop\b(?! trading)/, 'market making': /\bmarket[- ]making\b/i, 'bid and ask': /\bbids?(?: and |, )asks?\b|\bbids and asks\b/i, edge: /\bedge\b/i, HRT: /\bHRT\b/, SIG: /\bSIG\b/ };
  function glossify(root) {
    if (!root) return;
    GLOSS.forEach(([k, , def]) => {
      const re = GL_RE[k]; if (!re) return;
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && n.parentElement.closest('a,button,abbr,summary,input,select,textarea,dl,.top-pick,h1,h2,th,script,style') ? NodeFilter.FILTER_REJECT : re.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      const n = w.nextNode(); if (!n) return;
      const m = re.exec(n.nodeValue); const a = document.createElement('abbr'); a.className = 'jarg'; a.title = def; a.textContent = m[0];
      const tail = n.splitText(m.index); tail.nodeValue = tail.nodeValue.slice(m[0].length); n.parentNode.insertBefore(a, tail);
    });
  }
  const glossHtml = () => '<div class="cr-h">Plain-English glossary</div><dl class="card cr-card cr-gloss" style="margin:0">' + GLOSS.map(([, t, d]) => '<dt>' + esc(t) + '</dt><dd>' + esc(d) + '</dd>').join('') + '</dl>';

  function shell(app, active, title, lead) {
    app.innerHTML = '<h1>' + esc(title || 'Careers') + '</h1><p class="muted cr-lead">' + esc(lead || '') + '</p>' +
      '<div class="sub">' + SUBS.map(([k, l]) => '<a href="#/careers' + (k ? '/' + k : '') + '" class="' + (k === active ? 'on' : '') + '">' + l + '</a>').join('') + '</div><div id="crb"></div>';
    return $('#crb', app);
  }
  async function load(...names) { return Promise.all(names.map((n) => P.cached(n))); }
  const sec = (guide, id) => (guide.sections || []).find((s) => s.id === id) || { title: '', summary: '', body_markdown: '' };
  const pickRows = (prog) => (prog.rows || []).filter((r) => r.featured);

  function redditBox(guide) {
    const d = guide.derived || {};
    return '<div class="cr-callout"><b>Search Reddit for your firm\'s interview threads once you get an interview.</b>' +
      '<div class="muted small" style="margin-top:2px">Real timelines and questions show up there. Look for several posts that agree before trusting one.</div>' +
      '<div class="small" style="margin-top:8px"><b>Delta GroupMe.</b> Join the Delta GroupMe to talk through interviews with other members. Ask a Delta officer for the invite.</div>' +
      '<div class="row">' + (d.subreddits || []).map((s) => '<a class="chip" href="' + esc(s.url) + '" target="_blank" rel="noopener" title="' + esc(s.blurb) + '">' + esc(s.name) + ' ↗</a>').join('') + '</div>' +
      '<div class="cr-q">Try: ' + (d.search_queries || []).slice(0, 4).map((q) => '<a href="' + esc(search(q)) + '" target="_blank" rel="noopener">' + esc(q) + '</a>').join(' · ') + '</div></div>';
  }

  // ---------------------------------------------------------------- start here
  P.route('/careers', async (app) => {
    const [guide, prog, cd] = await load('/guide', '/programs', '/competitions');
    const body = shell(app, '', 'Careers', 'How to get into quant trading, research and development, in one place.');
    const land = sec(guide, 'landscape');
    const picks = pickRows(prog);
    const saved = (() => { try { return JSON.parse(localStorage.getItem('prep_careers_check') || '[]'); } catch (e) { return []; } })();
    body.innerHTML =
      '<div class="cr-grid c2">' +
      '<div class="card cr-card"><h3>What quant firms do</h3><p class="muted" style="margin:0">' + esc('Market makers and quantitative funds hire students into trading, research and engineering. Prop and market-making firms hire the most undergraduates directly and run the most structured programs.') + '</p></div>' +
      '<div class="card cr-card"><h3>What interviews test</h3><p class="muted" style="margin:0">' + esc('Mostly probability and statistics, mental math, and thinking out loud. Developer tracks add coding.') + '</p></div></div>' +
      (picks.length ? '<div class="cr-callout" style="margin-top:14px"><b>Top pick: ' + esc(picks[0].firm) + ' ' + esc(picks[0].program) + '</b><span class="top-pick">Delta officers</span>' +
        (picks[0].pick_note ? '<div class="muted small" style="margin-top:2px">' + esc(picks[0].pick_note) + '</div>' : '') +
        '<div class="row"><a class="btn" href="#/careers/timeline">See it in the timeline</a>' + (picks[0].link ? '<a class="btn ghost" href="' + esc(picks[0].link) + '" target="_blank" rel="noopener">Program page ↗</a>' : '') + '</div></div>' : '') +
      ((cd.competitions || []).length ? '<div class="cr-callout" style="margin-top:14px"><b>Enter a trading competition</b><span class="top-pick">Strongly recommended</span>' +
        '<div class="muted small" style="margin-top:2px">' + esc('Competitions are one of the best ways to learn, and a result on your resume gets interviews. Start with the Notre Dame Trading Competition, then apply to the UChicago Trading Competition (first-years and sophomores).') + '</div>' +
        '<div class="row"><a class="btn primary" href="#/careers/timeline/competitions">See the competitions</a></div></div>' : '') +
      '<div class="cr-callout" style="margin-top:14px"><b>Got an offer? Get ahead before day one.</b><span class="top-pick">Delta officers</span>' +
        '<div class="muted small" style="margin-top:2px">Study options theory, get great at the trading games, and be ready to build quickly.</div>' +
        '<div class="row"><a class="btn" href="#/careers/offer">Once you get the offer</a></div></div>' +
      '<div class="card cr-card" style="margin-top:14px"><div class="cr-top"><h3 style="margin:0">What to do this semester</h3><span class="muted small" id="crcnt"></span></div>' +
      '<div class="cr-check" id="crchk">' + (guide.checklist || []).map((t, i) => [t, i]).filter(([t]) => !/reddit/i.test(t)).map(([t, i]) => '<label><input type="checkbox" data-i="' + i + '"' + (saved.includes(i) ? ' checked' : '') + '><span>' + esc(t) + '</span></label>').join('') + '</div></div>' +
      '<div style="margin-top:14px">' + redditBox(guide) + '</div>' +
      '<div class="cr-h">Go deeper</div><div class="cr-grid">' +
      [['roles', 'Roles', 'Trader, researcher, developer, and what to study.'], ['firms', 'Firms', 'A directory of ' + ((await P.cached('/firms')).firms || []).length + ' firms, ranked and filterable.'],
        ['timeline', 'Timeline', 'Freshman to senior, plus open programs.'], ['interviews', 'Interviews', 'Rounds, topics, and where to practice.'], ['offer', 'Once you get the offer', 'Delta officer advice: what to study and practice before day one.']]
        .map(([k, t, d]) => '<a class="card cr-link" href="#/careers/' + k + '"><b>' + t + '</b><span class="muted small">' + esc(d) + '</span><span class="go">Open →</span></a>').join('') + '</div>' +
      glossHtml() + '<p class="muted small" style="margin-top:22px">' + esc(land.summary || '') + ' Updated ' + esc(guide.updated || '') + '.</p>';
    glossify(body);
    const count = () => { const n = $$('#crchk input:checked').length; $('#crcnt').textContent = n + ' of ' + $$('#crchk input').length + ' done'; };
    count();
    $('#crchk').onchange = () => { localStorage.setItem('prep_careers_check', JSON.stringify($$('#crchk input').filter((x) => x.checked).map((x) => +x.dataset.i))); count(); };
  });

  // ---------------------------------------------------------------- roles
  P.route('/careers/roles', async (app) => {
    const [guide] = await load('/guide');
    const body = shell(app, 'roles', 'Roles', 'Three main jobs, and what to study. Descriptions are Delta officer (practitioner) advice plus what public sources add.');
    const d = (guide.derived || {}).roles || { cards: [] };
    const main = d.cards.slice(0, 3), extra = d.cards.slice(3);
    const major = sec(guide, 'major');
    body.innerHTML = '<div class="cr-grid c3">' + main.map((r) => '<div class="card cr-role"><div class="code">' + esc(r.code) + '</div><h3>' + esc(r.name) + '</h3><div class="cr-md" style="font-size:14px">' + md(cap(r.markdown)) + '</div></div>').join('') + '</div>' +
      extra.map((r) => '<p class="muted small" style="margin-top:14px"><b>' + esc(r.code) + '</b>: ' + md(cap(r.markdown)).replace(/^<p>|<\/p>\s*$/g, '') + '</p>').join('') +
      (d.recruiting_markdown ? '<div class="cr-card card soft" style="margin-top:14px"><h3>Recruiting differences</h3><div class="cr-md small">' + md(cap(d.recruiting_markdown)) + '</div></div>' : '') +
      '<div class="cr-h">' + esc(major.title || 'What to study') + '</div>' +
      '<div class="card cr-card"><div class="row" style="margin-bottom:6px"><span class="chip">Practitioner advice</span><span class="muted small">' + esc(major.summary) + '</span></div><div class="cr-md">' + md(major.body_markdown) + '</div></div>';
    glossify(body);
  });

  // ---------------------------------------------------------------- firms: directory
  const fs = { sort: 'prestige', kind: '', tier: '', q: '', all: true };
  let typesOpen = null;

  P.route('/careers/firms', async (app) => {
    const [fd, td] = await load('/firms', '/firm-types');
    const firms = fd.firms || [];
    const body = shell(app, 'firms', 'Firms', 'Who hires, what they do, and where. Ranking is community opinion; sources disagree.');
    body.innerHTML = '<div class="muted small cr-swipe">Swipe sideways to see more firm types, tap one to expand it.</div><div class="cr-strip" id="crtypes">' + (td.types || []).map((t) => '<button type="button" class="cr-type card' + (typesOpen === t.id ? ' open' : '') + '" data-id="' + esc(t.id) + '"><b>' + esc(t.name) + '</b><span class="ex">' + esc(t.explanation) + '</span>' +
      '<span class="more"><i>Hiring, pay, culture.</i> ' + esc(t.hiring_pay_culture) + '<br><i>Work-life.</i> ' + esc(t.work_life_balance) + '<br><i>Typical day.</i> ' + esc(t.typical_day) + '</span></button>').join('') + '</div>' +
      '<div class="cr-bar"><input type="search" id="crq" placeholder="Search firm, role, city" value="' + esc(fs.q) + '" aria-label="Search firms">' +
      '<div class="seg" id="crsort" role="group" aria-label="Sort">' + [['prestige', 'Prestige'], ['location', 'Location'], ['name', 'Name']].map(([k, l]) => '<button type="button" data-k="' + k + '">' + l + '</button>').join('') + '</div></div>' +
      '<div class="cr-bar2"><span class="chip btnlike" data-kind="">All types</span>' + KINDS.map(([k, l]) => '<span class="chip btnlike" data-kind="' + k + '">' + l + '</span>').join('') +
      '<select id="crtier" aria-label="Tier" style="height:30px;font-size:13px;margin-left:auto"><option value="">Any tier</option>' + [1, 2, 3, 4].map((n) => '<option value="' + n + '">Tier ' + n + ' ' + TIER[n] + '</option>').join('') + '</select></div>' +
      '<div class="cr-count"><span class="muted" id="crn"></span><button type="button" class="btn" id="crall" style="height:32px"></button></div><div id="crdir"></div>';
    const strip = $('#crtypes');
    const fade = () => strip.classList.toggle('fade-r', strip.scrollWidth > strip.clientWidth + strip.scrollLeft + 4);
    strip.addEventListener('scroll', fade, { passive: true }); setTimeout(fade, 60);
    strip.onclick = (e) => { const c = e.target.closest('.cr-type'); if (!c) return; const was = c.classList.contains('open'); $$('.cr-type', strip).forEach((x) => x.classList.remove('open')); if (!was) c.classList.add('open'); typesOpen = was ? null : c.dataset.id; setTimeout(fade, 20); };

    const hay = (f) => [f.name, f.category_label, f.what_they_do, (f.roles || []).join(' '), (f.offices || []).join(' ')].join(' ').toLowerCase();
    const card = (f) => {
      const hqc = f.hq; const others = f.cities.filter((c) => c !== hqc);
      const shown = others.slice(0, hqc ? 2 : 3);
      return '<a class="card cr-firm" href="#/careers/firms/' + esc(f.id) + '"><div class="nm"><b>' + esc(f.name) + '</b><span class="cr-badges">' + confMark(f) + tierBadge(f) + '</span></div>' +
        '<div class="chips"><span class="chip cat">' + esc(f.category_label) + '</span>' + (hqc ? '<span class="chip hq" title="Headquarters">HQ ' + esc(hqc) + '</span>' : '') + shown.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') +
        (others.length > shown.length ? '<span class="chip" title="' + esc(others.slice(shown.length).join(', ')) + '">+' + (others.length - shown.length) + '</span>' : '') + '</div>' +
        '<div class="desc">' + esc(f.what_they_do) + '</div></a>';
    };
    const group = (title, note, list) => '<div class="cr-gh"><h2>' + esc(title) + '</h2><span class="muted">' + esc(note) + '</span></div><div class="cr-firms">' + list.map(card).join('') + '</div>';
    const draw = () => {
      const q = fs.q.trim().toLowerCase();
      $$('#crsort button').forEach((b) => b.classList.toggle('on', b.dataset.k === fs.sort));
      $$('.cr-bar2 .chip').forEach((c) => c.classList.toggle('on', c.dataset.kind === fs.kind));
      $('#crtier').value = fs.tier;
      let list = firms.filter((f) => (!fs.kind || f.kind === fs.kind) && (!fs.tier || f.prestige_tier === +fs.tier) && (!q || hay(f).includes(q)));
      const limited = !fs.all && !fs.tier && !q;   // default: tiers 1 and 2; an explicit tier or a search looks at everything
      if (limited) list = list.filter((f) => f.prestige_tier <= 2);
      const total = firms.filter((f) => (!fs.kind || f.kind === fs.kind) && (!fs.tier || f.prestige_tier === +fs.tier) && (!q || hay(f).includes(q))).length;
      $('#crn').textContent = 'Showing ' + list.length + (limited ? ' of ' + total : '') + ' firms' + (limited ? ' (tiers 1 and 2)' : '');
      const all = $('#crall'); all.hidden = !!(fs.tier || q) || (!limited && !fs.all); all.textContent = fs.all ? 'Show tiers 1 and 2 only' : 'Show all firms';
      all.hidden = !!(fs.tier || q);
      if (!list.length) { $('#crdir').innerHTML = '<div class="cr-empty muted">No firms match. Clear the search or filters.</div>'; return; }
      list.sort(byPrestige);
      let html = '';
      if (fs.sort === 'name') {
        html = '<div class="cr-firms" style="margin-top:16px">' + list.slice().sort((a, b) => a.name.localeCompare(b.name)).map(card).join('') + '</div>';
      } else if (fs.sort === 'location') {
        const map = {}; list.forEach((f) => (f.cities.length ? f.cities : ['Other locations']).forEach((c) => { (map[c] = map[c] || []).push(f); }));
        const other = new Set(); const names = Object.keys(map).filter((c) => { if (c !== 'Other locations' && (CITY_FIRST.includes(c) || map[c].length >= 2)) return true; map[c].forEach((f) => other.add(f)); return false; });
        names.sort((a, b) => { const ia = CITY_FIRST.indexOf(a), ib = CITY_FIRST.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || map[b].length - map[a].length || a.localeCompare(b); });
        html = names.map((c) => group(c, map[c].length + (map[c].length === 1 ? ' firm' : ' firms'), map[c])).join('') +
          (other.size ? group('Other locations', other.size + (other.size === 1 ? ' firm' : ' firms') + ', one office city each', [...other].sort(byPrestige)) : '') +
          '<p class="muted small" style="margin-top:18px">A firm appears under each city where it has an office.</p>';
      } else {
        html = [1, 2, 3, 4].map((t) => ({ t, l: list.filter((f) => !f.is_bank && f.prestige_tier === t) })).filter((g) => g.l.length)
          .map((g) => group('Tier ' + g.t + ' · ' + TIER[g.t], g.l.length + (g.l.length === 1 ? ' firm' : ' firms'), g.l)).join('');
        const banks = list.filter((f) => f.is_bank);
        if (banks.length) html += group('Banks', 'Banks use their own tier scale (1 to 2 here)', banks);
      }
      $('#crdir').innerHTML = html;
    };
    $('#crq').oninput = (e) => { fs.q = e.target.value; draw(); };
    $('#crsort').onclick = (e) => { const b = e.target.closest('button'); if (b) { fs.sort = b.dataset.k; draw(); } };
    $('.cr-bar2').onclick = (e) => { const c = e.target.closest('.chip'); if (c) { fs.kind = c.dataset.kind; draw(); } };
    $('#crtier').onchange = (e) => { fs.tier = e.target.value; draw(); };
    $('#crall').onclick = () => { fs.all = !fs.all; draw(); };
    draw();
  });

  // ---------------------------------------------------------------- firms: detail
  P.route('/careers/firms/:id', async (app, a) => {
    const [fd, prog] = await load('/firms', '/programs');
    const f = (fd.firms || []).find((x) => x.id === a.id);
    if (!f) { app.innerHTML = '<div class="card" style="max-width:520px"><b>No such firm.</b><p class="muted">The link may have a typo.</p><a class="btn primary" href="#/careers/firms">Back to firms</a></div>'; return; }
    const picks = pickRows(prog).filter((r) => String(r.firm).toLowerCase() === f.name.toLowerCase());
    const srcs = (f.sources || []).map((s) => ({ url: urlOf(s) || s, note: '' }));
    const srcOnly = (f.sources_search_only || []).map((s) => ({ url: urlOf(s), note: String(s).replace(urlOf(s), '').replace(/[:\s]+$/, '').trim() })).filter((x) => x.url);
    const link = (u) => '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u.replace(/^https?:\/\/(www\.)?/, '')) + '</a>';
    app.innerHTML = '<a class="cr-back" href="#/careers/firms">← All firms</a>' +
      '<div class="cr-head"><div><h1>' + esc(f.name) + '</h1><div class="row"><span class="chip cat">' + esc(f.category_label) + '</span>' + tierBadge(f) + confMark(f) + '<span class="muted small">' + esc(TIER[f.prestige_tier]) + ' · confidence ' + esc(f.prestige_confidence) + '</span></div></div>' +
      '<div class="cr-actions"><a class="btn primary" href="' + esc(f.website) + '" target="_blank" rel="noopener noreferrer">Visit website ↗</a><a class="btn" href="' + esc(f.careers_url) + '" target="_blank" rel="noopener noreferrer">Careers page ↗</a></div></div>' +
      '<div class="cr-facts"><div><small>Founded</small>' + val(f.founded) + '</div><div><small>' + (f.is_bank || f.list === 'funds' ? 'Size' : 'Headcount') + '</small>' + val(f.approx_headcount) + '</div><div><small>Offices</small>' + f.cities.length + (f.cities.length === 1 ? ' city' : ' cities') + '</div></div>' +
      '<div class="cr-sec"><h3>What they do</h3>' + para(f.what_they_do) + '</div>' +
      '<div class="cr-two"><div class="cr-sec"><h3>Culture</h3>' + para(f.culture) + '</div>' +
      '<div class="cr-sec"><h3>Roles</h3>' + ((f.roles || []).length ? '<div class="row" style="gap:6px">' + f.roles.map((r) => '<span class="chip">' + esc(r) + '</span>').join('') + '</div>' : para(null)) + '</div></div>' +
      '<div class="cr-sec"><h3>Offices</h3><div class="row" style="gap:6px">' + (f.offices || []).map((o) => '<span class="chip">' + esc(o) + '</span>').join('') + '</div></div>' +
      '<div class="cr-sec"><h3>Internships and early programs</h3>' +
      picks.map((r) => '<div class="cr-callout" style="margin-bottom:10px"><b>' + esc(r.program) + '</b><span class="top-pick" title="Delta officer pick">Top pick</span>' + (r.pick_note ? '<div class="muted small">' + esc(r.pick_note) + '</div>' : '') +
        '<div class="row">' + (r.link ? '<a class="btn" href="' + esc(r.link) + '" target="_blank" rel="noopener">Program page ↗</a>' : '') + '<a class="btn ghost" href="#/careers/timeline">All programs</a></div></div>').join('') +
      para(f.internship_notes) + '</div>' +
      '<div class="cr-sec"><h3>Interview notes</h3>' + para(f.interview_notes) + '</div>' +
      (f.compensation_note ? '<div class="cr-sec"><h3>Compensation</h3>' + para(f.compensation_note) + '</div>' : '') +
      '<div class="cr-sec"><h3>Prestige</h3><div class="cr-prest">' + tierBadge(f) + confMark(f) + '<span class="muted">Ranking is community opinion; sources disagree.</span></div>' +
      '<details class="cr-d"><summary>Basis for this ranking</summary><div>' + val(f.prestige_basis) + '</div></details></div>' +
      '<div class="cr-sec"><h3>Sources</h3>' + (srcs.length ? '<ul class="cr-sources">' + srcs.map((s) => '<li>' + (/^https?:/.test(s.url) ? link(s.url) : esc(s.url)) + '</li>').join('') + '</ul>' : '<p>' + NV + '</p>') +
      (srcOnly.length ? '<details class="cr-d"><summary>Seen in search results only (' + srcOnly.length + ')</summary><div><ul class="cr-sources">' + srcOnly.map((s) => '<li>' + link(s.url) + '</li>').join('') + '</ul><p class="small">These pages only appeared in search results and were not opened, so treat them as hints.</p></div></details>' : '') + '</div>';
    glossify(app);
  });

  // ---------------------------------------------------------------- timeline
  // ---- competitions (a section of the Timeline page; data from /api/competitions)
  const nvText = (s) => esc(s).replace(/Not verified/g, '<span class="nv">Not verified</span>');
  const EARLY = { yes: ['Open to first-years and sophomores', 'ok'], likely: ['No class-year limit listed', 'ok'], only: ['Freshmen and sophomores only', 'ok'], not_verified: ['Class year Not verified', ''] };
  const compState = { early: false };
  function compCard(c) {
    const [lab, cls] = EARLY[c.early_years] || EARLY.not_verified;
    const row = (k, v) => '<div class="cmp-r"><small>' + k + '</small><div>' + nvText(v) + '</div></div>';
    return '<article class="card cmp' + (c.featured ? ' feat' : '') + '" id="comp-' + esc(c.id) + '" data-early="' + (c.early_years === 'not_verified' ? 0 : 1) + '">' +
      '<div class="cmp-h"><h3>' + esc(c.name) + '</h3>' + (c.featured ? '<span class="top-pick">Top pick</span>' : '') + '</div>' +
      '<div class="muted small">' + esc(c.host) + '</div>' +
      (c.featured && c.top_pick_note ? '<div class="pick-note small">' + nvText(c.top_pick_note) + '</div>' : '') +
      '<div class="chips" style="margin:8px 0"><span class="chip cmp-e ' + cls + '" title="' + esc(c.early_years_note) + '">' + lab + '</span></div>' +
      '<p class="cmp-sum">' + nvText(c.summary) + '</p>' +
      '<div class="cmp-facts">' + row('Who can enter', c.who_can_enter) + row('Team size', c.team_size) + row('When', c.timing) + row('Prizes', c.prizes) + '</div>' +
      '<details class="cr-d"><summary>Recruiting, prep tips and sources</summary><div class="cmp-facts" style="margin-top:10px">' + row('How recruiters use it', c.recruiting) + row('Prep and format', c.tips) + row('Difficulty', c.difficulty) +
      '<div class="cmp-r"><small>Checked</small><div>' + nvText(c.verified) + '</div></div></div></details>' +
      '<div class="cmp-go"><a class="btn' + (c.featured ? ' primary' : '') + '" href="' + esc(c.link) + '" target="_blank" rel="noopener noreferrer">' + esc(c.link_label || 'Official page') + ' ↗</a></div></article>';
  }
  function compSection(cd) {
    const comps = cd.competitions || [];
    if (!comps.length) return '';
    const feat = comps.filter((c) => c.featured);
    return '<div class="cr-h" id="competitions">Competitions</div>' +
      '<div class="card cr-card cmp-intro"><h3>Enter a competition in your first two years</h3>' +
      '<p class="muted" style="margin:0 0 12px;max-width:68ch">' + esc('Trading, poker and algorithm competitions are one of the best ways to learn this field, and Delta officers say having one on your resume gets interviews.') + '</p>' +
      '<div class="cr-grid c4">' + (cd.intro || []).map((x) => '<div><b>' + esc(x.title) + '</b><div class="muted small">' + esc(x.text) + '</div></div>').join('') + '</div></div>' +
      '<div class="cr-bar2" style="margin-top:14px"><span class="chip btnlike" id="cmp-filter" role="button" tabindex="0" aria-pressed="false">Only show ones open to first-years and sophomores</span></div>' +
      '<div class="cr-gh"><h2>Top picks</h2><span class="muted">Start here</span></div><div class="cr-grid c2">' + feat.map(compCard).join('') + '</div>' +
      (cd.groups || []).map((g) => { const l = comps.filter((c) => !c.featured && c.group === g.id); return l.length ? '<div class="cr-gh"><h2>' + esc(g.title) + '</h2><span class="muted">' + esc(g.blurb) + '</span></div><div class="cr-grid c2">' + l.map(compCard).join('') + '</div>' : ''; }).join('') +
      '<p class="muted small" style="margin-top:16px;max-width:76ch">' + esc(cd.note || '') + ' Updated ' + esc(cd.updated || '') + '.</p>';
  }
  const renderTimeline = async (app, toComps) => {
    const [guide, prog, cd] = await load('/guide', '/programs', '/competitions');
    const body = shell(app, 'timeline', 'Timeline', 'What to do each year, when applications open, and which programs are open now. Dates move every year: check the firm page.');
    const t = (guide.derived || {}).timeline || { stages: [] };
    const resume = sec(guide, 'resume');
    const picks = pickRows(prog);
    const isPick = (p) => picks.some((r) => String(r.firm).toLowerCase() === String(p.firm).toLowerCase() && String(p.program).toLowerCase().startsWith(String(r.program).replace(/\s*\d{4}.*$/, '').toLowerCase()));
    // the programs table is the single list; eligibility and window notes from the guide fold into each row's Details
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    (guide.programs || []).forEach((p) => {
      const row = (prog.rows || []).find((r) => norm(r.firm).split(' ')[0] === norm(p.firm).split(' ')[0] && (norm(r.program).startsWith(norm(p.program).slice(0, 14)) || norm(p.program).startsWith(norm(r.program).slice(0, 14))));
      if (row) row._guide = { eligibility: p.eligibility, window: p.window, note: p.note, verified: p.verified };
    });
    body.innerHTML = '<div class="cr-md small muted" style="max-width:76ch">' + md(t.intro_markdown) + '</div>' +
      '<div class="cr-steps" style="margin-top:16px">' + t.stages.map((s, i) => '<div class="card cr-step cr-md"><h3><span class="n">' + (i + 1) + '</span>' + esc(s.title) + '</h3>' + md(s.markdown) + (i < 2 && (cd.competitions || []).length ? '<a class="chip btnlike cmp-jump" href="#/careers/timeline/competitions">Competitions ↓</a>' : '') + '</div>').join('') + '</div>' +
      (t.caveat_markdown ? '<p class="muted small" style="margin-top:12px"><b>Caveat.</b> ' + md(cap(String(t.caveat_markdown).trim())).replace(/^<p>|<\/p>\s*$/g, '') + '</p>' : '') +
      compSection(cd) +
      '<div class="cr-h">' + esc(resume.title) + '</div><div class="card cr-card"><div class="row" style="margin-bottom:6px"><span class="chip">Practitioner advice</span><span class="muted small">' + esc(resume.summary) + '</span></div>' +
      '<details class="cr-d"><summary>Read the full note: SWE internships, the 3-year graduation tactic and its caveats</summary><div class="cr-md" style="font-size:14px;color:var(--ink)">' + md(resume.body_markdown) + '</div></details></div>' +
      '<div class="cr-h">Open opportunities</div><div id="cropp"></div>' +
      '';
    const box = $('#cropp', body);
    if (P.renderOpportunities) await P.renderOpportunities(box, true); else box.innerHTML = '<p class="muted">Opportunities are not available.</p>';
    const flt = $('#cmp-filter', body);
    if (flt) {
      const apply = () => { flt.classList.toggle('on', compState.early); flt.setAttribute('aria-pressed', compState.early); $$('.cmp', body).forEach((c) => { c.hidden = compState.early && c.dataset.early !== '1'; }); };
      flt.onclick = () => { compState.early = !compState.early; apply(); };
      flt.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flt.click(); } };
      apply();
    }
    glossify(body);
    if (toComps) { const el = document.getElementById('competitions'); if (el) el.scrollIntoView(); }
  };
  P.route('/careers/timeline', (app) => renderTimeline(app, false));
  P.route('/careers/timeline/competitions', (app) => renderTimeline(app, true));

  // ---------------------------------------------------------------- interviews
  P.route('/careers/interviews', async (app) => {
    const [guide] = await load('/guide');
    const body = shell(app, 'interviews', 'Interviews', 'How the process works and what it tests. Practice advice is from Delta officers unless a source is named.');
    const d = guide.derived || {}; const b = d.interview_blocks || {}; const tp = d.interview_topics || {};
    const pick = (pre) => b[Object.keys(b).find((k) => k.startsWith(pre))] || '';
    const topic = (title, text) => '<div class="card cr-card cr-topic"><h3>' + title + '</h3><div class="cr-md small">' + md(String(text || '').replace(/^\*\*[^*]+\*\*[.:]?\s*/, '')) + '</div></div>';
    const threads = guide.reddit_threads || [];
    const site = [['#/questions', 'Practice questions'], ['/prep/zetamac', 'Arithmetic game (Zetamac style)'], ['#/oa', 'Assessments'], ['#/games', 'Games'], ['#/resources', 'Resources and books']];
    body.innerHTML = '<div class="cr-grid c2"><div class="card cr-card"><h3>Typical rounds</h3><div class="cr-md small">' + md(pick('Typical shape')) + '</div></div>' +
      '<div class="card cr-card"><h3>What each stage tests</h3><div class="cr-md small">' + md(pick('What each stage tests')) + '</div></div></div>' +
      '<div class="cr-h">What the questions are like</div><div class="cr-grid c2">' +
      topic('Probability and statistics', tp.probability) + topic('Mental math', tp.mental) + topic('Options and trading', tp.options) + topic('LeetCode', tp.leetcode) + '</div>' +
      '<div class="cr-disagree"><span class="chip">Delta officer advice</span> Delta officers suggest scoring in the 60s or better on the default Zetamac settings. This is their rule of thumb, not a published source, and one blog says 75 or more. Neither is a firm requirement.</div>' +
      '<div class="cr-h">Practice on this site</div><div class="cr-site">' + site.map(([u, l]) => '<a class="btn" href="' + u + '">' + l + '</a>').join('') + '</div>' +
      '<div class="cr-h">Firm examples</div><div class="card cr-card"><div class="cr-md small">' + md(pick('Firm examples')) + '</div>' +
      '</div><div class="cr-h">Honest limits</div><div class="card cr-card"><ul class="cr-md small" style="margin:0;padding-left:20px">' + String(pick('Honest limit') || '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => '<li>' + md(cap(t)).replace(/^<p>|<\/p>\s*$/g, '') + '</li>').join('') + '</ul></div>' +
      '<div class="cr-h">Reddit and forums</div><p class="muted small" style="margin:0">How to search Reddit for your firm, and the Delta GroupMe, are covered on <a href="#/careers">Start here</a>.</p>' +
      '<div style="margin-top:12px">' + (threads.length ? '<div class="grid" style="gap:8px">' + threads.map((x) => '<a class="cr-thread" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer"><b>' + esc(x.title) + '</b>' + (x.subreddit ? ' <span class="chip">' + esc(x.subreddit) + '</span>' : '') + (x.note || x.summary ? '<div class="muted small">' + esc(x.note || x.summary) + '</div>' : '') + '</a>').join('') + '</div>' :
        '<p class="muted small">No threads verified yet. We have not listed any example threads, so search for your firm and year yourself. Verified threads will appear here once someone has opened and checked them.</p>') + '</div>' + glossHtml();
    glossify(body);
  });

  // ---------------------------------------------------------------- once you get the offer
  P.route('/careers/offer', async (app) => {
    const [guide] = await load('/guide');
    const o = sec(guide, 'offer');
    const body = shell(app, 'offer', o.title || 'Once you get the offer', 'Delta officer advice for the time between the offer and day one.');
    const steps = guide.offer_checklist || [];
    body.innerHTML = '<div class="cr-grid c2" style="align-items:start"><div class="card cr-card"><div class="row" style="margin-bottom:6px"><span class="chip">Delta officer advice</span><span class="muted small">Practitioner advice, not a published statistic.</span></div><div class="cr-md">' + md(o.body_markdown) + '</div></div>' +
      '<div class="card cr-card"><h3>Before day one</h3><ol class="cr-md" style="margin:.4em 0 0">' + steps.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ol>' +
      '<div class="cr-site" style="margin-top:14px"><a class="btn primary" href="#/games">Games</a><a class="btn" href="#/questions?view=options">Options questions</a></div></div></div>' + glossHtml();
    glossify(body);
  });

  // ---------------------------------------------------------------- nav highlight (Careers tab)
  const baseSetTab = P.setTab;
  P.setTab = function (path) {
    baseSetTab(path);
    if (path.split('/')[1] === 'careers') P.$$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === 'careers'));
  };
})();
