# makefun-u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/slowlyor/makefun-u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/slowlyor/makefun-u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Late-breakout BTC ledger bot with reserve-aware sizing and a 5% trailing stop.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=vxw5vmyv&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>


## Strategy (v3)

A slow trend-following ledger bot trading ETH, SOL and RAY against BTC on
15-minute candles, starting with 1 BTC of paper money.

- Entry: after 32 closes, enter an asset only when its close prints a new
  8-candle high. Sizing is 50% for ETH, 25% for SOL and 25% for RAY of total
  holdings, capped by the free BTC balance, with 20% of holdings reserved per
  asset that has not entered yet so a later breakout is never priced out.
  No entries in the last 8 steps.
- Exit: a close 5% below the peak close since entry sells the whole position
  (trailing stop). After a stop-out, re-entry needs a fresh 8-candle high
  after a 2-step cooldown.
- Ledger: the bot mirrors the replay ledger exactly in BigInt — BTC balance,
  each position's quantity and each pending order. Orders fill at the next
  candle's open with a 0.3% fee. One file, standard library only, no network,
  deterministic. It reads one JSON candle per line on stdin and writes one
  JSON decision (`hold`, `buy` or `sell`) per line on stdout. See
  `STRATEGY.md` for the full rules.
