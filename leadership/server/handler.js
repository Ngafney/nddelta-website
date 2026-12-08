/**
 * The board application's API (nddelta.com/leadership), mounted by api/leadership/router.mjs
 * on Vercel and by leadership/serve.js locally.
 *
 * One record per applicant. The server hands out one question at a time, keeps the clock,
 * and never sends an answer to the page. An email can start once.
 */

import crypto from "node:crypto";
import * as kv from "./kv.js";
import { QUESTIONS, REAL, GRADED, TOTAL_SECONDS, GAP_MS, OVER_MS, ROLES, gapOf, makeParams } from "./questions.js";

const ADMIN_PASSWORD = process.env.LEADERSHIP_ADMIN_PASSWORD || process.env.TRADE_ADMIN_PASSWORD || "123";
const NET_MS = 6000; // network time allowed past the overtime before an answer counts as late
const STALL_MS = 45_000; // the longest the page can sit between questions (covers the 30 s explanation)
const MAX_BODY = 160_000;
const SCHOOLS = ["nd.edu", "hcc-nd.edu", "saintmarys.edu"]; // Notre Dame, Holy Cross, Saint Mary's
const INDEX = "lead:index";
const LOG = "lead:log"; // one timeline of everything that happens, newest first
const CLIENT_KINDS = ["error", "netfail", "offline", "leave", "whofail"]; // what the page itself may report
const VISITS = "lead:visits"; // who opened the page and how far they got before starting, newest first
const STAGES = ["open", "ready", "who"]; // opened the page, pressed "I'm ready", got past the name step
// People who may take the application again, to test it (SHA-256 of the email). Starting again
// deletes their earlier attempt. The page has no button for it: open it in a private window. LEADERSHIP_TESTERS can name more, as plain emails.
const TESTERS = new Set(["8e531899f504a4d996c22a52048e0f445f1fe63d71799238e0a7d060c056cbf4"]);
const isTester = (email) => TESTERS.has(sha(email)) || (process.env.LEADERSHIP_TESTERS ?? "").split(",").includes(email);
// SHA-256 of the key that reads the confirmation feed. The key itself is not in this repository.
const WATCH_HASH = "ae5d94b02478641c4361e13aa12bce228a6c35be4feb51c36d982a67e9e769e8";
function requireWatch(body, ip) {
  const given = crypto.createHash("sha256").update(String(body?.key ?? "")).digest("hex");
  if (safeEq(given, WATCH_HASH)) return;
  rateLimit(`watch:${ip}`, 20, 60_000, "Too many tries. Wait a minute.");
  throw http(401, "Wrong key.", "auth");
}
// Applications close Friday, December 18, 2026 at 11:59 PM, Notre Dame time (midnight Eastern going into the 19th).
const CLOSES = Date.parse(process.env.LEADERSHIP_CLOSES || "2026-12-19T05:00:00Z");
const attKey = (id) => `lead:att:${id}`;
const monKey = (id, i) => `lead:mon:${id}:${i}`;
const emailKey = (email) => `lead:email:${sha(email).slice(0, 32)}`;

class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code ?? null;
  }
}
const http = (status, message, code) => new ApiError(status, message, code);
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const rid = (n) => crypto.randomBytes(n).toString("hex");
const rnd = () => crypto.randomInt(0, 0x100000000) / 0x100000000;
const safeEq = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const buckets = new Map();
function rateLimit(key, max, windowMs, message = "Slow down a moment.") {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) throw http(429, message, "rate");
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 8000) buckets.clear();
}

/* ── the applicant's record ───────────────────────────────────────────── */

const str = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (x, lo, hi) => (Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : lo);

async function loadAttempt(body) {
  const id = body?.id;
  if (typeof id !== "string" || !/^[a-f0-9]{20}$/.test(id)) throw http(401, "Start the application first.", "auth");
  const att = await kv.getJSON(attKey(id));
  if (!att || !safeEq(body.tok, att.tok)) throw http(401, "Start the application first.", "auth");
  return att;
}

const numberOf = (i) => QUESTIONS.slice(0, i + 1).filter((q) => !q.step).length;

