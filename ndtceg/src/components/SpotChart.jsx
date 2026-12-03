/**
 * The spot chart: canvas, glowing line, the strike, the zero line (blood red
 * once negative prices are on), shock markers, and empty room to the right
 * for the time still to come.
 */
import React, { useEffect, useRef } from "react";

export default function SpotChart({ round, height = 240, big = false, path: pathOverride = null, shocks = null }) {
  const ref = useRef(null);
  const wrap = useRef(null);
  const anim = useRef({ last: null, raf: 0 });

  useEffect(() => {
    const cv = ref.current;
    const box = wrap.current;
    if (!cv || !box || !round?.spotHist) return undefined;
    const draw = (pulse) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = box.clientWidth;
      const H = height;
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      const g = cv.getContext("2d");
      g.scale(dpr, dpr);
      g.clearRect(0, 0, W, H);

      const pts = pathOverride ?? round.spotHist;
      const step = pathOverride ? Math.max(1, round.T / Math.max(1, pts.length - 1)) : round.spotStep || 1;
      const T = round.T;
      const padL = 8;
      const padR = big ? 74 : 58;
      const padT = 14;
      const padB = 22;
      let lo = Math.min(...pts, round.K, round.s0);
      let hi = Math.max(...pts, round.K, round.s0);
      if (round.neg) lo = Math.min(lo, -500);
      const span = Math.max(800, hi - lo);
      lo -= span * 0.12;
      hi += span * 0.12;
      const X = (t) => padL + (t / T) * (W - padL - padR);
      const Y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);

      // negative zone
      if (lo < 0) {
        const y0 = Y(0);
        const grad = g.createLinearGradient(0, y0, 0, H);
        grad.addColorStop(0, round.neg ? "rgba(255,40,80,0.28)" : "rgba(255,40,80,0.08)");
        grad.addColorStop(1, "rgba(255,40,80,0.02)");
        g.fillStyle = grad;
        g.fillRect(padL, y0, W - padL - padR, H - padB - y0);
      }
      // grid
      g.strokeStyle = "rgba(140,160,255,0.08)";
      g.lineWidth = 1;
      g.fillStyle = "rgba(200,210,255,0.5)";
      g.font = `${big ? 13 : 11}px "JetBrains Mono", monospace`;
      g.textAlign = "left";
      const raw = (hi - lo) / 5;
      const mag = Math.pow(10, Math.floor(Math.log10(raw)));
      const tick = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
      for (let v = Math.ceil(lo / tick) * tick; v <= hi; v += tick) {
        const y = Y(v);
        g.beginPath();
        g.moveTo(padL, y);
        g.lineTo(W - padR, y);
        g.stroke();
        g.fillText(`${v < 0 ? "−" : ""}$${Math.abs(v / 100).toFixed(0)}`, W - padR + 6, y + 4);
      }
      // zero line
      if (lo < 0) {
        g.save();
        g.strokeStyle = round.neg ? "#ff2850" : "rgba(255,40,80,0.4)";
        g.setLineDash([6, 4]);
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(padL, Y(0));
        g.lineTo(W - padR, Y(0));
        g.stroke();
        g.restore();
      }
      // strike
      g.save();
      g.strokeStyle = "rgba(124,92,255,0.7)";
      g.setLineDash([3, 5]);
      g.beginPath();
      g.moveTo(padL, Y(round.K));
      g.lineTo(W - padR, Y(round.K));
      g.stroke();
      g.restore();
      g.fillStyle = "#a78bfa";
      g.fillText(`K ${(round.K / 100).toFixed(0)}`, padL + 4, Y(round.K) - 4);

      // shock markers
      for (const h of shocks ?? round.headlines ?? []) {
        const x = X(h.t);
        g.strokeStyle = h.unlockNeg ? "rgba(255,40,80,0.8)" : h.dir > 0 ? "rgba(34,227,161,0.5)" : "rgba(255,77,141,0.5)";
        g.lineWidth = h.sev >= 3 ? 2 : 1;
        g.beginPath();
        g.moveTo(x, padT);
        g.lineTo(x, H - padB);
        g.stroke();
        g.fillStyle = g.strokeStyle;
        g.beginPath();
        g.arc(x, padT + 4, h.sev >= 3 ? 5 : 3.5, 0, Math.PI * 2);
        g.fill();
      }

      // the line
      if (pts.length > 1) {
        const last = pts[pts.length - 1];
        const up = last >= round.s0;
        const col = round.neg && last < 0 ? "#ff2850" : up ? "#22e3a1" : "#ff4d8d";
        const area = g.createLinearGradient(0, padT, 0, H - padB);
        area.addColorStop(0, up ? "rgba(34,227,161,0.35)" : "rgba(255,77,141,0.35)");
        area.addColorStop(1, "rgba(0,0,0,0)");
        g.beginPath();
        pts.forEach((v, i) => (i ? g.lineTo(X(i * step), Y(v)) : g.moveTo(X(0), Y(v))));
        g.lineTo(X((pts.length - 1) * step), H - padB);
        g.lineTo(X(0), H - padB);
        g.closePath();
        g.fillStyle = area;
        g.fill();
        g.save();
        g.shadowColor = col;
        g.shadowBlur = 14;
        g.strokeStyle = col;
        g.lineWidth = big ? 3.5 : 2.5;
        g.lineJoin = "round";
        g.beginPath();
        pts.forEach((v, i) => (i ? g.lineTo(X(i * step), Y(v)) : g.moveTo(X(0), Y(v))));
        g.stroke();
        g.restore();
        // the head
        const hx = X((pts.length - 1) * step);
        const hy = Y(last);
        const r = 4 + pulse * 6;
        g.fillStyle = col;
        g.globalAlpha = 0.35 * (1 - pulse);
        g.beginPath();
        g.arc(hx, hy, r + 6, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;
        g.beginPath();
        g.arc(hx, hy, 4.5, 0, Math.PI * 2);
        g.fill();
        // price tag
        g.fillStyle = col;
        const tag = `${last < 0 ? "−" : ""}${Math.abs(last / 100).toFixed(2)}`;
        g.font = `700 ${big ? 15 : 12}px "JetBrains Mono", monospace`;
        const tw = g.measureText(tag).width + 10;
        g.fillRect(W - padR + 2, hy - 10, tw, 20);
        g.fillStyle = "#05060f";
        g.fillText(tag, W - padR + 7, hy + 5);
      }
      // the bell
      if (!pathOverride) {
        g.strokeStyle = "rgba(255,176,32,0.35)";
        g.setLineDash([2, 4]);
        g.beginPath();
        g.moveTo(X(T), padT);
        g.lineTo(X(T), H - padB);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = "rgba(255,176,32,0.7)";
        g.font = `${big ? 12 : 10}px "Chakra Petch", sans-serif`;
        g.textAlign = "right";
        g.fillText("BELL", X(T) - 4, H - 8);
      }
    };
    const loop = (t) => {
      draw((t % 1200) / 1200);
      anim.current.raf = requestAnimationFrame(loop);
    };
    anim.current.raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(anim.current.raf);
  }, [round?.spotHist, round?.neg, round?.K, round?.T, round?.headlines?.length, height, big, pathOverride, shocks]);

  return (
    <div ref={wrap} className="spotchart" style={{ height }}>
      <canvas ref={ref} />
    </div>
  );
}
