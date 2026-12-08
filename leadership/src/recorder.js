/**
 * What the opening page says we record: leaving the page, the mouse, clicks, scrolling,
 * pastes, typing and how the answer changed over time. One recorder runs for the whole
 * application; begin() marks the start of a question and take() hands over what happened in it.
 */
export function makeRecorder(onAway) {
  const now = () => performance.now();
  const r = { t0: now(), events: [], mouse: [], clicks: [], scroll: [], vals: [], keys: 0, awaySince: null, lastMove: 0, lastVal: 0, armed: false };
  const rel = (t = now()) => Math.max(0, Math.round(t - r.t0));
  const ev = (k, n) => {
    if (!r.armed) return; // nothing counts until the timed part has started
    if (r.events.length < 120) r.events.push(n == null ? { at: now(), k } : { at: now(), k, n });
  };
  const here = () => !document.hidden && document.hasFocus();
  const gone = (k) => {
    if (!r.armed) return;
    ev(k);
    if (r.awaySince == null) r.awaySince = now();
  };
  const back = (k) => {
    if (!r.armed) return;
    ev(k);
    if (r.awaySince != null && here()) {
      const ms = now() - r.awaySince;
      r.awaySince = null;
      if (ms >= 400) onAway(Math.round(ms));
    }
  };
  const on = [
    [document, "visibilitychange", () => (document.hidden ? gone("hide") : back("show"))],
    [window, "blur", () => gone("blur")],
    [window, "focus", () => back("focus")],
    [document, "paste", (e) => ev("paste", (e.clipboardData?.getData("text") ?? "").length)],
    [document, "copy", () => ev("copy")],
    [document, "cut", () => ev("cut")],
    [document, "mouseout", (e) => !e.relatedTarget && ev("leave")],
    [document.documentElement, "mouseenter", () => ev("enter")],
    [window, "resize", () => ev("resize", innerWidth)],
    [document, "contextmenu", () => ev("menu")],
    [
      document,
      "pointermove",
      (e) => {
        const t = now();
        if (t - r.lastMove < 50 || r.mouse.length >= 2700) return;
        r.lastMove = t;
        r.mouse.push(Math.round(rel(t) / 10), Math.round(e.clientX), Math.round(e.clientY));
      },
    ],
    [
      document,
      "pointerdown",
      (e) => {
        if (r.clicks.length < 240) r.clicks.push(Math.round(rel() / 10), Math.round(e.clientX), Math.round(e.clientY));
      },
    ],
    [
      window,
      "scroll",
      () => {
        if (r.scroll.length < 240) r.scroll.push(Math.round(rel() / 10), Math.round(scrollY));
      },
    ],
    [
      document,
      "keydown",
      (e) => {
        if (e.key?.length === 1 || e.key === "Backspace") r.keys += 1;
      },
    ],
  ];
  for (const [el, name, fn] of on) el.addEventListener(name, fn, { passive: true });

  return {
    stop: () => on.forEach(([el, name, fn]) => el.removeEventListener(name, fn)),
    /**
     * The timed part has started (or been resumed). Reading the instructions in another tab, or
     * leaving before pressing Begin, is not held against anyone: time away is counted from here.
     */
    arm() {
      if (r.armed) return;
      r.armed = true;
      r.awaySince = null;
      r.events = [];
    },
    /** A question has just appeared. Anything that happened since the last one counts as time zero. */
    begin() {
      r.t0 = now();
      r.mouse = [];
      r.clicks = [];
      r.scroll = [];
      r.vals = [];
      r.keys = 0;
      r.lastVal = 0;
      if (!here() && !r.events.some((e) => e.k === "hide" || e.k === "blur")) gone(document.hidden ? "hide" : "blur");
    },
    /** The answer changed. Typing is sampled, picks are kept as they happen. */
    val(v) {
      const t = now();
      const last = r.vals[r.vals.length - 1];
      if (typeof v === "string" && last && t - r.lastVal < 350) last[1] = v;
      else if (r.vals.length < 160) {
        r.vals.push([rel(t), v]);
        r.lastVal = t;
      } else last[1] = v;
    },
    take() {
      const out = { events: r.events.map(({ at, ...e }) => ({ t: rel(at), ...e })), mouse: r.mouse, clicks: r.clicks, scroll: r.scroll, vals: r.vals, keys: r.keys, vw: innerWidth, vh: innerHeight };
      r.events = [];
      return out;
    },
  };
}
