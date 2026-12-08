import React, { useEffect, useMemo, useRef, useState } from "react";
import { Logo, useSize } from "./Art.jsx";
import { QuestionView, blank } from "./Question.jsx";

/**
 * The replay has two halves. The host page owns the timeline and works out, for any moment,
 * what the applicant's screen held (frameAt). It sends that to a frame of this same site
 * sized exactly like the applicant's window, which draws the real question with their
 * cursor on top (ReplayStage). Same components, same layout, so the cursor lands where it did.
 */

const OVER_MS = 10_000;

function frameAt(step, t) {
  const m = step.mon;
  const t10 = t / 10;
  let value = blank(step.q);
  for (const [vt, v] of m.vals) {
    if (vt > t) break;
    value = v ?? blank(step.q);
  }
  let cursor = null;
  const mo = m.mouse;
  for (let i = 0; i < mo.length; i += 3) {
    if (mo[i] <= t10) {
      cursor = [mo[i + 1], mo[i + 2]];
      const j = i + 3;
      // glide to the next sample when it is close in time
      if (j < mo.length && mo[j] > t10 && mo[j] - mo[i] < 40) {
        const f = (t10 - mo[i]) / (mo[j] - mo[i]);
        cursor = [mo[i + 1] + (mo[j + 1] - mo[i + 1]) * f, mo[i + 2] + (mo[j + 2] - mo[i + 2]) * f];
      }
    } else break;
  }
  let click = null;
  for (let i = 0; i < m.clicks.length; i += 3) {
    const age = t10 - m.clicks[i];
    if (age >= 0 && age < 45) click = [m.clicks[i + 1], m.clicks[i + 2], m.clicks[i]];
  }
  let scroll = 0;
  for (let i = 0; i < m.scroll.length; i += 2) if (m.scroll[i] <= t10) scroll = m.scroll[i + 1];
  let away = false;
  let was = false;
  for (const e of m.events) {
    if (e.t > t) continue;
    if (e.k === "hide" || e.k === "blur") away = was = true;
    else if (e.k === "show" || e.k === "focus") away = false;
  }
  return { value, left: step.q.limitMs - t, cursor, click, scroll, away, banner: was && !away };
}

/** The framed page: draws one moment of one applicant's screen. */
export function ReplayStage() {
  const [m, setM] = useState(null);
  useEffect(() => {
    const on = (e) => {
      if (e.origin === location.origin && e.data?.lead === "frame") setM(e.data);
    };
    window.addEventListener("message", on);
    window.parent.postMessage({ lead: "ready" }, location.origin);
    return () => window.removeEventListener("message", on);
  }, []);
  const scroll = m?.f.scroll ?? 0;
  useEffect(() => window.scrollTo(0, scroll), [scroll]);
  if (!m) return <div className="app" />;
  const { q, f } = m;
  return (
    <div className="app replaying">
      <div className="glow" aria-hidden="true" />
      <header className="top">
        <Logo />
        <span className="brand">Delta</span>
        <span className="where">Board application</span>
        <span className="dots" aria-hidden="true">
          {Array.from({ length: q.n }, (_, i) => (
            <i key={i} className={i + 1 < q.no ? "past" : i + 1 === q.no ? "now" : ""} />
          ))}
        </span>
      </header>
      {f.banner && <div className="caught">You left the page. It is recorded, and you will explain it after this question.</div>}
      <main>
        <QuestionView q={q} value={f.value} setValue={() => {}} left={f.left} busy={false} onSubmit={() => {}} replay />
      </main>
      {f.away && <div className="replay-away">Not on the page</div>}
      {f.click && <i className="replay-click" key={f.click[2]} style={{ left: f.click[0], top: f.click[1] }} />}
      {f.cursor && (
        <svg className="replay-cursor" style={{ left: f.cursor[0], top: f.cursor[1] }} width="22" height="26" viewBox="0 0 22 26" aria-hidden="true">
          <path d="M2 2v19l5-4.500 3.500 7.500 3-1.500-3.500-7.200H17Z" />
        </svg>
      )}
    </div>
  );
}