function questionView(att, now) {
  const q = QUESTIONS[att.cur];
  const limitMs = q.limit * 1000;
  return { i: att.cur, no: numberOf(att.cur), n: REAL.length, id: q.id, limitMs, overMs: q.step ? 0 : OVER_MS, leftMs: limitMs - (now - att.issuedAt), ...q.view(att.params, att) };
}

/**
 * Where the applicant is: finished, waiting out the gap before a question, or in a question.
 * The clock of a question starts when the page is first handed it, never before the gap is over,
 * and it starts anyway if the page stalls.
 */
function where(att, now) {
  if (att.doneAt) return { done: true };
  if (att.issuedAt == null) {
    if (now < att.readyAt - 250) return { gap: att.readyAt - now, no: numberOf(att.cur), n: REAL.length, step: !!QUESTIONS[att.cur].step };
    att.issuedAt = Math.min(now, att.readyAt + STALL_MS);
    att.dirty = true;
  }
  const q = QUESTIONS[att.cur];
  if (now - att.issuedAt > q.limit * 1000 + (q.step ? 0 : OVER_MS) + NET_MS) {
    record(att, null, null, now, "gone");
    return where(att, now);
  }
  return { question: questionView(att, now) };
}

const EVENT_KINDS = new Set(["hide", "show", "blur", "focus", "paste", "copy", "cut", "leave", "enter", "resize", "menu"]);
/** Keep only what we asked the page to record, at a size that can't bloat the record. */
function cleanMonitor(m, q) {
  const cap = q.limit * 1000 + 60_000;
  const ints = (a, max, per, hi) => {
    if (!Array.isArray(a)) return [];
    const out = a.slice(0, max * per).map((x) => num(x, 0, hi));
    return out.slice(0, out.length - (out.length % per));
  };
  const events = Array.isArray(m?.events)
    ? m.events
        .slice(0, 120)
        .filter((e) => e && EVENT_KINDS.has(e.k))
        .map((e) => ({ t: num(e.t, 0, cap), k: e.k, ...(Number.isFinite(e.n) ? { n: num(e.n, 0, 99999) } : {}) }))
    : [];
  const vals = Array.isArray(m?.vals)
    ? m.vals
        .slice(0, 160)
        .filter((v) => Array.isArray(v) && v.length === 2)
        .map(([t, v]) => [num(t, 0, cap), typeof v === "string" ? v.slice(0, 320) : q.clean(v)])
    : [];
  return {
    events,
    mouse: ints(m?.mouse, 900, 3, 65535), // [t/10, x, y] in page pixels
    clicks: ints(m?.clicks, 80, 3, 65535), // [t/10, x, y]
    scroll: ints(m?.scroll, 120, 2, 65535), // [t/10, y]
    vals, // what the answer looked like over time
    keys: num(m?.keys, 0, 9999),
    vw: num(m?.vw, 0, 10000),
    vh: num(m?.vh, 0, 10000),
  };
}

/** How often and how long they were off the page during one question. */
function awayOf(events, ms) {
  let since = null;
  let left = 0;
  let away = 0;
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    if (e.k === "hide" || e.k === "blur") {
      if (since == null) {
        since = e.t;
        left += 1;
      }
    } else if ((e.k === "show" || e.k === "focus") && since != null) {
      away += Math.max(0, e.t - since);
      since = null;
    }
  }
  if (since != null) away += Math.max(0, ms - since);
  return { left, away };
}

/** Close the current step. The monitor data is parked on att.mon for the caller to store beside the record. */
function record(att, value, monitor, now, how) {
  const q = QUESTIONS[att.cur];
  const limitMs = q.limit * 1000;
  const ms = Math.max(0, now - att.issuedAt);
  const late = !q.step && ms > limitMs + OVER_MS + NET_MS;
  const mon = cleanMonitor(monitor, q);
  const { left, away } = awayOf(mon.events, Math.min(ms, limitMs + OVER_MS + NET_MS));
  att.answers.push({
    q: q.id,
    value: late ? null : q.clean(value),
    typed: late ? q.clean(value) : undefined, // what arrived after everything ran out, kept for the host only
    ms,
    over: !q.step && ms > limitMs + 400, // needed the overtime
    late,
    how, // "sent" | "clock" (sent for them when the overtime ran out) | "gone" (they were not on the page)
    left,
    away,
    pastes: mon.events.filter((e) => e.k === "paste").length,
    keys: mon.keys,
  });
  (att.mon ??= []).push([att.cur, mon]);
  att.cur += 1;
  // steps that don't apply to this person are passed over
  while (att.cur < QUESTIONS.length && QUESTIONS[att.cur].when && !QUESTIONS[att.cur].when(att)) {
    att.answers.push({ q: QUESTIONS[att.cur].id, value: null, ms: 0, over: false, late: false, how: "skipped", left: 0, away: 0, pastes: 0, keys: 0 });
    att.cur += 1;
  }
  att.issuedAt = null;
  att.dirty = true;
  if (att.cur >= QUESTIONS.length) att.doneAt = now;
  else att.readyAt = now + gapOf(QUESTIONS[att.cur]);
}

