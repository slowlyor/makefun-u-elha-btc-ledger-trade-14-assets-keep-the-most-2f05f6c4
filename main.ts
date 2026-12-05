// BTC Ledger bot: slow trend-following ledger bot trading ETH, SOL and RAY against BTC.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin, one JSON
// decision per line on stdout, nothing else on either stream. Prices are decimal
// integer strings in pBTC (10^-12 BTC) per whole unit. Every amount below is an
// exact integer (BigInt); no float ever touches a price or a balance.
//
// Strategy, in brief:
//   - Wait for 32 closes so the window has a shape, then enter an asset only when
//     its close prints a new 8-candle high (a slow breakout, not a single up
//     candle), sized 50% of total holdings for ETH and 25% each for SOL and RAY.
//   - Hold through pullbacks. Exit 100% on a 5% trailing stop below the peak close
//     since entry, then re-enter only on a fresh 8-candle high after a 2-step
//     cooldown. No entries in the last 8 steps: an order decided there never fills.
//   - Mirror the replay ledger exactly: the BTC balance, each position's quantity,
//     and each pending order, so a buy is never sized above the BTC the replay will
//     actually let it spend, and room is always left for the assets that have not
//     entered yet (20% of holdings each). An order decided on a line fills at the
//     open of that asset's next candle, with a 0.3% fee; a buy whose quantity floors
//     to 0, or whose asset has no candle at the next step, is rejected and the entry
//     is retried on the next breakout.
//
// Run as: node main.ts   (Node 22 runs this erasable TypeScript as it is.)
// One file, no imports, no network, no randomness: byte-identical reruns.

const STEP_MS = 15 * 60_000;
const TOTAL_STEPS = 288;
const MIN_CLOSES = 32;
const BREAKOUT = 8;
const STOP_PCT = 5n;
const COOLDOWN_STEPS = 2;
const NO_ENTRY_LAST = 8;
const START_BALANCE = 1_000_000_000_000n; // 1 BTC in pBTC
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const SCALE = 1_000_000_000_000n; // pBTC per BTC, and 10^-12 units per whole unit

const WEIGHTS: Record<string, number> = { ETH: 50, SOL: 25, RAY: 25 };

const HOLD = { action: 'hold' } as const;

interface Pending {
  side: 'buy' | 'sell';
  spend: bigint; // buy: pBTC spent at the fill; sell: quantity (10^-12 units) sold
  t: number; // t of the line the order was decided on
}

interface AssetView {
  closes: bigint[];
  peak: bigint; // highest close seen while holding, 0 when flat
  qty: bigint; // position in 10^-12 units
  lastClose: bigint | null;
  pending: Pending | null;
  cooldown: number; // steps left before a re-entry may be decided
  entered: boolean; // a buy has been decided and not rejected since
}

const views = new Map<string, AssetView>();

function view(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { closes: [], peak: 0n, qty: 0n, lastClose: null, pending: null, cooldown: 0, entered: false };
    views.set(asset, v);
  }
  return v;
}

let balance = START_BALANCE; // BTC balance in pBTC
let stepIndex = 0; // 1-based count of distinct candle-close times seen
let lastT = -1;

/** BTC still free for a new buy: balance less the spend of buys waiting to fill. */
function freeBalance(): bigint {
  let free = balance;
  for (const v of views.values()) {
    if (v.pending !== null && v.pending.side === 'buy') free -= v.pending.spend;
  }
  return free;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const v of views.values()) {
    if (v.qty > 0n && v.lastClose !== null) e += (v.qty * v.lastClose) / SCALE;
  }
  return e;
}

/**
 * Settle the pending order of one asset against the line just read. An order
 * decided on a line fills at the open of that asset's next candle, i.e. on the
 * line whose t is exactly pending.t + 15 minutes. A later line means the asset
 * had no candle at the next step, so the order was rejected and nothing changed.
 */
function settle(v: AssetView, t: number, open: bigint): void {
  const p = v.pending;
  if (p === null) return;
  v.pending = null;
  if (t !== p.t + STEP_MS) {
    // Rejected (no candle at the next step): the entry may be tried again.
    if (p.side === 'buy') v.entered = false;
    return;
  }
  if (p.side === 'buy') {
    const qty = ((p.spend * FEE_NUM) / FEE_DEN) * SCALE / open;
    if (qty > 0n) {
      v.qty += qty;
      balance -= p.spend;
    } else {
      // Rejected at the fill (zero quantity): retry on the next breakout.
      v.entered = false;
    }
  } else {
    const q = p.spend < v.qty ? p.spend : v.qty;
    if (q > 0n) {
      balance += ((q * open) / SCALE) * FEE_NUM / FEE_DEN;
      v.qty -= q;
    }
  }
}

/** The decision for one candle line. */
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
  const closeBn = BigInt(close);
  const openBn = BigInt(open);
  const v = view(asset);

  if (t !== lastT) {
    stepIndex += 1;
    lastT = t;
  }
  settle(v, t, openBn);
  v.closes.push(closeBn);
  v.lastClose = closeBn;

  // Trailing stop: while holding, a close 5% below the peak close since entry
  // sells the whole position. The peak only moves up, never down.
  if (v.qty > 0n) {
    if (closeBn > v.peak) v.peak = closeBn;
    if (v.peak > 0n && closeBn * 100n < v.peak * (100n - STOP_PCT)) {
      v.pending = { side: 'sell', spend: v.qty, t };
      v.cooldown = COOLDOWN_STEPS;
      v.entered = false;
      v.peak = 0n;
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  if (v.pending !== null) return HOLD;
  if (v.cooldown > 0) {
    v.cooldown -= 1;
    return HOLD;
  }
  if (v.entered) return HOLD;

  // Entry: enough history, not in the last 8 steps, and a new 8-candle high.
  const stepsLeft = TOTAL_STEPS - stepIndex;
  if (v.closes.length < MIN_CLOSES || stepsLeft <= NO_ENTRY_LAST) return HOLD;
  const hist = v.closes;
  let high = true;
  for (let i = hist.length - BREAKOUT; i < hist.length - 1; i++) {
    if (closeBn < hist[i]) {
      high = false;
      break;
    }
  }
  if (!high) return HOLD;

  const weight = WEIGHTS[asset];
  if (weight === undefined || weight <= 0) return HOLD;
  const e = totalHoldings();
  if (e <= 0n) return HOLD;
  // Size from total holdings, but never above the free BTC balance, and always
  // leave 20% of holdings per asset that has not entered yet, so a later
  // breakout is never priced out of the 20% minimum trade size.
  let spend = (e * BigInt(weight)) / 100n;
  let notEntered = 0;
  for (const [name, other] of views) {
    if (name !== asset && !other.entered && other.qty === 0n) notEntered += 1;
  }
  // Assets never seen yet have no view: count the known universe of three.
  const unseen = 3 - views.size;
  const reserve = ((BigInt(notEntered + unseen) * 20n * e) / 100n);
  const avail = freeBalance() - reserve;
  if (spend > avail) spend = avail;
  if (spend <= 0n) return HOLD;
  const pct = Number((spend * 100n) / e);
  if (pct < 20 || pct > 100) return HOLD;
  v.pending = { side: 'buy', spend: (e * BigInt(pct)) / 100n, t };
  v.entered = true;
  v.peak = closeBn;
  return { action: 'buy', pct };
}

/** Every line of stdin, split on "\n" alone; each is answered before the next. */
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

async function main(): Promise<void> {
  for await (const line of stdinLines()) {
    process.stdout.write(JSON.stringify(decide(line)) + '\n');
  }
}

main();
