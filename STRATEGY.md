# STRATEGY.md — BTC Ledger bot

## Summary

A slow-trend follower with drawdown control. It buys only a confirmed
uptrend, holds through 15-minute noise, and exits on trend reversal, a hard
stop, or a trailing stop. It trades rarely on purpose: every trade pays a
0.3% fee and fills at the next candle's open, so churning is the main way
to lose BTC. At most 25% of total holdings goes into any one asset, so at
most ~75% is ever invested and at least ~25% stays in BTC as a buffer.

## Signals (per asset: ETH, SOL, RAY, each quoted in BTC)

All signals use log closes, so they are scale-free across assets.

- **Trend:** fast EMA (span 6 candles, ~1.5h) vs slow EMA (span 24 candles,
  ~6h) on log close. Uptrend = fast EMA above slow EMA by at least 0.1%
  (log gap 0.001); downtrend = fast EMA below slow EMA by the same gap.
- **Confirmation:** the 12-candle (~3h) log return must be positive but
  modest: above +0.1% and below +5%. The lower bound confirms the move is
  real; the upper bound refuses to chase a spike that has already run.
- **Regime:** the close must also sit above the slow EMA — no buying into a
  price that is already below its 6h average.

## Entry

When flat in an asset, at least 24 closes of history exist, no re-entry
cooldown is active, and the trend + confirmation + regime conditions all
hold, buy **25% of total holdings** (E = BTC balance + positions at latest
close). One position per asset at a time; at most one pending order per
asset. No new entries after step 280 of the window (a fill that late has no
time to pay for its fee).

## Exit

When holding an asset, sell the **whole position** (100%) on the first of:

- **Trend reversal:** fast EMA falls below slow EMA by the 0.1% gap.
- **Hard stop:** close falls below 96% of the entry fill price.
- **Trailing stop:** close falls below 95% of the highest close since entry.
- **Slide:** the 12-candle log return drops below −1.5%.

After an exit fills, the asset is on a 12-step re-entry cooldown, so a
single whipsaw cannot flip the bot in and out repeatedly.

## Bookkeeping

The bot mirrors the replay's ledger in exact integer arithmetic (BigInt):
BTC balance, each position's quantity, and total holdings E. A pending
order is assumed filled at the next candle's open only when the next line
for that asset arrives exactly one step (15 min) later; otherwise the
order was rejected and the mirror is left unchanged. A buy is only sent
when its spend fits inside the actual BTC balance, so a buy is never
rejected for insufficient funds.

## What it does not do

- No randomness, no clock, no network: fully deterministic, so its two
  grading runs always agree.
- No leverage, no shorting, no all-in bets, no per-candle flipping.
- No overfitting to the practice window: every parameter is a round,
  generic value (EMA spans, 3% stop, 4% trail, 25% sizing); the final
  window is unseen, so the bot is built to follow whatever trend it finds
  there — up or down — rather than to replay the practice window's moves.
