/** The world: paths, scenarios, the theo, and the analyst's 65%. */
import { buildWorld, bachelier, analystForecasts, analystWhispers, SCENARIO_ORDER, storageAt } from "../shared/market.js";

let fails = 0;
const ok = (c, m) => (c ? 0 : (fails++, console.error("  ✗", m)));

// Parity holds in the theo at every spot.
for (const S of [-4000, 0, 5000, 7000, 9000]) {
  const b = bachelier(S, 7000, 900);
  ok(Math.abs(b.call - b.put - (S - 7000)) < 1e-6, `parity at ${S}`);
  ok(b.call >= Math.max(S - 7000, 0) - 1e-9 && b.put >= 0, `theo above intrinsic at ${S}`);
}

// Per scenario: ranges, and negative only where it should be.
for (const sc of SCENARIO_ORDER) {
  const lo = [];
  const hi = [];
  const end = [];
  let neg = 0;
  for (let i = 0; i < 300; i++) {
    const w = buildWorld(`m-${sc}-${i}`, { scenario: sc, T: 420 });
    ok(w.path.length === 421 && w.path.every(Number.isInteger), `${sc}: integer path`);
    const S = w.path[420];
    end.push(S);
    lo.push(Math.min(...w.path));
    hi.push(Math.max(...w.path));
    if (S < 0) neg++;
    const unlockT = w.shocks.find((s) => s.unlockNeg)?.t ?? Infinity;
    ok(w.path.every((p, t) => t >= unlockT || p >= 0), `${sc}: no negative spot before the unlock`);
    ok(w.path.every((p) => p >= -6000 && p <= 16000), `${sc}: inside floor/cap`);
  }
  const avg = (a) => (a.reduce((x, y) => x + y, 0) / a.length / 100).toFixed(1);
  console.log(`  ${sc.padEnd(9)} settle avg $${avg(end)}  low avg $${avg(lo)}  high avg $${avg(hi)}  negative ${neg}/300`);
  if (sc === "pandemic") ok(neg > 270, "pandemic usually settles negative");
  else ok(neg === 0, `${sc} never settles negative`);
}

// The analyst's model is right about direction ~65% of the time.
let right = 0;
let n = 0;
let wRight = 0;
let wn = 0;
for (let i = 0; i < 400; i++) {
  const w = buildWorld(`acc-${i}`, { scenario: "random", T: 420 });
  const S = w.path[420];
  for (const f of analystForecasts(w, `seat${i}`, 420, { accuracy: 0.65, every: 40 })) {
    if (S === f.spotC) continue;
    n++;
    if (Math.sign(f.targetC - f.spotC) === Math.sign(S - f.spotC)) right++;
  }
  for (const wh of analystWhispers(w, `seat${i}`, 420, { accuracy: 0.65, lead: 15 })) {
    const s = w.shocks.find((x) => x.id === wh.id);
    const up = w.path[Math.min(420, s.t + s.glide)] > w.path[Math.max(0, s.t - 1)];
    wn++;
    if (wh.up === up) wRight++;
  }
  ok(storageAt(w, 100) >= 18 && storageAt(w, 100) <= 100, "storage in range");
}
console.log(`  analyst forecasts right ${((100 * right) / n).toFixed(1)}% of ${n}; whispers right ${((100 * wRight) / wn).toFixed(1)}% of ${wn}`);
ok(right / n > 0.6 && right / n < 0.7, "forecasts ≈ 65%");
ok(wRight / wn > 0.58 && wRight / wn < 0.72, "whispers ≈ 65%");

console.log(fails ? `\n${fails} FAILURE(S)` : "\nmarket: all good");
process.exit(fails ? 1 : 0);