async function save(att) {
  const mon = att.mon ?? [];
  delete att.mon;
  delete att.dirty;
  await Promise.all([kv.setJSON(attKey(att.id), att), ...mon.map(([i, m]) => kv.setJSON(monKey(att.id, i), m))]);
}

function summary(att, now) {
  const rows = att.answers.map((a, i) => {
    const q = QUESTIONS[i];
    const g = q.grade(att.params, a.value);
    return { i, id: q.id, step: !!q.step, label: q.label, limit: q.limit, ok: g.ok, shown: g.shown, key: g.key, typed: a.typed ?? null, ms: a.ms, over: a.over, late: a.late, how: a.how, left: a.left, away: a.away, pastes: a.pastes, keys: a.keys };
  });
  const real = rows.filter((r) => !r.step);
  const sum = (f) => real.reduce((s, r) => s + f(r), 0);
  return {
    id: att.id,
    name: att.name,
    email: att.email,
    role: ROLES[att.role] ?? "",
    startedAt: att.createdAt,
    doneAt: att.doneAt ?? null,
    confirmedAt: att.confirmedAt ?? null,
    stalled: !att.doneAt && now - (att.issuedAt ?? att.readyAt) > 120_000,
    answered: real.length,
    of: REAL.length,
    score: rows.filter((r) => r.ok === true).length,
    graded: GRADED,
    quizMs: rows.filter((r) => r.ok !== null).reduce((s, r) => s + r.ms, 0), // time spent on the graded questions
    left: sum((r) => r.left),
    awayMs: sum((r) => r.away),
    pastes: sum((r) => r.pastes),
    over: sum((r) => (r.over ? 1 : 0)),
    missed: sum((r) => (r.late || r.how === "gone" ? 1 : 0)),
    explains: att.explains ?? [],
    reloads: att.reloads ?? 0,
    device: att.device,
    ip: att.ip,
    ua: att.ua,
    screen: att.screen,
    by: Object.fromEntries(rows.map((r) => [r.id, r.shown])),
    rows,
  };
}

/* ── routes ───────────────────────────────────────────────────────────── */

function requireAdmin(body, ip) {
  if (safeEq(body?.password, ADMIN_PASSWORD)) return;
  rateLimit(`admin:${ip}`, 20, 60_000, "Too many wrong passwords. Wait a minute.");
  throw http(401, "Wrong password.", "auth");
}

async function allAttempts() {
  const ids = [...new Set((await kv.listAll(INDEX)).map((x) => x.id))];
  if (!ids.length) return [];
  const raws = await kv.mget(ids.map(attKey));
  return raws.filter(Boolean).map((r) => JSON.parse(r));
}

/** Adds a line to the activity log. The log must never break an application, so a failed write is swallowed. */
async function note(now, k, ip, x = {}) {
  try {
    await kv.pushCapped(LOG, { t: now, k, ip, ...x }, 8000);
  } catch {}
}

/** The newest log lines, with the applicant's name and email filled in where the line names an attempt. */
async function readLog(limit) {
  const rows = (await kv.listAll(LOG)).slice(0, Number.isInteger(limit) ? Math.max(1, Math.min(2000, limit)) : 300);
  const byId = new Map((await allAttempts()).map((a) => [a.id, a]));
  return rows.map((r) => (r.id && byId.has(r.id) ? { ...r, email: r.email ?? byId.get(r.id).email, name: r.name ?? byId.get(r.id).name } : r));
}

