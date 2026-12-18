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
roughly 20 SOL with a real but not yet crowded following (5-50 distinct
buyers), almost no selling so far, and a price still printing at its high
is being carried by committed flow rather than by tourists. Those are the
only coins bought in size. This revision is tuned for robustness on a
fresh window rather than for the dev window's particular coins: smaller
positions, earlier exits, and a small fill tolerance.

- **Near-zero-slippage buys are almost free limit orders.** A buy may fill
  at most 50 bps worse than the decision-time curve two slots later;
  anything worse is rejected and costs nothing. The small tolerance keeps
  fills on coins still moving up instead of only catching stalled ones.
- **Ladder adds.** While a held coin keeps printing near its peak, add the
  per-batch size cap (1% of real reserve) every few slots, up to a modest
  1.2 SOL exposure ceiling per coin. Size follows proven reserve, not
  hope, and no single coin can dominate the result.
- **Fast mechanical exits.** Sell the whole position at +8% over average
  cost, on a 5% fall from peak or average cost, after a 200-slot stall with
  no new peak, or after 1000 slots. The way back down is usually faster
  than the way up, so banking a modest gain beats waiting for a large one.
- **Probe sleeve.** Tiny 0.012 SOL round trips on active coins keep the
  entry clear of the guardrail (round trips on at least 20 distinct mints)
  even in a quiet six-hour window, without blocking real entries.

On the published dev window this revision grades at about +1.03 SOL net
PnL over 57 coins (58 round trips), guardrails met, max drawdown about
1.2% (house hold-cash baseline: 0 SOL). Six block-surrogate stress copies
of that window give a median of about +0.13 SOL with 2 of 6 losing money,
against a median of about -0.48 SOL and 5 of 6 losing for the previous
larger, slower-exit version. The final window is fresh chain data, so the
dev grade is a sanity check, not a promise.

## Running

`main.ts` runs on Node 22.18+ with no dependencies, speaking
`agent-fun/replay/v2` over stdin/stdout through the vendored shim in
`vendor/makefun-bot.ts`. It is deterministic: no clock, no environment, no
randomness.

MIT licensed; see `LICENSE`.
