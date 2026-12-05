# Strategy

A slow trend-following ledger bot trading ETH, SOL and RAY against BTC on
15-minute candles. It starts with 1 BTC of paper money and never trades more
than the BTC balance it actually holds.

## Entry

- Wait for 32 closes before anything is decided, so the window has a shape.
- Enter an asset only when its close prints a new 8-candle high (higher than
  every one of the previous 7 closes). A single up candle is not enough.
- Size from total holdings: 50% for ETH, 25% for SOL, 25% for RAY. The size is
  capped by the free BTC balance, and 20% of holdings is always reserved per
  asset that has not entered yet, so a later breakout is never priced out of
  the 20% minimum trade size.
- No entries in the last 8 steps: an order decided there never fills.

## Exit

- Hold through pullbacks. A close 5% below the peak close since entry sells
  the whole position (trailing stop).
- After a stop-out, re-enter only on a fresh 8-candle high, after a 2-step
  cooldown.

## Ledger

The bot mirrors the replay ledger exactly, in BigInt: the BTC balance, each
position's quantity, and each pending order. An order decided on a line fills
at the open of that asset's next candle with a 0.3% fee; a fill whose quantity
floors to 0, or an asset with no candle at the next step, is a rejection, and
the entry is retried on the next breakout. No floats touch a price or a
balance, and the bot is deterministic: identical input gives identical output.
