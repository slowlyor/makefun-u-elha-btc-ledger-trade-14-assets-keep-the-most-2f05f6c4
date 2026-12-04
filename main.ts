// BTC Ledger bot — slow-trend follower with drawdown control.
//
// Idea: the practice window shows all three assets drifting up vs BTC with
// small per-step noise (~0.3-0.45% std) and shallow drawdowns, while the
// one-candle momentum baseline churns 440 trades and burns 0.23 BTC in fees
// for a 0.62 score. So this bot trades rarely: it only buys a confirmed,
// slow uptrend (fast EMA above slow EMA, positive 3h return, not chasing a
// spike), holds through the noise, and exits on trend reversal, a hard
// stop, or a trailing stop. At most 25% of holdings per asset, so at most
// ~75% is ever invested and at least ~25% stays in BTC as a buffer.
//
// Everything is deterministic: no randomness, no clock, no network. Prices
// are compared as floats of log(price) for signals only; the ledger mirror
// (BTC balance, positions, total holdings E) is exact BigInt arithmetic,
// mirroring the replay's own rules, so sizing and fill tracking match.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per 15-min candle,
// exactly one JSON line out per line in, then exit on EOF.

const STEP_MS = 15 * 60_000;
const HOLD = { action: 'hold' } as const;

// --- Strategy parameters (generic, not fitted to one window) ---
const FAST_SPAN = 6; // ~1.5h EMA on log close
const SLOW_SPAN = 24; // ~6h EMA on log close
const WARMUP = 24; // closes needed before any entry
const BUY_PCT = 25; // % of total holdings per asset entry
const SELL_PCT = 100; // always close the whole position
const ENTRY_TREND_GAP = 0.001; // fast EMA must clear slow EMA by 0.1% (log)
const ENTRY_MIN_12 = 0.001; // 3h log return must be at least +0.1%
const ENTRY_MAX_12 = 0.05; // ...and at most +5% (do not chase a spike)
const EXIT_12 = -0.015; // exit when 3h log return falls below -1.5%
const STOP_LOSS = 0.96; // exit when close < 96% of entry fill price
const TRAIL = 0.95; // exit when close < 95% of trailing peak since entry
const REENTRY_COOLDOWN = 12; // steps to wait after an exit before re-entering
const NO_NEW_AFTER_STEP = 280; // stop opening positions near the end

const ONE_E12 = 1_000_000_000_000n;
const START_BTC = 1_000_000_000_000n; // 1 BTC in pBTC

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: bigint; // pBTC committed by a buy (0 for a sell)
}

interface AssetState {
  closes: number[]; // log(close) per candle, in order
  emaFast: number;
  emaSlow: number;
  qty: bigint; // position, 10^-12 units
  lastClose: bigint; // latest close, pBTC per whole unit
  entryLog: number; // log of the fill price that opened the position
  peakLog: number; // highest log close since entry
  pending: Pending | null;
  cooldownUntil: number; // step index (closes.length) before re-entry allowed
}

const assets = new Map<string, AssetState>();
let btcBalance: bigint = START_BTC;

function assetState(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      closes: [],
      emaFast: 0,
      emaSlow: 0,
      qty: 0n,
      lastClose: 0n,
      entryLog: 0,
      peakLog: -Infinity,
      pending: null,
      cooldownUntil: 0,
    };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E = BTC balance + every position at its latest close. */
function totalHoldings(): bigint {
  let e = btcBalance;
  for (const s of assets.values()) {
    if (s.qty > 0n && s.lastClose > 0n) e += (s.qty * s.lastClose) / ONE_E12;
  }
  return e;
}

/** Apply a pending order that fills at this candle's open (this line's open). */
function applyFill(s: AssetState, open: bigint): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (p.side === 'buy') {
    const qty = ((p.spend * 9970n) / 10000n) * ONE_E12 / open;
    if (qty > 0n) {
      s.qty += qty;
      btcBalance -= p.spend;
      s.entryLog = Math.log(Number(open));
      s.peakLog = s.entryLog;
    }
  } else {
    if (s.qty > 0n) {
      const proceeds = ((s.qty * open) / ONE_E12) * 9970n / 10000n;
      btcBalance += proceeds;
      s.qty = 0n;
      s.cooldownUntil = s.closes.length + REENTRY_COOLDOWN;
    }
  }
}

/** Every line of stdin, split on "\n" alone; each is answered before the next is read. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line that cannot be read is answered
 * hold, so the bot stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tMs = t as number;
  const openP = BigInt(open);
  const closeP = BigInt(close);
  if (openP <= 0n || closeP <= 0n) return HOLD;

  const s = assetState(asset);

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected
  // (no candle at the next step) and nothing changed.
  if (s.pending !== null) {
    if (tMs === s.pending.t + STEP_MS) applyFill(s, openP);
    else s.pending = null;
  }

  // Update market view with this candle.
  s.lastClose = closeP;
  const logClose = Math.log(Number(closeP));
  if (s.closes.length === 0) {
    s.emaFast = logClose;
    s.emaSlow = logClose;
  } else {
    const aF = 2 / (FAST_SPAN + 1);
    const aS = 2 / (SLOW_SPAN + 1);
    s.emaFast += aF * (logClose - s.emaFast);
    s.emaSlow += aS * (logClose - s.emaSlow);
  }
  s.closes.push(logClose);
  if (s.qty > 0n && logClose > s.peakLog) s.peakLog = logClose;

  if (s.pending !== null) return HOLD; // one order at a time per asset

  const n = s.closes.length;
  const ret12 = n > 12 ? logClose - s.closes[n - 13] : 0;

  // --- Exit: holding this asset ---
  if (s.qty > 0n) {
    const trendReversed = s.emaFast < s.emaSlow - ENTRY_TREND_GAP;
    const stopHit = logClose < s.entryLog + Math.log(STOP_LOSS);
    const trailHit = logClose < s.peakLog + Math.log(TRAIL);
    const slideHit = ret12 < EXIT_12;
    if (trendReversed || stopHit || trailHit || slideHit) {
      s.pending = { side: 'sell', t: tMs, spend: 0n };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // --- Entry: flat in this asset ---
  if (n < WARMUP) return HOLD;
  if (n > NO_NEW_AFTER_STEP) return HOLD;
  if (n < s.cooldownUntil) return HOLD;
  const trendUp = s.emaFast > s.emaSlow + ENTRY_TREND_GAP;
  const aboveSlow = logClose > s.emaSlow;
  const confirmed = ret12 > ENTRY_MIN_12 && ret12 < ENTRY_MAX_12;
  if (!trendUp || !aboveSlow || !confirmed) return HOLD;
  const spend = (totalHoldings() * BigInt(BUY_PCT)) / 100n;
  if (spend <= 0n || spend > btcBalance) return HOLD; // never over-commit cash
  s.pending = { side: 'buy', t: tMs, spend };
  return { action: 'buy', pct: BUY_PCT };
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
