/** The world: paths, scenarios, the theo, and the analyst's 65%. */
import { producedBbl, buildWorld, bachelier, analystForecasts, analystWhispers, SCENARIO_ORDER, storageAt, negAt, forecastHorizon } from "../shared/market.js";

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

// The analyst's model: ~65% right on direction when news is coming, never
// negative before the unlock, never absurd.
let right = 0;
let n = 0;
let wRight = 0;
let wn = 0;
let worst = 0;
for (let i = 0; i < 400; i++) {
  const w = buildWorld(`acc-${i}`, { scenario: "random", T: 420 });
  for (const f of analystForecasts(w, `seat${i}`, 420, { accuracy: 0.65, every: 40 })) {
    if (!negAt(w, f.at)) ok(f.targetC >= 0, `no negative call before the unlock (${f.targetC} at ${f.at})`);
    worst = Math.max(worst, Math.abs(f.targetC - f.spotC) / Math.max(Math.abs(f.spotC), 2000));
    if (!f.strong) continue;
    const move = w.fair[Math.min(420, f.at + forecastHorizon(420))] - w.fair[f.at];
    n++;
    if (Math.sign(f.targetC - f.spotC) === Math.sign(move)) right++;
  }
  for (const wh of analystWhispers(w, `seat${i}`, 420, { accuracy: 0.65, lead: 15 })) {
    const s = w.shocks.find((x) => x.id === wh.id);
    const up = w.path[Math.min(420, s.t + s.glide)] > w.path[Math.max(0, s.t - 1)];
    wn++;
    if (wh.up === up) wRight++;
  }
  ok(storageAt(w, 100) >= 18 && storageAt(w, 100) <= 100, "storage in range");
}
ok(worst <= 0.26, `calls stay within 25% of spot (worst ${(worst * 100).toFixed(0)}%)`);
console.log(`  analyst news calls right ${((100 * right) / n).toFixed(1)}% of ${n}; whispers right ${((100 * wRight) / wn).toFixed(1)}% of ${wn}`);
// The OU wobble: spot hugs fair value.
{
  const w = buildWorld("ou-1", { scenario: "choppy", T: 420 });
  const dev = w.path.map((p, i) => Math.abs(p - w.fair[i]));
  const avg = dev.reduce((a, b) => a + b, 0) / dev.length;
  console.log(`  spot strays from fair by $${(avg / 100).toFixed(2)} on average`);
  ok(avg > 20 && avg < 150, "OU wobble is about ±60¢");
}
ok(right / n > 0.6 && right / n < 0.7, "forecasts ≈ 65%");
ok(wRight / wn > 0.58 && wRight / wn < 0.72, "whispers ≈ 65%");

// Production: compound Poisson, mean 10,000 bbl.
{
  const tot = [];
  let gaps = [];
  for (let i = 0; i < 2000; i++) {
    const w = buildWorld(`pp-${i}`, { scenario: "choppy", T: 420 });
    tot.push(producedBbl(w, 420));
    const a = w.prod.arrivals;
    for (let j = 1; j < a.length; j++) gaps.push(a[j].t - a[j - 1].t);
  }
  const m = tot.reduce((a, b) => a + b, 0) / tot.length;
  const sd = Math.sqrt(tot.reduce((a, b) => a + (b - m) ** 2, 0) / tot.length);
  const g = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  console.log(`  production mean ${m.toFixed(0)} bbl, sd ${sd.toFixed(0)}; mean gap between trucks ${g.toFixed(1)}s`);
  ok(Math.abs(m - 10000) < 120, "expected production ≈ 10,000 bbl");
  ok(sd > 1100 && sd < 1700, "production sd ≈ 1,400 bbl");
}

console.log(fails ? `\n${fails} FAILURE(S)` : "\nmarket: all good");
process.exit(fails ? 1 : 0);
