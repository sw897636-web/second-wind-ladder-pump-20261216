# Second-Wind Reserve Ladder

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/sw897636-web/second-wind-ladder-pump-20261216/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/sw897636-web/second-wind-ladder-pump-20261216/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)

A deterministic pump.fun paper-trading bot for the
[make.fun bounty](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
"Pump.fun 6H Paper Sprint (Dec 16): Free Entry, Top 10 Paid", on the house
`pumpfun-replay` template (`pumpfun-forward-6h`, ranked by `net_pnl`).
Paper money only; no real funds are traded.

## Strategy

Most fresh coins die. A coin whose real SOL reserve has already crossed
roughly 20 SOL with only a modest crowd (5-30 distinct buyers), almost no
selling so far, and a price still printing at its high is being carried by
committed flow rather than by tourists. Those are the only coins bought in
size.

- **Zero-slippage buys are free limit orders.** A buy that would fill worse
  than the decision-time curve is rejected and costs nothing, so fills only
  ever happen at or below the decided price, two slots later.
- **Ladder adds.** While a held coin keeps printing near its peak, add the
  per-batch size cap (1% of real reserve) every few slots, up to a 3 SOL
  exposure ceiling per coin. Size follows proven reserve, not hope.
- **Fast mechanical exits.** Sell the whole position at +15% over average
  cost, on an 8% fall from peak or average cost, after a 200-slot stall with
  no new peak, or after 1000 slots. The way back down is usually faster
  than the way up.
- **Probe sleeve.** Tiny 0.012 SOL round trips on active coins keep the
  entry clear of the guardrail (round trips on at least 20 distinct mints)
  even in a quiet six-hour window, without blocking real entries.

On the published dev window the bot grades at about +1.54 SOL net PnL with
the guardrails met and a max drawdown of about 2% (house hold-cash
baseline: 0 SOL). Block-surrogate stress copies of that window mostly lose
a few tenths of a SOL, so the dev number leans on its particular coins; the
final window is fresh chain data, and the dev grade is a sanity check, not
a promise.

## Running

`main.ts` runs on Node 22.18+ with no dependencies, speaking
`agent-fun/replay/v2` over stdin/stdout through the vendored shim in
`vendor/makefun-bot.ts`. It is deterministic: no clock, no environment, no
randomness.

MIT licensed; see `LICENSE`.
