/**
 * End-to-end through the router with a fake clock: a session, a room of
 * players, every scenario played to the bell with bots on and students
 * trading at random, then the audit, the scores and the secrets checked.
 */
process.env.KV_FORCE_MEMORY = "1";
process.env.NDTC_NO_RATELIMIT = "1";
process.env.KV_DATA_FILE = `/tmp/ndtceg-test-${process.pid}.json`;

const { handle } = await import("../server/handler.js");
const { SCENARIO_ORDER } = await import("../shared/market.js");
const { BOOKS } = await import("../shared/rules.js");

let fails = 0;
const ok = (cond, msg) => {
  if (!cond) {
    fails++;
    console.error("  ✗", msg);
  }
};
const T0 = Date.now();
let clock = T0;
const call = (m, r, body = {}, query = {}) => handle(m, r, body, { __ip: "t", ...query }, clock);

const { token } = await call("POST", "admin/auth", { password: "123" });

async function playScenario(scenario, nPlayers, seatSize) {
  await call("POST", "admin/session", { token, name: `T-${scenario}`, rounds: 2, seatSize, roundSeconds: 120, spinSeconds: 3, revealSeconds: 2, tutorialSeconds: 0, scenario, bots: { makers: 3, takers: 3 } });
  const players = [];
  for (let i = 0; i < nPlayers; i++) {
    const j = await call("POST", "join", { name: `P${i}x${scenario.slice(0, 3)}`, deviceId: `dev-${scenario}-${i}-xxxxxxxx` });
    players.push(j);
  }
  if (seatSize > 1) {
    for (let i = 0; i < nPlayers; i += seatSize) {
      const c = await call("POST", "seat/create", { ...players[i], name: `Team ${i}` });
      for (let k = 1; k < seatSize && i + k < nPlayers; k++) await call("POST", "seat/join", { ...players[i + k], code: c.seat.code });
    }
  }
  for (let round = 1; round <= 2; round++) {
    await call("POST", "admin/deal", { token });
    let s = await call("GET", "state", {}, players[0]);
    ok(s.round.status === "spin", `${scenario}: spin after deal (got ${s.round.status})`);
    ok(s.acct?.role, `${scenario}: dealt a role`);
    // Secrets: no future path, no settlement, no scenario name.
    const raw = JSON.stringify(s);
    ok(!raw.includes('"path"') && s.round.settleS == null && s.round.scenario == null, `${scenario}: nothing secret in a player read`);
    clock += 5_100;
    let late = null;
    for (let step = 0; step < 120; step += 2) {
      clock += 2_000;
      if (step === 40 && round === 1) {
        late = await call("POST", "join", { name: `Late${scenario.slice(0, 4)}`, deviceId: `dev-late-${scenario}-xxxxxxxx` });
        if (seatSize > 1) await call("POST", "seat/create", { ...late, name: `Late ${scenario.slice(0, 5)}` });
      }
      if (step === 60) {
        await call("POST", "admin/shock", { token, jump: -12, head: "Test shock" });
        clock += 2_600; // the shock lands on the next whole second after the click
        for (const p of players) {
          const ps = await call("GET", "state", {}, p);
          if (ps.acct?.role !== "mm") continue;
          let code = null;
          try {
            await call("POST", "cancel", { ...p, all: true });
          } catch (e) {
            code = e.code;
          }
          ok(code === "news-lock", `${scenario}: market maker locked right after a headline (got ${code})`);
          break;
        }
      }
      for (const p of players.slice(0, 8)) {
        s = await call("GET", "state", {}, p);
        if (!s.acct || s.round.status !== "live") continue;
        const k = ["fut", "call", "put"][Math.floor(Math.random() * 3)];
        const b = s.round.books[k];
        const tick = BOOKS[k].tickC;
        const ref = k === "fut" ? s.round.spotC : s.round.theo?.[k] ?? 300;
        const px = Math.max(b.min, Math.min(b.max, Math.round((ref + (Math.random() - 0.5) * 600) / tick) * tick));
        try {
          await call("POST", "order", { ...p, mkt: k, side: Math.random() < 0.5 ? "B" : "A", px, qty: 1 + Math.floor(Math.random() * 10) });
        } catch (e) {
          if (e.status >= 500 || !e.message) throw e;
        }
        if (Math.random() < 0.1) await call("POST", "cancel", { ...p, all: true }).catch((e) => {
          if (e.code !== "news-lock") throw e;
        });
      }
      const h = await call("GET", "health");
      ok(h.audit.length === 0, `${scenario} r${round} t${step}: audit clean — ${h.audit.join("; ")}`);
    }
    clock += 5_000;
    s = await call("GET", "state", {}, players[0]);
    ok(s.round.status === "settled", `${scenario}: settled at the bell (got ${s.round.status})`);
    ok(s.round.settleS != null && s.round.scenario?.name, `${scenario}: settlement + scenario revealed`);
    const h = await call("GET", "health");
    ok(h.audit.length === 0, `${scenario}: audit clean after settle — ${h.audit.join("; ")}`);
    const rows = Object.values(s.boards.byRole).flat();
    ok(rows.every((r) => Number.isInteger(r.points) && r.points >= 0 && r.points <= 100), `${scenario}: points in 0..100`);
    for (const role of Object.keys(s.boards.byRole)) {
      const list = s.boards.byRole[role];
      if (list.length > 1) ok(list.every((r, i) => i === 0 || r.points <= list[i - 1].points) && (list[0].scoreC === list[1].scoreC || list[0].points === 100) && (list.at(-1).scoreC === list.at(-2).scoreC || list.at(-1).points === 0), `${scenario}: ${role} points ordered by score`);
      traded += list.filter((r) => r.scoreC !== list[0].scoreC).length;
    }
    if (round === 1 && late) {
      const ls = await call("GET", "state", {}, late);
      ok(ls.acct?.role, `${scenario}: late joiner dealt in`);
    }
    console.log(`  ${scenario} r${round}: S=${(s.round.settleS / 100).toFixed(2)} neg=${s.round.neg} seats=${rows.length} roles=${Object.entries(s.boards.byRole).map(([k, v]) => `${k}:${v.length}`).join(" ")}`);
  }
  await call("POST", "admin/lobby", { token });
  const fin = await call("GET", "state", {}, players[0]);
  ok(fin.round.status === "final", `${scenario}: final after last round`);
  const top = fin.boards.overall[0];
  ok(top.points > 0 && top.rounds === 2, `${scenario}: overall table banks two rounds`);
  const lateRow = fin.boards.overall.find((r) => r.name.startsWith("Late"));
  ok(lateRow && lateRow.rounds === 2, `${scenario}: late seat scored the rounds it played`);
}