const secs = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`;

/** The host's player: pick a question, play it back, scrub through it. */
export function Player({ d }) {
  const steps = useMemo(() => {
    let no = 0;
    return d.rows
      .filter((r) => r.how !== "skipped" && r.how !== "gone")
      .map((r) => {
        const all = d.rows.slice(0, r.i + 1);
        no = all.filter((x) => !x.step).length;
        const overMs = r.step ? 0 : OVER_MS;
        return { ...r, name: r.step ? (r.id === "review" ? "Review" : "Follow-up") : `Q${no}`, dur: Math.max(400, Math.min(r.ms, r.limit * 1000 + overMs + 2500)), q: { ...r.view, i: r.i, no, n: d.of, id: r.id, limitMs: r.limit * 1000, overMs } };
      });
  }, [d]);
  const [pos, setPos] = useState({ k: 0, t: 0 });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [ready, setReady] = useState(false);
  const frame = useRef(null);
  const box = useRef(null);
  const { w: W } = useSize(box);
  const step = steps[Math.min(pos.k, steps.length - 1)];

  useEffect(() => {
    const on = (e) => {
      if (e.origin === location.origin && e.data?.lead === "ready" && e.source === frame.current?.contentWindow) setReady(true);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);

  useEffect(() => {
    if (ready && step) frame.current?.contentWindow?.postMessage({ lead: "frame", q: step.q, f: frameAt(step, pos.t) }, location.origin);
  }, [ready, step, pos.t]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf;
    const tick = (now) => {
      const dt = (now - last) * speed;
      last = now;
      setPos((p) => {
        const dur = steps[p.k].dur;
        if (p.t + dt < dur) return { k: p.k, t: p.t + dt };
        return p.k + 1 < steps.length ? { k: p.k + 1, t: 0 } : { k: p.k, t: dur };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, steps]);
  useEffect(() => {
    if (playing && pos.k === steps.length - 1 && pos.t >= step.dur) setPlaying(false);
  }, [playing, pos, steps.length, step]);

  if (!step) return <p className="dim">Nothing recorded yet.</p>;
  const vw = step.mon.vw || 1280;
  const vh = step.mon.vh || 800;
  const scale = W ? Math.min(1, W / vw, 600 / vh) : 0.5;
  const marks = step.mon.events.filter((e) => ["hide", "blur", "paste", "copy"].includes(e.k));
  return (
    <div className="player">
      <div className="player-steps">
        {steps.map((s, k) => (
          <button key={s.i} title={s.label} className={`${k === pos.k ? "on" : ""}${s.left ? " flag" : ""}`} onClick={() => setPos({ k, t: 0 })}>
            {s.name}
            {s.ok === true && <i className="ok" />}
            {s.ok === false && <i className="no" />}
            {s.left > 0 && "*"}
          </button>
        ))}
      </div>
      <div className="player-stage" ref={box} style={{ height: vh * scale }}>
        <iframe ref={frame} title="Replay of the applicant's screen" src="/leadership/?replay=1" style={{ width: vw, height: vh, left: Math.max(0, (W - vw * scale) / 2), transform: `scale(${scale})` }} />
      </div>
      <div className="player-bar">
        <button
          className="go small"
          onClick={() => {
            if (!playing && pos.k === steps.length - 1 && pos.t >= step.dur) setPos({ k: 0, t: 0 });
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <div className="scrub">
          <input type="range" min={0} max={step.dur} step={10} value={Math.min(pos.t, step.dur)} aria-label="Position in this question" onChange={(e) => (setPlaying(false), setPos({ k: pos.k, t: Number(e.target.value) }))} />
          <div className="marks" aria-hidden="true">
            {marks.map((e, i) => (
              <i key={i} className={e.k} style={{ left: `${Math.min(100, (e.t / step.dur) * 100)}%` }} title={e.k} />
            ))}
          </div>
        </div>
        <span className="player-time">
          {secs(pos.t)} / {secs(step.dur)}
        </span>
        {[1, 2, 4].map((s) => (
          <button key={s} className={`ghost small${speed === s ? " on" : ""}`} onClick={() => setSpeed(s)}>
            {s}×
          </button>
        ))}
      </div>
      <p className="dim small">
        {step.label}: {step.shown ?? "no answer"} · took {secs(step.ms)} of {step.limit} s · window {vw}×{vh}
        {marks.length > 0 && " · red marks on the bar are where they left the page, yellow where they pasted or copied"}
      </p>
    </div>
  );
}
