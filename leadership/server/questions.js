/**
 * The questions of the board application. The server owns them: the page is sent one question
 * at a time, never an answer, and each person's numbers are drawn when they start.
 */

const STRIKES = [120, 150, 180, 200, 220, 250, 300];
const GAPS = [10, 15, 20, 25, 30, 35, 40];
const PAYS = [2]; // everyone is paid $2 times the number they roll
const BOOK_MIDS = [50, 75, 100, 120, 200];
const BOOK_LOTS = [40, 60, 80, 100, 120, 150];
export const ROLES = {
  vp: "Vice President",
  recruiting: "Head of Recruiting",
  trading: "Head of Trading",
  tech: "Head of Technology",
};

const SOLVED = [
  "The Riemann hypothesis", // correct: always index 0 here, shuffled per person
  "The Yang–Mills mass gap", // retired, like Navier–Stokes below
  "The Hodge conjecture",
  "The Birch and Swinnerton-Dyer conjecture",
  "Navier–Stokes existence and smoothness", // retired: kept so attempts taken while it was a choice still display
  "P versus NP",
];
const SOLVED_LIVE = [0, 2, 3, 5]; // what new attempts are offered; never reorder SOLVED, stored attempts point into it
const MARKOV = [
  "A way to model a random process as moves between states, where the next move depends only on the current state",
  "A series of hedges in which each trade offsets the risk left by the one before it",
  "A ledger in which every block stores a fingerprint of the block before it",
  "A proof technique that links several inequalities to bound the chance of an extreme outcome",
];

const pick = (rnd, a) => a[Math.floor(rnd() * a.length)];
const other = (rnd, a, not) => pick(rnd, a.filter((x) => x !== not));
function shuffle(rnd, n) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function makeParams(rnd) {
  const callK = pick(rnd, STRIKES);
  const callGap = pick(rnd, GAPS);
  const putK = other(rnd, STRIKES, callK);
  const putGap = other(rnd, GAPS, callGap);
  return {
    callK,
    callS: callK + callGap,
    putK,
    putS: putK - putGap,
    pay: pick(rnd, PAYS),
    solved: shuffle(rnd, SOLVED_LIVE.length).map((k) => SOLVED_LIVE[k]),
    markov: shuffle(rnd, MARKOV.length),
    mid: pick(rnd, BOOK_MIDS),
    askQ: Array.from({ length: 26 }, () => pick(rnd, BOOK_LOTS)),
    bidQ: Array.from({ length: 5 }, () => pick(rnd, BOOK_LOTS)),
  };
}

const THEO = ["Below the midprice", "The midprice", "Above the midprice"];
/** A book in which nothing happens except someone lifting the ask, level after level (the page animates it). */
function bookView(p) {
  return {
    asks: p.askQ.map((n, i) => [p.mid + 1 + i, n]), // best ask first
    bids: p.bidQ.map((n, i) => [p.mid - 1 - i, n]), // best bid first
    firstMs: 1500,
    everyMs: 800,
  };
}

