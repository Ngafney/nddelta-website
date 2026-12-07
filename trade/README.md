# Trading Floor (`/trade`)

A phone-first trading app for live rooms. Players join at `nddelta.com/trade`, the host runs the
room at `nddelta.com/trade/admin` (password `123`, or `TRADE_ADMIN_PASSWORD` if set).

## What it does

- **Person-to-person trade requests.** Pick buy or sell, an asset, units, a price and a counterparty.
  They accept, decline or counter. Requests expire (3 minutes by default).
- **Host sets everything.** Starting cash, any number of custom-named assets, options on them
  (cash-settled calls and puts), all addable mid-round. Assets can carry a hidden answer that only the
  host sees, for Fermi games; there is a built-in deck of Fermi questions and random draws (dice,
  coins, cards).
- **Settlement.** The host settles an asset at a value; holders are paid, shorts pay, and options on
  it settle automatically.
- **Margin.** Off by default (you can't spend cash or sell units you don't have). The host can turn
  it on for everyone, which Fermi games with no starting units need.
- **Trade or tighten.** The host picks an asset, a size and timers. Everyone goes to an auction
  screen and bids a bid-ask width; bids are public and each must be tighter than the best. When the
  host stops it or the timer ends, the tightest bidder quotes a bid and an ask no wider than they
  bid, and everyone else must sell at the bid or buy at the ask (a coin is flipped for anyone who
  doesn't pick). These trades ignore the margin rule, so the market maker can go negative.

## Limits on scripts and spam

- 10 trade requests a minute per player, enforced on the server.
- More than 5 in a minute and the people who received them see a **Report spam** button for the next
  2 minutes. Two different people reporting blocks the sender from sending for 2 minutes, then it
  resets. The sender can still accept requests while blocked.
- Sending, accepting, bidding and quoting only work from the page: the server checks browser
  headers, a per-player counter and one-time code, and proof of a real tap or key press for each
  action. This stops curl, Python and console loops. It does not stop someone driving a real browser
  with an automation tool; the rate limit and spam reports are the backstop for that.

## Layout

| Path | What |
|---|---|
| `shared/engine.js` | All the rules, as pure functions on one JSON room document |
| `shared/proof.js` | Tap proof (pure-JS SHA-256) shared by page and server |
| `shared/fermi.js` | Fermi question deck and random draws |
| `server/handler.js` | API routes, auth, the browser gate |
| `server/kv.js` | Storage: Upstash Redis in production, memory + file locally |
| `src/` | React app (`App.jsx` players, `Tot.jsx` trade or tighten, `Admin.jsx` host) |
| `../api/trade/router.mjs` | Vercel function entry |

## Run it

```
npm install
npm test              # rules and API tests
npm run build         # builds into ../public/trade
node serve.js         # http://localhost:8092/trade  (one process, in-memory)
```

For development with hot reload: `npm run api` and `npm run dev` in two terminals.
Add `?dev=anything` to the URL to give a browser tab its own player identity.

On Vercel it uses the same Upstash database as the other games (keys `trade:room`,
`trade:room:v`). Every player polls about once a second, so a big room uses a lot of Upstash
commands; for a large live room, `node serve.js` on one laptop behind a tunnel is cheaper.
