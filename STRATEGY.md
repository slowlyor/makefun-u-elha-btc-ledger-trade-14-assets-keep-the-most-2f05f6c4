# Strategy

## Idea

The practice window trends up most of the way, so the edge is staying
invested rather than timing every wiggle. This bot buys early, holds through
pullbacks, and only exits on a real slide — a 4% trailing stop — then
re-enters only when the asset makes a new high.

## Rules

- **Entry.** Once an asset has 8 closes, buy 33% of total holdings. With
  three assets that puts ~99% of the 1 BTC to work early (fills land at the
  next candle's open).
- **Hold.** While holding, track the highest close since entry (the peak).
  Ordinary pullbacks are ignored.
- **Exit.** Sell 100% when the close falls 4% below the peak close since
  entry. The 4% band is wide enough to survive the practice window's noise
  (15-minute moves are ~0.3–0.5% standard deviation) but cuts a real
  downtrend after a few percent, which is what the score's drawdown term
  punishes.
- **Re-entry.** After an exit, wait 4 steps, then buy again only when the
  close makes a new high over the last 16 closes (a 4-hour Donchian
  breakout), so a falling asset is not caught on the way down.
- **Endgame.** No new entries in the last 8 steps: a late buy would pay the
  0.3% round-trip fee for nothing before the closing sale.

## Ledger

The bot mirrors the replay ledger in BigInt: BTC balance, quantities, latest
closes, and pending orders, with fills applied at the next candle's open
exactly as the rules state. Buy sizes (33% of equity) and sell quantities
(whole position) are therefore computed from the same equity the grader
computes. Signals use float closes derived from the exact integer prices.

## Local result (kit grade-local, practice window 2026-12-01–2026-12-04)

- Final: **1.080437 BTC**
- Score: **1.055476 BTC** (final × (1 − worst drawdown))
- Worst drawdown: **2.31%**
- Trades: 5, rejected: 0

For comparison, the standing v1 entry scored 1.017691 BTC final with a
4.06% drawdown, and the kit's momentum baseline scores 0.620892.
