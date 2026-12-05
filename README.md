# BTC Ledger bot

A slow trend-following bot for the make.fun competition "BTC Ledger: Trade 14
Assets, Keep the Most BTC". It trades ETH, SOL and RAY against BTC on
15-minute candles, starting with 1 BTC of paper money.

Run it with Node 22 or later:

```
node main.ts
```

It reads one JSON candle per line on stdin and writes one JSON decision
(`hold`, `buy` or `sell`) per line on stdout. See `STRATEGY.md` for how it
decides. One file, standard library only, no network, deterministic.
