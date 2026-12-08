import React, { useCallback, useEffect, useRef, useState } from "react";
import { call, sleep } from "./api.js";
import { Logo, Die, Ring, Payoff, Icon } from "./Art.jsx";
import { QuestionView, blank } from "./Question.jsx";
import { makeRecorder } from "./recorder.js";

const KEY = "delta-lead";
const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
const write = (k, v) => {
  try {
    v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
function deviceId() {
  let d = read("delta-lead-device");
  if (!d) {
    d = Math.random().toString(36).slice(2) + Date.now().toString(36);
    write("delta-lead-device", d);
  }
  return d;
}
// A secret this browser keeps and sends with every start. If the reply to a start is lost, asking again
// with the same secret gets the same attempt back instead of "already used".
let memNonce = null;
function startNonce() {
  let n = read("delta-lead-start") || memNonce;
  if (typeof n !== "string" || !/^[a-f0-9]{32}$/.test(n)) {
    n = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    write("delta-lead-start", n);
  }
  memNonce = n;
  return n;
}
// What the page knows about itself, for the activity log on the host page.
const ctx = { stage: "boot", no: 0, id: null };
const QKEY = "delta-lead-logq";
const APPLICANT = !/\/admin\/?$/.test(location.pathname) && !new URLSearchParams(location.search).has("replay");
const post = (entry, keepalive) => fetch("/api/leadership/log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...entry, ago: Date.now() - entry.at }), keepalive });
/** Lines that could not be sent (no connection) wait in this browser and go out with the next one that works. */
function flush() {
  const q = read(QKEY);
  if (!Array.isArray(q) || !q.length) return;
  write(QKEY, null);
  for (const e of q) post(e).catch(() => {});
}
function logEvent(kind, msg = "", keepalive = false) {
  if (!APPLICANT) return;
  const entry = { kind, msg: String(msg).slice(0, 300), device: deviceId(), id: ctx.id, stage: ctx.stage, no: ctx.no, at: Date.now() };
  post(entry, keepalive)
    .then((r) => (r.ok ? flush() : Promise.reject()))
    .catch(() => write(QKEY, [...(read(QKEY) ?? []), entry].slice(-30)));
}
if (APPLICANT) {
  window.addEventListener("error", (e) => logEvent("error", `${e.message} @ ${String(e.filename).split("/").pop()}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => logEvent("error", `unhandled: ${e.reason?.message ?? e.reason}`));
  window.addEventListener("pagehide", () => logEvent("leave", "", true));
}
// Tells the server how far this browser got before starting, once per step per page load.
const tracked = new Set();
function track(stage) {
  if (tracked.has(stage)) return;
  tracked.add(stage);
  call("visit", { device: deviceId(), stage }).catch(() => {});
}
const ROLES = [
  ["vp", "Vice President", "Leads a meeting or two."],
  ["recruiting", "Head of Recruiting", "Finds open jobs and shares them with the club."],
  ["trading", "Head of Trading", "Designs games and projects."],
  ["tech", "Head of Technology", "Designs games and projects."],
];
const span = (s) => {
  const m = Math.floor(s / 60);
  const r = Math.round((s % 60) / 5) * 5;
  return `${m} minute${m === 1 ? "" : "s"}${r ? ` ${r} seconds` : ""}`;
};

export default function App() {
  const [stage, setStage] = useState("boot"); // boot | intro | who | confirm | gap | quiz | explain | done | offline
  const [cred, setCred] = useState(null);
  const [q, setQ] = useState(null);
  const [gap, setGap] = useState(null);
  const [away, setAway] = useState(null); // { ms, times }: a leave they still have to explain
  const [starred, setStarred] = useState(false);
  const [who, setWho] = useState({ name: "", email: "", role: "" });
  const [notice, setNotice] = useState("");
  const [info, setInfo] = useState({ questions: 13, seconds: 369, shortest: 11, gap: 5 });
  const rec = useRef(null);
  const live = useRef({ away: null, held: null, cred: null, no: 0 });

  useEffect(() => {
    rec.current = makeRecorder((ms) => {
      const a = live.current.away;
      live.current.away = { ms: (a?.ms ?? 0) + ms, times: (a?.times ?? 0) + 1 };
      setAway(live.current.away);
      setStarred(true);
    });
    return () => rec.current.stop();
  }, []);

  /** Show whatever the server says is next. */
  const route = useCallback((r) => {
    if (r.done) return setStage("done");
    if (r.question) {
      live.current.no = r.question.no;
      ctx.no = r.question.no;
      rec.current.begin();
      setQ(r.question);
      return setStage("quiz");
    }
    setGap({ ms: r.gap, no: r.no, n: r.n, key: Math.random() });
    setStage("gap");
  }, []);

  /** A boundary between questions: if they left the page, they explain before anything else. */
  const boundary = useCallback(
    (r) => {
      if (r.lost) {
        write(KEY, null);
        return setStage("intro");
      }
      rec.current.arm();
      if (live.current.away && !r.question) {
        live.current.held = r;
        return setStage("explain");
      }
      route(r);
    },
    [route]
  );

  const ask = useCallback(
    async (extra) => {
      for (let tries = 0; ; tries++) {
        try {
          return boundary(await call("next", { ...live.current.cred, ...extra }));
        } catch (e) {
          if (e.status === 401) return boundary({ lost: true });
          logEvent("netfail", `next, try ${tries + 1}: ${e.status ?? "no connection"}`);
          if (tries >= 3) return setStage("offline");
          await sleep(600 * (tries + 1));
        }
      }
    },
    [boundary]
  );

  const boot = useCallback(() => {
    const c = read(KEY);
    call("info", null, "GET").then(setInfo, () => {});
    track("open");
    flush();
    if (!c?.id) return setStage("intro");
    live.current.cred = c;
    setCred(c);
    setStage("boot");
    ask({ resume: true });
  }, [ask]);
  useEffect(boot, [boot]);
  useEffect(() => {
    ctx.stage = stage;
    ctx.id = cred?.id ?? null;
    if (stage === "offline") logEvent("offline");
  }, [stage, cred]);

  const gapOver = useCallback(() => {
    if (live.current.away) {
      live.current.held = { gap: 3000, no: gap?.no, n: gap?.n };
      return setStage("explain");
    }
    ask();
  }, [ask, gap]);

  const explained = useCallback(
    (text) => {
      const a = live.current.away;
      const held = live.current.held ?? { gap: 3000 };
      live.current.away = null;
      live.current.held = null;
      setAway(null);
      call("explain", { ...live.current.cred, text, awayMs: a?.ms ?? 0, times: a?.times ?? 1, no: live.current.no }).catch(() => {});
      route(held.done ? held : { ...held, gap: 3000 });
    },
    [route]
  );

  const begun = (c, r) => {
    write(KEY, c);
    live.current.cred = c;
    setCred(c);
    route(r);
  };

  const inside = stage === "gap" || stage === "quiz" || stage === "explain";
  return (
    <div className="app">
      <div className="glow" aria-hidden="true" />
      <header className="top">
        <Logo />
        <span className="brand">Delta</span>
        <span className="where">Board application</span>
        {starred && inside && (
          <span className="star" title="You left the page. It is noted on your application.">
            * left the page
          </span>
        )}
        {inside && (q || gap) && (
          <span className="dots" aria-hidden="true">
            {Array.from({ length: (stage === "gap" ? gap?.n : q?.n) ?? info.questions }, (_, i) => {
              const no = stage === "gap" ? gap?.no : q?.no;
              return <i key={i} className={i + 1 < no ? "past" : i + 1 === no ? "now" : ""} />;
            })}
          </span>
        )}
      </header>
      {stage === "quiz" && away && (
        <div className="caught" role="alert">
          You left the page for {(away.ms / 1000).toFixed(1)} seconds. You'll have to explain after this question.
        </div>
      )}
      <main>
        {stage === "boot" && <p className="center dim">Loading…</p>}
        {stage === "offline" && (
          <div className="card narrow center">
            <h2>No connection</h2>
            <p className="dim">The timer is still running. Reconnect to keep going.</p>
            <button className="go" onClick={boot}>
              Try again
            </button>
          </div>
        )}
        {stage === "intro" && <Intro info={info} notice={notice} onReady={() => (track("ready"), setNotice(""), setStage("who"))} />}
        {stage === "who" && (
          <Who
            who={who}
            setWho={setWho}
            onNext={() => (track("who"), setStage("confirm"))}
            onBack={() => setStage("intro")}
            onFail={(why) => {
              logEvent("whofail", `${why} | typed: ${who.email}`);
              setNotice(why);
              setWho({ name: "", email: "", role: "" });
              setStage("intro");
              window.scrollTo(0, 0);
            }}
          />
        )}
        {stage === "confirm" && <Confirm info={info} who={who} onBegun={begun} onBack={() => setStage("who")} />}
        {stage === "gap" && gap && <Gap key={gap.key} gap={gap} onOver={gapOver} />}
        {stage === "quiz" && q && <Quiz key={q.i} q={q} cred={cred} rec={rec} onAnswered={boundary} />}
        {stage === "explain" && <Explain away={away} onDone={explained} />}
        {stage === "done" && <Done />}
      </main>
    </div>
  );
}

function Intro({ info, notice, onReady }) {
  return (
    <div className="intro">
      {notice && (
        <div className="failed" role="alert">
          {notice}
        </div>
      )}
      <section className="hero">
        <div className="hero-copy">
          <h1>Delta board application</h1>
          <p className="lede">
            {info.questions} questions, about {Math.round(info.seconds / 60)} minutes. You only get one attempt, so read this page before you start.
          </p>
          <p className="deadline">
            {info.closed ? (
              <b>Applications closed on December 18.</b>
            ) : (
              <>
                <b>Applications close Friday, December 18 at 11:59 PM.</b> Apply earlier for a better chance.
              </>
            )}
          </p>
          <button className="go big" onClick={onReady} disabled={info.closed}>
            I'm ready
          </button>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-card">
            <div className="art-head">
              <span>Example</span>
              <Ring left={14000} total={20000} />
            </div>
            <Payoff kind="call" strike={100} spot={130} quiet />
          </div>
          <div className="art-dice">
            <Die n={5} size={62} />
            <Die n={2} size={46} />
          </div>
        </div>
      </section>
      <section className="rules">
        <article>
          {Icon.clock}
          <h3>Every question is timed</h3>
          <p>
            Each question has its own timer, and some are only {info.shortest} seconds. When time runs out, whatever you have gets submitted. You get {info.gap} seconds between questions and you can't go back. You get bonus points for being faster.
          </p>
        </article>
        <article>
          {Icon.eye}
          <h3>We record everything</h3>
          <p>We record your mouse, your clicks, what you type and paste, and any time you leave the page or switch tabs or windows. We watch the replay afterward. If you leave, your application gets an asterisk and you'll have to explain what you were doing.</p>
        </article>
        <article>
          {Icon.one}
          <h3>One attempt, no AI</h3>
          <p>Your attempt is tied to your email. Everyone gets different numbers, so an answer from a friend or from AI won't match yours. Reloading or closing the page doesn't stop the timer.</p>
        </article>
      </section>
      <section className="before">
        <h2>Before you start</h2>
        <ul>
          <li>Think about why you want to be on the board.</li>
          <li>Think of one thing you would improve about Delta.</li>
        </ul>
        <p className="dim">Make sure you're somewhere quiet with a good connection.</p>
        <button className="go" onClick={onReady} disabled={info.closed}>
          I'm ready
        </button>
      </section>
    </div>
  );
}

const SCHOOLS = ["nd.edu", "hcc-nd.edu", "saintmarys.edu"];
const WHO_MS = 30_000;
const NO_SCHOOL = "You need an nd.edu, hcc-nd.edu or saintmarys.edu email to apply. Start again.";

function Who({ who, setWho, onNext, onBack, onFail }) {
  const set = (k) => (e) => setWho({ ...who, [k]: e.target.value });
  const [left, setLeft] = useState(WHO_MS);
  const email = who.email.trim().toLowerCase();
  const ok = who.name.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && who.role;
  const school = SCHOOLS.includes(email.split("@")[1]);
  const live = useRef({});
  live.current = { ok, school, onNext, onFail };
  // thirty seconds for all three; out of time or the wrong kind of email sends them back to the start
  useEffect(() => {
    const end = performance.now() + WHO_MS;
    const id = setInterval(() => {
      const l = end - performance.now();
      setLeft(Math.max(0, l));
      if (l > 0) return;
      clearInterval(id);
      const me = live.current;
      if (me.ok && me.school) me.onNext();
      else me.onFail(me.ok ? NO_SCHOOL : "You ran out of time on your name, email and role. Start again.");
    }, 100);
    return () => clearInterval(id);
  }, []);
  return (
    <form
      className="card mid"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        school ? onNext() : onFail(NO_SCHOOL);
      }}
    >
      <div className="q-head who-head">
        <div>
          <h2>Name, email and role</h2>
          <p className="dim">You have 30 seconds. Use your nd.edu, hcc-nd.edu or saintmarys.edu email.</p>
        </div>
        <Ring left={left} total={WHO_MS} />
      </div>
      <div className="two">
        <div>
          <label htmlFor="name">Full name</label>
          <input id="name" value={who.name} onChange={set("name")} maxLength={60} autoComplete="name" autoFocus placeholder="First and last name" />
        </div>
        <div>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" value={who.email} onChange={set("email")} maxLength={120} autoComplete="email" placeholder="you@nd.edu" />
        </div>
      </div>
      <label id="role-l">Which role do you want?</label>
      <div className="roles" role="radiogroup" aria-labelledby="role-l">
        {ROLES.map(([id, title, what]) => (
          <button type="button" key={id} role="radio" aria-checked={who.role === id} className={who.role === id ? "on" : ""} onClick={() => setWho({ ...who, role: id })}>
            <b>{title}</b>
            <span>{what}</span>
          </button>
        ))}
      </div>
      <div className="row">
        <button type="button" className="ghost" onClick={onBack}>
          Back
        </button>
        <button className="go" disabled={!ok}>
          Continue
        </button>
      </div>
    </form>
  );
}

function Confirm({ info, who, onBegun, onBack }) {
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const start = async () => {
    if (busy || !agree) return;
    setBusy(true);
    setErr("");
    try {
      const r = await call("start", { name: who.name, email: who.email, role: who.role, nonce: startNonce(), device: deviceId(), screen: `${screen.width}x${screen.height}` });
      onBegun({ id: r.id, tok: r.tok }, r);
    } catch (x) {
      if (x.network) logEvent("netfail", "start: no connection");
      setErr(x.network ? "No connection. Nothing has started yet, so try again." : x.message);
      setBusy(false);
    }
  };
  return (
    <div className="card mid confirm">
      <h2>You have {span(info.seconds)} total to finish.</h2>
      <ul>
        <li>
          <b>{info.questions} questions</b>, each with its own timer, and {info.gap} seconds between them.
        </li>
        <li>
          When time runs out on a question, <b>your answer gets submitted</b>.
        </li>
        <li>
          <b>You can't pause or go back, and you only get one attempt.</b> You get bonus points for being faster.
        </li>
        <li>
          <b>No AI and no help from anyone.</b> We record everything you do on this page. If you leave it, your application gets an asterisk and you'll have to explain.
        </li>
      </ul>
      <label className="check">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>I understand, and I'm ready to do it now.</span>
      </label>
      {err && <p className="err">{err}</p>}
      <div className="row">
        <button type="button" className="ghost" onClick={onBack} disabled={busy}>
          Back
        </button>
        <button className="go" disabled={!agree || busy} onClick={start}>
          {busy ? "Starting…" : "Begin"}
        </button>
      </div>
    </div>
  );
}

/** The breather before a question. The question itself is not on the page yet. */
function Gap({ gap, onOver }) {
  const [left, setLeft] = useState(gap.ms);
  useEffect(() => {
    const end = performance.now() + gap.ms;
    const id = setInterval(() => {
      const l = end - performance.now();
      setLeft(Math.max(0, l));
      if (l <= 0) {
        clearInterval(id);
        onOver();
      }
    }, 100);
    return () => clearInterval(id);
  }, [gap, onOver]);
  return (
    <div className="gap">
      <span className="count">{gap.no === 1 ? "Get ready" : "Next up"}</span>
      <h2>
        Question {gap.no} of {gap.n}
      </h2>
      <b key={Math.ceil(left / 1000)}>{Math.max(1, Math.ceil(left / 1000))}</b>
    </div>
  );
}

function Quiz({ q, cred, rec, onAnswered }) {
  const [value, setValueRaw] = useState(() => blank(q));
  const [left, setLeft] = useState(q.leftMs);
  const [busy, setBusy] = useState(false);
  const [stuck, setStuck] = useState(false);
  const live = useRef({ value, sent: false });
  const setValue = useCallback(
    (v) => {
      live.current.value = v;
      rec.current.val(v);
      setValueRaw(v);
    },
    [rec]
  );

  const submit = useCallback(
    async (clock) => {
      const me = live.current;
      if (me.sent) return;
      me.sent = true;
      setBusy(true);
      const body = { ...cred, i: q.i, value: me.value, clock, monitor: rec.current.take() };
      for (let tries = 0; ; tries++) {
        try {
          const r = await call("answer", body);
          if (r.question?.i === q.i) {
            // the server still has us in this question: let them try again
            me.sent = false;
            setBusy(false);
            return;
          }
          return onAnswered(r);
        } catch (e) {
          if (e.status === 401) return onAnswered({ lost: true });
          if (tries < 4) logEvent("netfail", `answer ${q.no ?? ""}, try ${tries + 1}: ${e.status ?? "no connection"}`);
          if (tries >= 2) setStuck(true);
          await sleep(Math.min(3000, 500 * (tries + 1)));
        }
      }
    },
    [cred, q.i, rec, onAnswered]
  );

  // the clock, then the overtime
  useEffect(() => {
    const end = performance.now() + q.leftMs;
    const id = setInterval(() => {
      const l = end - performance.now();
      setLeft(l);
      if (l <= -q.overMs) {
        clearInterval(id);
        submit(true);
      }
    }, 100);
    return () => clearInterval(id);
  }, [q.leftMs, q.overMs, submit]);

  // number keys pick an option; Enter moves on
  useEffect(() => {
    const key = (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (e.repeat) return; // a held key must not answer the next step too
        return submit(false);
      }
      const n = Number(e.key);
      if (!Number.isInteger(n) || e.key === " " || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      const v = live.current.value;
      if (q.type === "scale" && n >= 1 && n <= 5) setValue(n);
      if ((q.type === "choice" || q.type === "book") && n >= 1 && n <= q.options.length) setValue(n - 1);
      if (q.other && n === q.options.length + 1) {
        e.preventDefault(); // or the digit lands in the box that is about to appear
        setValue("");
      }
      if (q.type === "faces" && n >= 1 && n <= 6) setValue(v.includes(n) ? v.filter((x) => x !== n) : [...v, n]);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [q, submit, setValue]);

  return <QuestionView q={q} value={value} setValue={setValue} left={left} busy={busy} onSubmit={submit} note={stuck ? "Connection trouble. Still trying, and your answer is saved." : busy ? "Sending…" : undefined} />;
}

/** They left the page. Thirty seconds to say what they were doing. */
function Explain({ away, onDone }) {
  const TOTAL = 30_000;
  const [text, setText] = useState("");
  const [left, setLeft] = useState(TOTAL);
  const live = useRef({ text: "", sent: false });
  live.current.text = text;
  const send = useCallback(() => {
    if (live.current.sent) return;
    live.current.sent = true;
    onDone(live.current.text);
  }, [onDone]);
  useEffect(() => {
    const end = performance.now() + TOTAL;
    const id = setInterval(() => {
      const l = end - performance.now();
      setLeft(Math.max(0, l));
      if (l <= 0) {
        clearInterval(id);
        send();
      }
    }, 100);
    return () => clearInterval(id);
  }, [send]);
  return (
    <div className="card mid explain">
      <div className="q-head">
        <div>
          <span className="count">* Noted on your application</span>
          <h2>
            You left the page{away?.times > 1 ? ` ${away.times} times` : ""} for {((away?.ms ?? 0) / 1000).toFixed(1)} seconds. What were you doing?
          </h2>
        </div>
        <Ring left={left} total={TOTAL} />
      </div>
      <div className="write">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\n/g, " "))}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), send())}
          maxLength={300}
          rows={3}
          autoFocus
          placeholder="Be honest, we have the recording."
          aria-label="What were you doing?"
        />
        <span className="chars">{text.length} / 300</span>
      </div>
      <div className="q-foot">
        <span className="dim">You'll continue when you submit this.</span>
        <button className="go" onClick={send}>
          Send
        </button>
      </div>
    </div>
  );
}

function Done() {
  return (
    <div className="card narrow center done">
      {Icon.check}
      <h2>Your application is in.</h2>
      <p className="dim">You can close this page. We'll email you at the address you gave us.</p>
    </div>
  );
}
