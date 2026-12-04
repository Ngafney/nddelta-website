# NDTC · CRUDE — the Notre Dame Trading Competition electronic game

Click-trading on crude oil, a call and a put, through wars, cartel fights and
a negative-price crash. Every round a slot machine deals each seat a role,
and each role is scored on what that job is actually paid for.

Served at **nddelta.com/ndtceg** · projector at `/ndtceg/board` · host at `/ndtceg/admin` (password `123` until changed).

## The market

| book | pays at the bell | tick |
| --- | --- | --- |
| **CRUDE** | spot S | $1.00 |
| **CALL** | max(S − K, 0) | $0.50 |
| **PUT** | max(K − S, 0) | $0.50 |

One contract = 100 barrels. K is set near the opening spot (nearest $5).
Spot follows a hidden, seeded path: **spot = fair value μ + an
Ornstein–Uhlenbeck wobble X**. μ is a slow random walk (~±$2 over 7 minutes)
that the round's **shocks** jump: headlines that land at scripted seconds and
glide in over a few seconds. X mean-reverts to zero (θ = 0.06/s, half-life
≈ 11 s, typical size ±60¢): order flow pushes price around, but it doesn't stay
pushed. Players see each headline when it lands, never
its size. Settlement = spot at the bell.

**Negative oil.** Prices are floored at $0 until the exchange enables negative
prices (scripted in *Black Swan*, or the host's button). Then the crude ladder
extends to −$60, the put's range grows, and the option theo is Bachelier
(normal), which is what CME switched to in April 2020.

### Scenarios (host picks per round, or random)

| scenario | what happens |
| --- | --- |
| Choppy Tape | 4–6 small headlines, ±$2–6 |
| Strait Crisis | navy drills → tanker seized → **blockade (+$18–32)** → reserve release or sabotage → maybe ceasefire |
| Black Swan | virus → lockdowns → price war → storage full → **negative prices enabled** → crash to −$15…−$45 |
| Whipsaw | hurricane +$12–20, then it veers out to sea −$15–26 |
| Cartel Games | surprise cut or no-deal, then defections |

The host can also fire any shock live (presets or custom headline + $ jump).

## Roles

Every role starts each round worth **$1,000,000** at opening spot.

| role | kit | edge | round score |
| --- | --- | --- | --- |
| **Oilfield Operator** | 2,000 bbl in the tank, ~10,000 more arriving by truck + cash | dispatch board: the trucks landing in the next 45 s | execution (each fill vs spot / theo when it traded) − $8 × time-averaged barrels outside 90–110% hedged against the tank |
| **Market Maker** | 2,000 bbl + cash + $500k credit | can show size on credit | P&L + rebates: $20/s per book at best bid *or* offer (≥5 lots), $60/s for both inside $2 (crude) / $1 (options) |
| **Hedge Fund Analyst** | all cash | model call of where spot is a fifth of the round ahead (84 s in a 7-min round; reads fair value: 65% right on direction when news is coming, small "no signal" call otherwise, capped at 25% of spot, never negative before the unlock) + whispers ~15 s before headlines | P&L + $20 per lot taken (cap $40k); limit orders are allowed, they just don't earn the bonus |

**Operators: production and the hedge band.** Production is a compound
Poisson process: P(t) = P₀ + Σᵢ₌₁^N(t) Xᵢ with P₀ = 2,000 bbl, N(t) ~ Poisson(λt),
truck sizes Xᵢ ∈ {100, 200, 300} bbl w.p. {.5, .3, .2} (E[X] = 170), and
λ = (10,000 − P₀) / (E[X]·T), so expected production is exactly 10,000 bbl
(sd ≈ 1,300). Every operator in a round shares one field. The score has two
parts, and neither depends on which way oil went:
execution = Σ (fair at the fill − fill price) × signed barrels (fair = spot for
crude, Bachelier theo for options), and the band penalty =
$8 × (1/span) ∫ max(0, |net delta| − 10% × tank) dt, where net delta = tank +
futures + option deltas. Trucks keep landing, so staying in the band means
hedging as the oil arrives; the dispatch board shows the next trucks so you
can hedge just ahead of them.

The analyst bonus is kept under half a 50¢ option tick ($25/lot), so churning
a round trip across the tightest spread costs more than it earns.

**Points.** Each round, seats are ranked within their role: best 100, worst 0,
evenly between, ties share. The session table is the sum of points, so a seat
that joins late just has nothing for the rounds it missed. Roles are dealt to
match the mix (default 1:1:1) and to minimise repeats, so over three rounds
almost everyone plays all three.

## Sessions, seats, late entry

- **New session**: name, rounds, seat size (1 = individuals, 2–4 = teams
  sharing one account), round length, spin length, default scenario, role mix,
  bots, theo on/off, late entry.
- People can join any time. Mid-round, a new seat is dealt in immediately
  (the role the room is shortest of) with a kit at current spot. Late entry
  can be turned off.
- Host flow: **DEAL** → wheel spins → live → bell (auto) → **LOBBY** → DEAL … → **FINISH SESSION** (podium).

## Bots (light, dumb on purpose)

- **House makers** (0–6): quote every book around spot from N seconds ago
  (±$1.20–3.80 around it on crude, a few lots). Slow by design: after a shock their
  quotes are free money.
- **Flow desks** (0–6): random market orders, 1–6 lots. Pure noise.

Neither earns rebates or appears on any table.

## Margin

W(S) = cash + Σ pos·payoff(S)·100 − resting reserves, checked over every
settlement S in [floor, $160] (exactly, at the kinks). An order is accepted if
min W ≥ −credit **or** it doesn't make min W worse, so a producer under water
after the floor drops can still hedge. This is not a no-bankruptcy guarantee:
unhedged barrels can genuinely end below zero, as they did in 2020.

## Run it

```bash
cd ndtceg
npm install
npm run build              # → ../public/ndtceg
KV_FORCE_MEMORY=1 node serve.js   # app + API: http://localhost:8090/ndtceg/
```

**For the live event, run it from one laptop** (`start-public.ps1` on Windows:
builds, starts `serve.js` in memory mode, opens a Cloudflare tunnel). One
process holds the market in memory: every trade is atomic, polling is free,
and there is no Redis bill. On Vercel the game works through Upstash, but 60
players polling every 650 ms is a lot of Redis commands.

Dev with hot reload: `npm run api` (API on :3510) + `npm run dev` (Vite on :5190).

## Tests

```bash
npm test     # market model (paths, parity, 65% accuracy), engine (margin, negatives,
             # luck-stripping, points, dealing), and a full API session through
             # every scenario with bots, late joiners and a host shock
```

## Files

    shared/rules.js     roles, books, scoring constants, defaults, copy
    shared/market.js    scenarios + shock deck, the path, Bachelier, analyst + storage signals
    shared/engine.js    matching, margin, meters (rebates, risk, luck), settlement, points, dealing
    server/handler.js   sessions, rounds, spin, bots, shocks, views, admin
    src/                React app: floor, slot machine, ladders, chart, board, control room