let traded = 0;
for (const sc of SCENARIO_ORDER) await playScenario(sc, sc === "strait" ? 12 : 10, sc === "cartel" ? 2 : 1);

// Round 1 opens with the tutorial phase: the wheel waits tutorialSeconds; later rounds don't.
{
  await call("POST", "admin/session", { token, name: "TutPhase", roundSeconds: 60, spinSeconds: 3, revealSeconds: 2, tutorialSeconds: 120 });
  const p = await call("POST", "join", { name: "TutP", deviceId: "dev-tutphase-xxxxxxxx" });
  const d1 = await call("POST", "admin/deal", { token });
  ok(d1.round.tutorialEndsAt - clock === 120_000 && d1.round.liveAt - clock === 125_000, `round 1 holds 120s for the tutorial (live in ${(d1.round.liveAt - clock) / 1000}s)`);
  clock += 60_000;
  let s = await call("GET", "state", {}, p);
  ok(s.round.status === "spin", "still in the tutorial phase at 60s");
  clock += 66_000;
  s = await call("GET", "state", {}, p);
  ok(s.round.status === "live", `live after tutorial + spin + read (got ${s.round.status})`);
  clock += 61_000;
  await call("GET", "state", {}, p);
  const d2 = await call("POST", "admin/deal", { token });
  ok(d2.round.tutorialEndsAt === clock && d2.round.liveAt - clock === 5_000, "round 2 has no tutorial phase");
}

// The default session: 5 rounds, "random" deals every scenario exactly once.
for (let rep = 0; rep < 3; rep++) {
  await call("POST", "admin/session", { token, name: `Deck${rep}`, roundSeconds: 60, spinSeconds: 3, revealSeconds: 0, tutorialSeconds: 0 });
  await call("POST", "join", { name: `Deck${rep}p`, deviceId: `dev-deck-${rep}-xxxxxxxx` });
  const seen = [];
  for (let r = 0; r < 5; r++) {
    await call("POST", "admin/deal", { token });
    clock += 70_000;
    const ins = await call("GET", "admin/inspect", {}, { token }); // settles the round
    seen.push(ins.world?.scenario);
  }
  ok(new Set(seen).size === 5, `5 default rounds deal all 5 scenarios once (got ${seen.join(",")})`);
}

ok(traded > 20, `students actually traded (${traded} differing scores)`);
console.log(fails ? `\n${fails} FAILURE(S)` : "\napi: all good");
process.exit(fails ? 1 : 0);
