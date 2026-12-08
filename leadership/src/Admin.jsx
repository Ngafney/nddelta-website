import React, { useCallback, useEffect, useState } from "react";
import { call } from "./api.js";
import { Logo } from "./Art.jsx";
import { Player } from "./Replay.jsx";

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const status = (a) => (a.doneAt ? (a.confirmedAt ? "Finished, confirmation sent" : "Finished, confirmation not sent yet") : a.stalled ? `Quit at question ${a.answered + 1}` : `On question ${a.answered + 1}`);

export default function Admin() {
  const [pw, setPw] = useState(() => sessionStorage.getItem("lead-admin") ?? "");
  const [typed, setTyped] = useState("");
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState("");

  const load = useCallback(async (password) => {
    try {
      const r = await call("admin/list", { password });
      setData(r);
      setErr("");
      sessionStorage.setItem("lead-admin", password);
      setPw(password);
    } catch (e) {
      setErr(e.message);
      if (e.status === 401) {
        sessionStorage.removeItem("lead-admin");
        setPw("");
        setData(null);
      }
    }
  }, []);

  useEffect(() => {
    if (!pw) return;
    load(pw);
    const id = setInterval(() => load(pw), 15_000);
    return () => clearInterval(id);
  }, [pw, load]);

  useEffect(() => {
    setDetail(null);
    if (open) call("admin/detail", { password: pw, id: open }).then(setDetail, (e) => setErr(e.message));
  }, [open, pw]);

  if (!data)
    return (
      <div className="app admin">
        <header className="top">
          <Logo />
          <span className="brand">Delta</span>
          <span className="where">Board applications</span>
        </header>
        <main>
          <form
            className="card narrow"
            onSubmit={(e) => {
              e.preventDefault();
              load(typed);
            }}
          >
            <h2>Host sign-in</h2>
            <label htmlFor="pw">Password</label>
            <input id="pw" type="password" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
            {err && <p className="err">{err}</p>}
            <button className="go">Open</button>
          </form>
        </main>
      </div>
    );

  const rows = data.applicants;
  const csv = () => {
    const cols = ["name", "email", "role", "status", "score", "quiz_seconds", "left_page", "away_s", "explanations", "pastes", "used_overtime", "missed", "reloads", "shared_device", ...data.questions.map((q) => q.id), "started"];
    // a leading quote stops a spreadsheet from running an applicant's text as a formula
    const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
    const lines = rows.map((a) => [a.name + (a.left ? "*" : ""), a.email, a.role, status(a), `${a.score}/${a.graded}`, (a.quizMs / 1000).toFixed(1), a.left, (a.awayMs / 1000).toFixed(1), a.explains.map((e) => e.text || "(said nothing)").join(" | "), a.pastes, a.over, a.missed, a.reloads, a.sharedDevice ? "yes" : "", ...data.questions.map((q) => a.by[q.id]), new Date(a.startedAt).toISOString()].map(cell).join(","));
    navigator.clipboard.writeText([cols.join(","), ...lines].join("\n")).then(
      () => setNote("Copied. Paste it into a spreadsheet."),
      () => setNote("The browser blocked the copy.")
    );
  };

  return (
    <div className="app admin">
      <header className="top">
        <Logo />
        <span className="brand">Delta</span>
        <span className="where">Board applications</span>
        <span className="spacer" />
        <button className="ghost small" onClick={csv}>
          Copy as CSV
        </button>
        <button className="ghost small" onClick={() => load(pw)}>
          Refresh
        </button>
      </header>
      <main className="wide">
        <div className="stats">
          {data.funnel && (
            <>
              <div title={`${data.funnel.views} page loads in all. Counts browsers, not people.`}>
                <b>{data.funnel.opened}</b>
                <span>opened the page</span>
              </div>
              <div>
                <b>{data.funnel.ready}</b>
                <span>pressed I'm ready</span>
              </div>
              <div>
                <b>{data.funnel.named}</b>
                <span>entered their name</span>
              </div>
            </>
          )}
          <div>
            <b>{rows.length}</b>
            <span>started</span>
          </div>
          <div>
            <b>{rows.filter((a) => a.doneAt).length}</b>
            <span>finished</span>
          </div>
          <div>
            <b>{rows.filter((a) => a.left > 0).length}</b>
            <span>left the page</span>
          </div>
          <div>
            <b>{rows.filter((a) => a.score === a.graded).length}</b>
            <span>perfect on the {data.graded} graded</span>
          </div>
        </div>
        {(err || note) && <p className={err ? "err" : "dim"}>{err || note}</p>}
        {!rows.length && <p className="dim center">Nobody has started yet.</p>}
        {!!rows.length && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Applicant</th>
                  <th>Role</th>
                  <th className="num">Score</th>
                  <th className="num">Time on graded</th>
                  <th>Status</th>
                  <th className="num">Left page</th>
                  <th className="num">Away</th>
                  <th className="num">Pastes</th>
                  <th className="num">Overtime</th>
                  <th className="num">Missed</th>
                  <th>Can lead</th>
                  <th>Committed</th>
                  <th className="num">Meetings</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <React.Fragment key={a.id}>
                    <tr className={open === a.id ? "open" : ""} onClick={() => setOpen(open === a.id ? null : a.id)}>
                      <td>
                        <b>
                          {a.name}
                          {a.left > 0 && <span className="bad" title="Left the page"> *</span>}
                        </b>
                        <small>
                          {a.email}
                          {a.sharedDevice && <em> · same device as another applicant</em>}
                          {a.reloads > 0 && <em> · reloaded {a.reloads}×</em>}
                        </small>
                      </td>
                      <td>{a.role}</td>
                      <td className="num">
                        <b>{a.score}</b>/{a.graded}
                      </td>
                      <td className="num">{secs(a.quizMs)}</td>
                      <td>{status(a)}</td>
                      <td className={`num${a.left ? " bad" : ""}`}>{a.left}</td>
                      <td className={`num${a.awayMs > 1500 ? " bad" : ""}`}>{secs(a.awayMs)}</td>
                      <td className={`num${a.pastes ? " bad" : ""}`}>{a.pastes}</td>
                      <td className="num">{a.over}</td>
                      <td className={`num${a.missed ? " bad" : ""}`}>{a.missed}</td>
                      <td>{a.by.lead ?? "–"}</td>
                      <td>{a.by.commit ?? "–"}</td>
                      <td className="num">{a.by.meetings ?? "–"}</td>
                      <td className="nowrap">{when(a.startedAt)}</td>
                    </tr>
                    {open === a.id && (
                      <tr className="detail">
                        <td colSpan={14}>{detail ? <Detail d={detail} pw={pw} onReset={() => (setOpen(null), load(pw))} /> : <span className="dim">Loading…</span>}</td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Log pw={pw} />
      </main>
    </div>
  );
}

const KIND = {
  open: "Opened the page",
  ready: "Pressed I'm ready",
  who: "Got past the name step",
  whofail: "Failed the name step",
  start: "Started",
  "start-again": "Started again after a lost reply",
  "start-refused": "Start refused",
  resume: "Reloaded mid-attempt",
  "reopen-finished": "Reopened after finishing",
  finished: "Finished",
  leave: "Closed or left the page",
  netfail: "A request failed",
  offline: "Gave up reconnecting",
  error: "Page error",
};
const WHERE = { intro: "first page", who: "name step", confirm: "confirm step", gap: "between questions", quiz: "in a question", explain: "explaining", done: "finished screen", offline: "offline screen", boot: "loading" };

/** Everything that has happened, newest first: opens, refused starts, reloads, closed tabs, failed requests. */
function Log({ pw }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const load = () =>
    call("admin/log", { password: pw, limit: 500 }).then(
      (r) => (setRows(r.log), setErr("")),
      (e) => setErr(e.message)
    );
  const detail = (r) => [r.code && `reason: ${r.code}`, r.stage && (WHERE[r.stage] ?? r.stage), (r.no || r.q) && `question ${r.no || r.q}`, r.msg, r.ago > 5000 && `sent ${Math.round(r.ago / 1000)} s late`].filter(Boolean).join(" · ");
  return (
    <div className="log">
      <button className="ghost small" onClick={load}>
        {rows ? "Refresh the activity log" : "Show the activity log"}
      </button>
      {err && <p className="err">{err}</p>}
      {rows && !rows.length && <p className="dim">Nothing yet.</p>}
      {rows && !!rows.length && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th>Who</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="nowrap">{new Date(r.t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })}</td>
                  <td className="nowrap">{KIND[r.k] ?? r.k}</td>
                  <td>{r.name || r.email ? [r.name, r.email].filter(Boolean).join(" · ") : r.d ? `browser ${String(r.d).slice(0, 6)}` : ""}</td>
                  <td>{detail(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const EVENT = { hide: "tab hidden", show: "tab back", blur: "window lost focus", focus: "window back", paste: "pasted", copy: "copied", cut: "cut", leave: "mouse left the page", enter: "mouse back", resize: "resized the window", menu: "right-clicked", print: "print" };

function Trail({ mon }) {
  const { mouse } = mon;
  if (mouse.length < 6) return <span className="dim">no mouse</span>;
  const pts = [];
  for (let i = 0; i < mouse.length; i += 3) pts.push(`${(mouse[i + 1] / (mon.vw || 1280)) * 120},${(mouse[i + 2] / (mon.vh || 800)) * 68}`);
  return (
    <svg className="trail" width="120" height="68" viewBox="0 0 120 68" aria-label="Mouse path during this question">
      <polyline points={pts.join(" ")} />
    </svg>
  );
}

function Detail({ d, pw, onReset }) {
  const [armed, setArmed] = useState(false);
  return (
    <div className="det">
      {d.explains.length > 0 && (
        <div className="explains">
          <h4>* Left the page. What they said they were doing:</h4>
          {d.explains.map((e, i) => (
            <p key={i}>
              <b>Around question {e.no}</b>, away {secs(e.awayMs)}
              {e.times > 1 ? ` over ${e.times} times` : ""}: {e.text ? `"${e.text}"` : <em>said nothing</em>}
            </p>
          ))}
        </div>
      )}
      <h4 className="det-h">Replay of their screen</h4>
      <Player d={d} />
      <h4 className="det-h">Every answer</h4>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Question</th>
              <th>Their answer</th>
              <th>Right answer</th>
              <th className="num">Time used</th>
              <th>What happened</th>
              <th>Mouse</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => {
              const notable = r.mon.events.filter((e) => e.k !== "enter" && e.k !== "focus" && e.k !== "show");
              return (
                <tr key={r.id}>
                  <td>{r.label}</td>
                  <td className={r.ok === true ? "good" : r.ok === false ? "bad" : ""}>
                    {r.shown ?? <span className="dim">nothing</span>}
                    {r.typed != null && <small>arrived after the clock: {String(r.typed)}</small>}
                  </td>
                  <td>{r.key ?? <span className="dim">not graded</span>}</td>
                  <td className="num nowrap">
                    {secs(r.ms)} <small>of {r.limit} s</small>
                  </td>
                  <td>
                    {r.how === "clock" && <em>sent for them after the overtime </em>}
                    {r.how === "sent" && r.over && <em>used the overtime </em>}
                    {r.how === "gone" && <em>was not on the page </em>}
                    {r.how === "skipped" && <span className="dim">not asked</span>}
                    {r.away > 0 && <em>away {secs(r.away)} </em>}
                    <small>
                      {notable.map((e) => `${secs(e.t)} ${EVENT[e.k]}${e.k === "paste" ? ` (${e.n} characters)` : ""}`).join(", ")}
                      {r.keys > 0 && `${notable.length ? " · " : ""}${r.keys} keys`}
                    </small>
                  </td>
                  <td>
                    <Trail mon={r.mon} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="dim small">
        {d.ua} · screen {d.screen || "?"} · {d.ip}
      </p>
      <button
        className="ghost small danger"
        onClick={async () => {
          if (!armed) return setArmed(true);
          await call("admin/reset", { password: pw, id: d.id });
          onReset();
        }}
      >
        {armed ? "Yes, delete this attempt" : "Delete this attempt so they can retake it"}
      </button>
    </div>
  );
}