/** "$12.50", "12.5", "7/2" → a number, or null. */
export function toNumber(v) {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).replace(/[$,\s]/g, "");
  if (!s || s.length > 16) return null;
  const frac = s.match(/^(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  if (frac) return Number(frac[2]) ? Number(frac[1]) / Number(frac[2]) : null;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return Number(s);
}

const money = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}`;
const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "") || null;
const raw = (v) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, 16) : "") || null;
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const near = (v, want) => {
  const n = toNumber(v);
  return n != null && Math.abs(n - want) < 0.005;
};
const LEAD = ["No way", "Probably not", "Maybe", "Yes", "Absolutely"];
const COMMIT = ["Barely", "A little", "Solid", "Very", "All in"];

/**
 * Each question: id, seconds allowed, a short label for the host page,
 *   view(p, att)   what the page may see
 *   clean(v)       the stored answer, or null
 *   grade(p, v)    { ok: true | false | null (not graded), shown, key }
 *   step           not one of the numbered questions; when(att) says whether it is asked at all
 */
const SNACKS = ["Crumbl cookies", "Goldfish", "SkinnyPop", "Donuts", "Fruit snacks"];

export const QUESTIONS = [
  {
    id: "snack",
    limit: 15,
    label: "Best meeting snack",
    // an answer is the number of a listed snack, or the snack they typed under "Other"
    view: () => ({ type: "choice", options: SNACKS, other: 40, prompt: "What snack is best for meetings?" }),
    clean: (v) => (typeof v === "string" ? text(v, 40) : int(v, 0, SNACKS.length - 1)),
    grade: (p, v) => ({ ok: null, shown: v == null ? null : typeof v === "string" ? `Other: ${v}` : SNACKS[v], key: null }),
  },
  {
    id: "call",
    limit: 25,
    label: "Call option value",
    view: (p) => ({ type: "payoff", kind: "call", strike: p.callK, spot: p.callS, prompt: "It's expiry. How much is this call option worth?" }),
    clean: raw,
    grade: (p, v) => ({ ok: near(v, p.callS - p.callK), shown: v, key: `${money(p.callS - p.callK)} (strike ${money(p.callK)}, stock ${money(p.callS)})` }),
  },
  {
    id: "put",
    limit: 25,
    label: "Put option value",
    view: (p) => ({ type: "payoff", kind: "put", strike: p.putK, spot: p.putS, prompt: "It's expiry. How much is this put option worth?" }),
    clean: raw,
    grade: (p, v) => ({ ok: near(v, p.putK - p.putS), shown: v, key: `${money(p.putK - p.putS)} (strike ${money(p.putK)}, stock ${money(p.putS)})` }),
  },
  {
    id: "book",
    limit: 25,
    label: "Theo from the order book",
    view: (p) => ({ type: "book", ...bookView(p), options: THEO, prompt: "This is a live CRUDE order book. An extremely intelligent group of insider traders is trading aggressively in this market, and they are right. What is your theo?" }),
    clean: (v) => int(v, 0, 2),
    grade: (p, v) => ({ ok: v === 2, shown: v == null ? null : THEO[v], key: `${THEO[2]} (the insiders are lifting the ask)` }),
  },
  {
    id: "lead",
    limit: 13,
    label: "Can lead a full meeting",
    view: () => ({ type: "scale", labels: LEAD, prompt: "Do you have what it takes to lead a full Delta meeting? That means designing games and projects and learning the material well enough to teach it." }),
    clean: (v) => int(v, 1, 5),
    grade: (p, v) => ({ ok: null, shown: v ? `${v}/5 (${LEAD[v - 1]})` : null, key: null }),
  },
  {
    id: "commit",
    limit: 13,
    label: "How committed",
    view: () => ({ type: "scale", labels: COMMIT, prompt: "How committed can you be to Delta next semester?" }),
    clean: (v) => int(v, 1, 5),
    grade: (p, v) => ({ ok: null, shown: v ? `${v}/5 (${COMMIT[v - 1]})` : null, key: null }),
  },
  {
    id: "why",
    limit: 30,
    label: "Why the board",
    view: () => ({ type: "text", max: 240, prompt: "In one sentence, why do you honestly want to be on the board?" }),
    clean: (v) => text(v, 240),
    grade: (p, v) => ({ ok: null, shown: v, key: null }),
  },
  {
    id: "improve",
    limit: 30,
    label: "One improvement",
    view: () => ({ type: "text", max: 240, prompt: "What is one thing you would improve about Delta?" }),
    clean: (v) => text(v, 240),
    grade: (p, v) => ({ ok: null, shown: v, key: null }),
  },
  {
    id: "meetings",
    limit: 11,
    label: "Meetings attended",
    view: () => ({ type: "count", prompt: "How many Delta meetings do you think you've been to this semester?" }),
    clean: (v) => int(v, 0, 10),
    grade: (p, v) => ({ ok: null, shown: v == null ? null : v === 10 ? "10+" : String(v), key: null }),
  },
  {
    // only for people who said they came to fewer than five meetings
    id: "fewmeet",
    limit: 25,
    gap: 0,
    step: true,
    when: (att) => {
      const v = att.answers.find((a) => a.q === "meetings")?.value;
      return v != null && v < 5;
    },
    label: "Why so few meetings",
    view: () => ({ type: "text", max: 240, follow: true, prompt: "Why have you been to fewer than five meetings?" }),
    clean: (v) => text(v, 240),
    grade: (p, v) => ({ ok: null, shown: v, key: null }),
  },
  {
    id: "die",
    limit: 17,
    label: "Average of one die",
    view: (p) => ({ type: "number", pay: p.pay, prompt: `You roll a six-sided die and get paid $${p.pay} times the number you roll. What is the average payout?` }),
    clean: raw,
    grade: (p, v) => ({ ok: near(v, 3.5 * p.pay), shown: v, key: `${money(3.5 * p.pay)} ($${p.pay} times the roll)` }),
  },
  {
    id: "solved",
    limit: 13,
    label: "Recently solved problem",
    view: (p) => ({ type: "choice", options: p.solved.map((j) => SOLVED[j]), prompt: "Which of these problems was recently solved?" }),
    clean: (v) => int(v, 0, SOLVED.length - 1),
    grade: (p, v) => ({ ok: v != null && p.solved[v] === 0, shown: v == null ? null : SOLVED[p.solved[v]] ?? null, key: SOLVED[0] }),
  },
  {
    id: "markov",
    limit: 17,
    label: "What a Markov chain is",
    view: (p) => ({ type: "choice", options: p.markov.map((j) => MARKOV[j]), prompt: "What is a Markov chain?" }),
    clean: (v) => int(v, 0, MARKOV.length - 1),
    grade: (p, v) => ({ ok: v != null && p.markov[v] === 0, shown: v == null ? null : MARKOV[p.markov[v]], key: MARKOV[0] }),
  },
  {
    // not a question: ten seconds to look at what they got wrong (never the right answers)
    id: "review",
    limit: 10,
    gap: 0,
    step: true,
    label: "Review of wrong answers",
    view: (p, att) => ({
      type: "review",
      prompt: "You have 10 seconds to look at what you got wrong.",
      wrong: att.answers
        .map((a, i) => ({ a, q: QUESTIONS[i] }))
        .filter(({ a, q }) => q.grade(p, a.value).ok === false)
        .map(({ a, q }) => ({ label: q.label, shown: q.grade(p, a.value).shown })),
    }),
    clean: () => null,
    grade: () => ({ ok: null, shown: null, key: null }),
  },
  {
    id: "final",
    limit: 35,
    label: "Anything else",
    view: () => ({ type: "text", max: 320, prompt: "Explain why you got problems wrong, or complain about how ridiculous this application is and that you deserve the role. Or anything else." }),
    clean: (v) => text(v, 320),
    grade: (p, v) => ({ ok: null, shown: v, key: null }),
  },
];

export const GAP_MS = 5000; // the breather before each question
export const OVER_MS = 10_000; // unannounced overtime after a clock runs out, before the answer is sent for them
const P0 = makeParams(() => 0);
export const REAL = QUESTIONS.filter((q) => !q.step);
export const GRADED = QUESTIONS.filter((q) => q.grade(P0, null).ok !== null).length;
export const gapOf = (q) => q.gap ?? GAP_MS;
/** Everything, start to finish, if every clock is used in full (overtime not counted). */
export const TOTAL_SECONDS = Math.round(QUESTIONS.reduce((s, q) => s + q.limit * 1000 + gapOf(q), 0) / 1000);
