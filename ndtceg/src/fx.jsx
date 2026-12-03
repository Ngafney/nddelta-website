/**
 * The juice: confetti, particle bursts, a counter that rolls, and a screen
 * shake. All canvas/CSS, no libraries.
 */
import React, { useEffect, useRef } from "react";
import { useTween } from "./util.js";

const PALETTE = ["#ffb020", "#ff2e88", "#22d3ee", "#22e3a1", "#7c5cff", "#ffd36a", "#ffffff"];

/** Full-screen confetti cannon. Re-fires whenever `fire` changes. */
export function Confetti({ fire, count = 220, duration = 4200 }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!fire) return undefined;
    const cv = ref.current;
    if (!cv) return undefined;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = (cv.width = innerWidth * dpr);
    const H = (cv.height = innerHeight * dpr);
    const g = cv.getContext("2d");
    const parts = Array.from({ length: count }, (_, i) => {
      const fromLeft = i % 2 === 0;
      return {
        x: fromLeft ? 0 : W,
        y: H * (0.55 + Math.random() * 0.3),
        vx: (fromLeft ? 1 : -1) * (6 + Math.random() * 14) * dpr,
        vy: -(14 + Math.random() * 16) * dpr,
        r: (4 + Math.random() * 6) * dpr,
        c: PALETTE[i % PALETTE.length],
        a: Math.random() * 6,
        va: (Math.random() - 0.5) * 0.4,
      };
    });
    const t0 = performance.now();
    let raf;
    const step = (t) => {
      const k = (t - t0) / duration;
      g.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.vy += 0.45 * dpr;
        p.vx *= 0.992;
        p.x += p.vx;
        p.y += p.vy;
        p.a += p.va;
        g.save();
        g.globalAlpha = Math.max(0, 1 - k);
        g.translate(p.x, p.y);
        g.rotate(p.a);
        g.fillStyle = p.c;
        g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
        g.restore();
      }
      if (k < 1) raf = requestAnimationFrame(step);
      else g.clearRect(0, 0, W, H);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [fire, count, duration]);
  return <canvas ref={ref} className="confetti" aria-hidden="true" />;
}

/**
 * Particle bursts anywhere on screen: call burst(x, y, color) through the ref
 * handle. One canvas for the whole app.
 */
export const Bursts = React.forwardRef(function Bursts(_, handle) {
  const ref = useRef(null);
  const parts = useRef([]);
  const raf = useRef(0);
  useEffect(() => {
    const cv = ref.current;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = innerWidth * dpr;
      cv.height = innerHeight * dpr;
    };
    resize();
    addEventListener("resize", resize);
    return () => removeEventListener("resize", resize);
  }, []);
  React.useImperativeHandle(handle, () => ({
    burst(x, y, color = "#ffb020", n = 26, text = null) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = (2 + Math.random() * 6) * dpr;
        parts.current.push({ x: x * dpr, y: y * dpr, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2 * dpr, life: 1, c: Math.random() < 0.3 ? "#fff" : color, r: (1.5 + Math.random() * 3) * dpr });
      }
      if (text) parts.current.push({ x: x * dpr, y: y * dpr, vx: 0, vy: -1.4 * dpr, life: 1, c: color, text, r: 0 });
      if (!raf.current) loop();
    },
  }));
  function loop() {
    const cv = ref.current;
    if (!cv) return;
    const g = cv.getContext("2d");
    g.clearRect(0, 0, cv.width, cv.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    parts.current = parts.current.filter((p) => p.life > 0);
    for (const p of parts.current) {
      p.x += p.vx;
      p.y += p.vy;
      if (!p.text) p.vy += 0.18 * dpr;
      p.life -= p.text ? 0.012 : 0.022;
      g.globalAlpha = Math.max(0, p.life);
      if (p.text) {
        g.font = `800 ${16 * dpr}px "Chakra Petch", system-ui`;
        g.fillStyle = p.c;
        g.textAlign = "center";
        g.shadowColor = p.c;
        g.shadowBlur = 12 * dpr;
        g.fillText(p.text, p.x, p.y);
        g.shadowBlur = 0;
      } else {
        g.fillStyle = p.c;
        g.beginPath();
        g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    raf.current = parts.current.length ? requestAnimationFrame(loop) : 0;
  }
  return <canvas ref={ref} className="bursts" aria-hidden="true" />;
});

/** A number that rolls to its value. `fmt` formats the in-between values. */
export function Roll({ value, fmt, ms = 600, className }) {
  const v = useTween(value, ms);
  return <span className={className}>{fmt(Math.round(v))}</span>;
}

/** Shake the whole page. */
export function shake(level = 1) {
  const el = document.getElementById("root");
  if (!el) return;
  el.classList.remove("shake1", "shake2", "shake3");
  void el.offsetWidth;
  el.classList.add(`shake${Math.min(3, Math.max(1, level))}`);
  setTimeout(() => el.classList.remove(`shake${level}`), 900);
}