/** How many browsers reached each step. Browsers, not people: the same person on a phone and a laptop counts twice. */
async function funnel(attempts) {
  const v = await kv.listAll(VISITS);
  const uniq = (s) => new Set(v.filter((x) => x.s === s).map((x) => x.d)).size;
  return { views: v.filter((x) => x.s === "open").length, opened: uniq("open"), ready: uniq("ready"), named: uniq("who"), started: attempts.length, finished: attempts.filter((a) => a.doneAt).length, lastOpen: v.find((x) => x.s === "open")?.t ?? null };
}

export async function handle(method, route, body, meta = {}, nowArg) {
  const now = nowArg ?? Date.now();
  const ip = meta.ip ?? "anon";
  body = body && typeof body === "object" ? body : {};

  switch (`${method} ${route}`) {
    case "GET health":
      return { ok: true, app: "leadership", kv: kv.KV_MODE, persistent: kv.KV_PERSISTENT };

    case "GET info":
      return { questions: REAL.length, seconds: TOTAL_SECONDS, shortest: Math.min(...REAL.map((q) => q.limit)), gap: GAP_MS / 1000, closes: CLOSES, closed: now >= CLOSES }; // the overtime is not announced

    /** The page says how far a browser got before starting. Nothing here identifies a person. */
    case "POST visit": {
      rateLimit(`visit:${ip}`, 20, 60_000);
      const d = str(body.device, 40).replace(/[^a-z0-9]/gi, "");
      if (STAGES.includes(body.stage) && d.length >= 6) {
        await kv.pushCapped(VISITS, { t: now, d, s: body.stage }, 4000);
        await note(now, body.stage, ip, { d });
      }
      return { ok: true };
    }

    /** Things only the page can see: it was closed, a request failed, it hit an error. */
    case "POST log": {
      rateLimit(`log:${ip}`, 40, 60_000);
      if (CLIENT_KINDS.includes(body.kind))
        await note(now, body.kind, ip, {
          d: str(body.device, 40),
          id: typeof body.id === "string" && /^[a-f0-9]{20}$/.test(body.id) ? body.id : undefined,
          stage: str(body.stage, 16),
          no: Number.isInteger(body.no) ? body.no : undefined,
          msg: str(body.msg, 300),
          ago: num(body.ago, 0, 86_400_000) || undefined, // how long the page held this line before it could send it
        });
      return { ok: true };
    }

    case "POST start": {
      try {
        return await (async () => {
          rateLimit(`start:${ip}`, 40, 60_000, "Too many applications from this network. Wait a minute.");
          const name = str(body.name, 60);
          const email = str(body.email, 120).toLowerCase();
          if (now >= CLOSES) throw http(403, "Applications closed on December 18.", "closed");
          if (name.length < 2) throw http(400, "Enter your full name.", "name");
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw http(400, "Enter a real email address.", "email");
          if (email.includes("+")) throw http(400, "Use your plain school email address, without a + in it.", "email");
          if (!SCHOOLS.includes(email.split("@")[1])) throw http(400, "You need an nd.edu, hcc-nd.edu or saintmarys.edu email address to apply.", "school");
          if (!Object.hasOwn(ROLES, body.role)) throw http(400, "Pick the role you want.", "role");
          const id = rid(10);
          // a secret the page makes once and sends with every start, so a start whose reply got lost can be asked for again
          const nonce = typeof body.nonce === "string" && /^[a-f0-9]{32,64}$/.test(body.nonce) ? sha(body.nonce) : null;
          const eKey = emailKey(email);
          if (isTester(email)) {
            const old = await kv.get(emailKey(email));
            if (old) await kv.del(attKey(old), emailKey(email), `${emailKey(email)}:v`, ...QUESTIONS.map((_, i) => monKey(old, i)));
          }
          const att = {
            id,
            nonce,
            tok: rid(16),
            name,
            email,
            role: body.role,
            device: str(body.device, 40),
            screen: str(body.screen, 40),
            ua: str(meta.ua, 200),
            ip,
            createdAt: now,
            params: makeParams(rnd),
            cur: 0,
            readyAt: now + GAP_MS,
            issuedAt: null,
            answers: [],
            explains: [],
            reloads: 0,
          };
          // Saved before the email is claimed, so a failed write can never leave an email used up with no attempt behind it.
          await save(att);
          let claim = await kv.casSet(eKey, `${eKey}:v`, "", id, "1");
          if (!claim.ok) {
            const old = await kv.get(eKey);
            const prev = old ? await kv.getJSON(attKey(old)) : null;
            if (!prev) {
              // claimed with nothing behind it (a write failed part-way): free the email and claim it again
              await kv.del(eKey, `${eKey}:v`);
              claim = await kv.casSet(eKey, `${eKey}:v`, "", id, "1");
            } else if (nonce && prev.nonce === nonce) {
              // the same browser asking again because the first reply never reached it: hand back the attempt it already has
              await kv.del(attKey(id));
              if (!(await kv.listAll(INDEX)).some((x) => x.id === prev.id)) await kv.pushCapped(INDEX, { id: prev.id }, 5000);
              const out = where(prev, now);
              if (prev.dirty) await save(prev);
              await note(now, "start-again", ip, { id: prev.id, email, name, d: str(body.device, 40) });
              return { id: prev.id, tok: prev.tok, ...out };
            }
            if (!claim.ok) {
              await kv.del(attKey(id));
              throw http(409, "This email has already been used. Everyone gets one attempt.", "used");
            }
          }
          await kv.pushCapped(INDEX, { id }, 5000);
          await note(now, "start", ip, { id, email, name, d: att.device });
          return { id, tok: att.tok, ...where(att, now) };
        })();
      } catch (e) {
        await note(now, "start-refused", ip, { code: e.code ?? String(e.status ?? "error"), email: str(body.email, 120).toLowerCase(), name: str(body.name, 60), d: str(body.device, 40) });
        throw e;
      }
    }

    /** "What now?" Asked after every gap, and when the page is reloaded: no clock ever stops. */
    case "POST next": {
      const att = await loadAttempt(body);
      rateLimit(`next:${att.id}`, 120, 60_000);
      const was = !!att.doneAt;
      if (body.resume === true) await note(now, was ? "reopen-finished" : "resume", ip, { id: att.id, q: numberOf(Math.min(att.cur, QUESTIONS.length - 1)) });
      if (body.resume === true && !att.doneAt) {
        att.reloads = (att.reloads ?? 0) + 1;
        att.dirty = true;
      }
      const out = where(att, now);
      if (att.dirty) await save(att);
      if (!was && att.doneAt) await note(now, "finished", ip, { id: att.id });
      return out;
    }

    case "POST answer": {
      const att = await loadAttempt(body);
      rateLimit(`answer:${att.id}`, 120, 60_000);
      // not in a question, or a repeat of one already recorded (a double click, a retry): say where they are
      const was = !!att.doneAt;
      if (!att.doneAt && att.issuedAt != null && body.i === att.cur) record(att, body.value, body.monitor, now, body.clock === true ? "clock" : "sent");
      const out = where(att, now);
      if (att.dirty) await save(att);
      if (!was && att.doneAt) await note(now, "finished", ip, { id: att.id });
      return out;
    }

    /** They left the page and came back: what they say they were doing. */
    case "POST explain": {
      const att = await loadAttempt(body);
      rateLimit(`explain:${att.id}`, 30, 60_000);
      if ((att.explains ??= []).length < 12) {
        att.explains.push({ at: now, no: Number.isInteger(body.no) ? num(body.no, 0, REAL.length) : numberOf(Math.min(att.cur, QUESTIONS.length - 1)), awayMs: num(body.awayMs, 0, 3_600_000), times: num(body.times, 1, 999), text: str(body.text, 300) });
        await save(att);
      }
      return { ok: true };
    }

    /* ── host ── */

    case "POST admin/list": {
      requireAdmin(body, ip);
      const raw = await allAttempts();
      const all = raw.map((a) => summary(a, now)).sort((a, b) => b.startedAt - a.startedAt);
      const devices = new Map();
      for (const a of all) if (a.device) devices.set(a.device, (devices.get(a.device) ?? 0) + 1);
      for (const a of all) a.sharedDevice = (devices.get(a.device) ?? 0) > 1;
      return { applicants: all.map(({ rows, ...rest }) => rest), funnel: await funnel(raw), graded: GRADED, questions: QUESTIONS.filter((q) => q.id !== "review").map((q) => ({ id: q.id, label: q.label })) };
    }

    case "POST admin/log": {
      requireAdmin(body, ip);
      return { log: await readLog(body.limit) };
    }

    case "POST watch/log": {
      requireWatch(body, ip);
      return { log: await readLog(body.limit) };
    }

    // Finished applications that have not had their confirmation email yet: only what the email needs.
    case "POST watch": {
      requireWatch(body, ip);
      const every = await allAttempts();
      const waiting = every.filter((a) => a.doneAt && !a.confirmedAt).sort((a, b) => a.doneAt - b.doneAt);
      // who has started and where each one is, so the owner can be told without the host password
      const roster = every
        .map((a) => summary(a, now))
        .sort((a, b) => b.startedAt - a.startedAt)
        .map((a) => ({ name: String(a.name).replace(/[^\p{L}\p{N} .'-]/gu, "").slice(0, 60), email: a.email, role: a.role, startedAt: a.startedAt, doneAt: a.doneAt, stalled: a.stalled, answered: a.answered, of: a.of }));
      return { funnel: await funnel(every), roster, waiting: waiting.map((a) => ({ id: a.id, email: a.email, first: String(a.name).split(/\s+/)[0].replace(/[^\p{L}'-]/gu, "").slice(0, 24), name: String(a.name).replace(/[^\p{L}\p{N} .'-]/gu, "").slice(0, 60), role: ROLES[a.role] ?? "", doneAt: a.doneAt })) };
    }

    case "POST watch/ack": {
      requireWatch(body, ip);
      const att = await kv.getJSON(attKey(String(body.id ?? "").replace(/[^a-f0-9]/g, "")));
      if (!att || !att.doneAt) throw http(404, "No such finished application.");
      att.confirmedAt ??= now;
      await kv.setJSON(attKey(att.id), att);
      return { ok: true, confirmedAt: att.confirmedAt };
    }

    case "POST admin/detail": {
      requireAdmin(body, ip);
      const att = await kv.getJSON(attKey(String(body.id ?? "").replace(/[^a-f0-9]/g, "")));
      if (!att) throw http(404, "No such applicant.");
      const s = summary(att, now);
      const mons = s.rows.length ? await kv.mget(s.rows.map((r) => monKey(att.id, r.i))) : [];
      const seen = { ...att, answers: [] };
      s.rows.forEach((r, i) => {
        // the question exactly as they saw it, for the replay
        r.view = QUESTIONS[i].view(att.params, seen);
        seen.answers.push(att.answers[i]);
        r.mon = mons[i] ? JSON.parse(mons[i]) : cleanMonitor(null, QUESTIONS[i]);
      });
      return s;
    }

    /** Wipe one applicant so that email can start again. */
    case "POST admin/reset": {
      requireAdmin(body, ip);
      const att = await kv.getJSON(attKey(String(body.id ?? "").replace(/[^a-f0-9]/g, "")));
      if (!att) throw http(404, "No such applicant.");
      await kv.del(attKey(att.id), emailKey(att.email), `${emailKey(att.email)}:v`, ...QUESTIONS.map((_, i) => monKey(att.id, i)));
      return { ok: true };
    }

    default:
      throw http(404, "Not found.");
  }
}

export async function nodeHandler(req, res, route) {
  try {
    let body = {};
    if (req.method === "POST") {
      if (req.body !== undefined && req.body !== null) {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;
      } else {
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > MAX_BODY) throw http(413, "Request too large.");
          chunks.push(c);
        }
        const raw = Buffer.concat(chunks).toString("utf8");
        body = raw ? JSON.parse(raw) : {};
      }
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};
    if (JSON.stringify(body).length > MAX_BODY) throw http(413, "Request too large.");
    // Only a proxy we actually sit behind may say who the caller is; anyone can send these headers.
    const ip = (process.env.VERCEL ? req.headers["x-vercel-forwarded-for"] : null) || req.socket?.remoteAddress || "anon";
    const result = await handle(req.method, route, body, { ip: String(ip), ua: String(req.headers["user-agent"] ?? "") });
    res.statusCode = 200;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result));
  } catch (e) {
    const status = e instanceof SyntaxError ? 400 : e.status ?? 500;
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (status >= 500) console.error("[leadership api]", e);
    res.end(JSON.stringify({ error: status >= 500 && !(e instanceof ApiError) ? "Server error. Try again." : e.message ?? "Server error.", code: e.code ?? null }));
  }
}
