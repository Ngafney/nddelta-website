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
const ROLES = [
  ["vp", "Vice President", "Leads a meeting or two and keeps the board moving."],
  ["recruiting", "Head of Recruiting", "Finds open jobs and programs and shares them with the club."],
  ["trading", "Head of Trading", "Designs the trading games and projects."],
  ["tech", "Head of Technology", "Designs and builds the games and projects."],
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
  const [info, setInfo] = useState({ questions: 13, seconds: 281, shortest: 6, gap: 5 });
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
    if (!c?.id) return setStage("intro");
    live.current.cred = c;
    setCred(c);
    setStage("boot");
    ask({ resume: true });
  }, [ask]);
  useEffect(boot, [boot]);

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
        <span className="brand">DELTA</span>
        <span className="where">Board application</span>
        {starred && inside && (
          <span className="star" title="You left the page. It is marked on your application.">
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
          You left the page for {(away.ms / 1000).toFixed(1)} seconds. It is recorded, and you will explain it after this question.
        </div>
      )}
      <main>
        {stage === "boot" && <p className="center dim">Loading…</p>}
        {stage === "offline" && (
          <div className="card narrow center">
            <h2>No connection</h2>
            <p className="dim">The clock is still running. Get back online and continue.</p>
            <button className="go" onClick={boot}>
              Try again
            </button>
          </div>
        )}
        {stage === "intro" && <Intro info={info} notice={notice} onReady={() => (setNotice(""), setStage("who"))} />}
        {stage === "who" && (
          <Who
            who={who}
            setWho={setWho}
            onNext={() => setStage("confirm")}
            onBack={() => setStage("intro")}
            onFail={(why) => {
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
          <h1>Apply to lead DELTA.</h1>
          <p className="lede">
            {info.questions} questions in about {span(info.seconds)}, one attempt, zero AI. Read this page first: once the clock starts, it does not stop.
          </p>
          <p className="deadline">
            {info.closed ? (
              <b>Applications closed at the end of 2026.</b>
            ) : (
              <>
                <b>Applications close December 31, 2026.</b> Apply earlier for a better chance.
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
              <span>Question 1</span>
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
          <h3>Every question has its own clock</h3>
          <p>
            Some give you {info.shortest} seconds. When a clock runs out, whatever you have is sent. There are {info.gap} seconds between questions and no going back. Faster earns bonus points.
          </p>
        </article>
        <article>
          {Icon.eye}
          <h3>We record how you take it</h3>
          <p>This page records your mouse, clicks, typing, anything you paste, and every time you leave the page or switch tabs or windows. We replay it afterward. Leave, and your application gets an asterisk and you have to explain.</p>
        </article>
        <article>
          {Icon.one}
          <h3>One attempt, zero AI</h3>
          <p>It is tied to your email. Everyone gets different numbers, so an answer from a friend or an AI will not match yours. Reloading or closing the page pauses nothing.</p>
        </article>
      </section>
      <section className="before">
        <h2>Before you click, think about two things</h2>
        <ul>
          <li>Why you want to be on the board. You get one sentence.</li>
          <li>One thing you would change to make Delta better.</li>
        </ul>
        <p className="dim">Then get somewhere quiet, on a connection you trust, and close everything else. You need your nd.edu, hcc-nd.edu or saintmarys.edu email.</p>
        <button className="go" onClick={onReady} disabled={info.closed}>
          I'm ready
        </button>
      </section>
    </div>
  );
}

const SCHOOLS = ["nd.edu", "hcc-nd.edu", "saintmarys.edu"];
const WHO_MS = 30_000;
const NO_SCHOOL = "You need an nd.edu, hcc-nd.edu or saintmarys.edu email address to apply. Start again.";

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
          <h2>Who are you?</h2>
          <p className="dim">Thirty seconds. Use your nd.edu, hcc-nd.edu or saintmarys.edu email: it is your one attempt.</p>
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
      const r = await call("start", { name: who.name, email: who.email, role: who.role, device: deviceId(), screen: `${screen.width}x${screen.height}` });
      onBegun({ id: r.id, tok: r.tok }, r);
    } catch (x) {
      setErr(x.network ? "No connection. Nothing has started yet; try again." : x.message);
      setBusy(false);
    }
  };
  return (
    <div className="card mid confirm">
      <h2>You have {span(info.seconds)} to finish the entire thing.</h2>
      <ul>
        <li>
          <b>{info.questions} questions</b>, each on its own clock, with {info.gap} seconds between them.
        </li>
        <li>
          When a clock runs out, <b>your answer is sent for you</b>.
        </li>
        <li>
          <b>No pausing, no going back, one attempt.</b> Faster earns bonus points.
        </li>
        <li>
          <b>Zero AI, zero help.</b> Everything you do on this page is recorded. If you leave it, your application is marked and you will have to explain.
        </li>
      </ul>
      <label className="check">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>I understand, and I am ready to do it all right now.</span>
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
        return submit(false);
      }
      const n = Number(e.key);
      if (!Number.isInteger(n) || e.key === " " || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      const v = live.current.value;
      if (q.type === "scale" && n >= 1 && n <= 5) setValue(n);
      if ((q.type === "choice" || q.type === "book") && n >= 1 && n <= q.options.length) setValue(n - 1);
      if (q.type === "faces" && n >= 1 && n <= 6) setValue(v.includes(n) ? v.filter((x) => x !== n) : [...v, n]);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [q, submit, setValue]);

  return <QuestionView q={q} value={value} setValue={setValue} left={left} busy={busy} onSubmit={submit} note={stuck ? "Connection trouble. Still trying; your answer is kept." : busy ? "Sending…" : undefined} />;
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
          <span className="count">* Marked on your application</span>
          <h2>
            You left the page{away?.times > 1 ? ` ${away.times} times` : ""}, for {((away?.ms ?? 0) / 1000).toFixed(1)} seconds. What were you doing?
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
          placeholder="Be honest. We can see the recording."
          aria-label="What were you doing?"
        />
        <span className="chars">{text.length} / 300</span>
      </div>
      <div className="q-foot">
        <span className="dim">The questions continue as soon as you send this.</span>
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
      <h2>That's it. Your application is in.</h2>
      <p className="dim">You can close this page. We'll reach out at the email you gave us.</p>
    </div>
  );
}
