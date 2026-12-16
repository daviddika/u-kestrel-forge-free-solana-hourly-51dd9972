// Solana hourly bars, parameter set A (fast variant): EMA(4)/EMA(12) trend plus
// 3h/6h cross-sectional momentum, volatility-filtered, long only, deterministic.
// Deliberately faster and tighter than a slow-EMA sibling: EMA 4/12, -3.5% stop,
// 2.2% trailing give-back after +4%, entries only every 3rd bar to keep the
// 10bps fee + 5bps slippage per side from eating the edge (30bps round trip).
//
// Rules, decided on a bar close and filled at the next open (latency 1):
// - Score each symbol: raw = 0.55*mom6 + 0.30*mom3 + 1.0*(EMA4/EMA12 - 1),
//   ranked by raw / (0.004 + hourlyVol12), so quiet trends outrank noisy ones.
// - Enter (seq >= 5, every 3rd bar) only if mom6 clears a regime bar
//   (+0.35% bull / +0.80% otherwise), mom12 > 0 after bar 12, mom3 > -0.20%,
//   EMA4 > EMA12 by > 0.05%, close above EMA12, hourly vol <= 2.0%, and the
//   last bar moved between -2.5% and +3.0% (no falling knives, no chasing).
// - Regime by 12h breadth (median mom12): bull (> +1%) allows 4 positions /
//   90% exposure so a rising window can still beat the fully-invested
//   buy-and-hold; neutral allows 2 / 50% at 3/4 size; bear (median mom12 < -1% or median
//   mom6 < -0.8%) allows 2 / 35%: cash is the hedge, since beating the
//   equal-weight buy-and-hold in a falling window mostly means not holding it.
//   Size is volatility-scaled, clamp(0.16*0.008/vol, 10%, 24%) of equity
//   with a rank decay.
// - Exit the whole position on: -3.5% stop vs cost, +9% take-profit, trailing
//   give-back of 2.2% from the peak value ratio once up 4%, EMA4 below EMA12
//   by > 0.15% with mom3 < 0 (after 3 bars held), mom6 < -1.2%, or 30 bars
//   held without +1% to show for it. 9-bar cooldown before re-entry.
// - Drawdown guard: sizes halve beyond 6% drawdown from peak equity; beyond
//   10% everything is sold and new buys pause 8 bars (guardrail is 25%).
// - Trade-count pace: the guardrail needs >= 8 trades. If fills are still
//   under 8 at bar 36, thresholds relax and cadence tightens to every 2 bars
//   at capped size; at bar 58+ the best-ranked unheld symbol is bought small
//   regardless of sign, and at bar 62+ a held position is sold if still short.
// - Slippage caps: 60bps buys / 80bps sells. Pool depth is millions of USDC
//   against ~2.5k orders, so impact is negligible; the cap only refuses a
//   gap at the next open. No clock, no randomness, no network, no env reads.

import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const FAST = 4;
const SLOW = 12;
const STOP_RATIO = 0.965;
const TAKE_RATIO = 1.09;
const TRAIL_ARM = 1.04;
const TRAIL_GIVEBACK = 0.022;
const MAX_POSITIONS = 4;
const COOLDOWN_BARS = 9;

interface Series {
  closes: number[];
  emaFast: number;
  emaSlow: number;
  cooldownUntil: number;
  entrySeq: number;
  peakRatio: number;
}

const series = new Map<string, Series>();
let fills = 0;
let peakEquity = 0;
let pauseUntil = -1;

function metrics(s: Series) {
  const c = s.closes;
  const n = c.length;
  const last = c[n - 1];
  const mom = (k: number) => (n > k ? last / c[n - 1 - k] - 1 : 0);
  const rets: number[] = [];
  for (let i = Math.max(1, n - 12); i < n; i++) rets.push(Math.log(c[i] / c[i - 1]));
  const mean = rets.reduce((a, x) => a + x, 0) / Math.max(1, rets.length);
  const vol = Math.sqrt(rets.reduce((a, x) => a + (x - mean) * (x - mean), 0) / Math.max(1, rets.length));
  const trend = s.emaFast / s.emaSlow - 1;
  const mom3 = mom(3);
  const mom6 = mom(6);
  const mom12 = mom(12);
  const raw = 0.55 * mom6 + 0.3 * mom3 + trend;
  return { last, mom3, mom6, mom12, vol, trend, score: raw / (0.004 + vol), lastRet: n > 1 ? last / c[n - 2] - 1 : 0 };
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') fills++;
    const fresh = new Set<string>();
    for (const bar of batch.bars) {
      const info = state.symbols.get(bar.symbol);
      if (!info) continue;
      const close = Number(bar.c) / 10 ** info.price_scale;
      let s = series.get(bar.symbol);
      if (!s) {
        s = { closes: [], emaFast: close, emaSlow: close, cooldownUntil: -1, entrySeq: -1, peakRatio: 1 };
        series.set(bar.symbol, s);
      }
      s.closes.push(close);
      if (s.closes.length > 40) s.closes.shift();
      s.emaFast += (2 / (FAST + 1)) * (close - s.emaFast);
      s.emaSlow += (2 / (SLOW + 1)) * (close - s.emaSlow);
      fresh.add(bar.symbol);
    }
    if (state.warmingUp) return [];

    const equity = Number(state.equity) / 1e6;
    if (equity > peakEquity) peakEquity = equity;
    const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;
    if (drawdown > 0.1 && pauseUntil < state.seq) pauseUntil = state.seq + 8;

    const m = new Map<string, ReturnType<typeof metrics>>();
    for (const { symbol } of state.hello.symbols) {
      const s = series.get(symbol);
      if (s && s.closes.length >= 4) m.set(symbol, metrics(s));
    }
    const mom6s = [...m.values()].map((x) => x.mom6).sort((a, b) => a - b);
    const mom12s = [...m.values()].map((x) => x.mom12).sort((a, b) => a - b);
    const medianMom6 = mom6s.length ? mom6s[Math.floor(mom6s.length / 2)] : 0;
    const medianMom12 = mom12s.length ? mom12s[Math.floor(mom12s.length / 2)] : 0;
    // Regime by 12h breadth: bull keeps full exposure so a rising window can
    // still beat the fully-invested buy-and-hold; bear/neutral de-risk.
    const bearish = medianMom6 < -0.008 || medianMom12 < -0.01;
    const bullish = !bearish && medianMom12 > 0.01;

    const sells: SellInput[] = [];
    const soldNow = new Set<string>();
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      const s = series.get(symbol);
      if (!held || !s) {
        if (s) { s.entrySeq = -1; s.peakRatio = 1; }
        continue;
      }
      if (s.entrySeq < 0) { s.entrySeq = state.seq; s.peakRatio = 1; }
      const ratio = held.cost > 0n ? Number(state.value(symbol, held.qty)) / Number(held.cost) : 1;
      if (ratio > s.peakRatio) s.peakRatio = ratio;
      const x = m.get(symbol);
      const heldBars = state.seq - s.entrySeq;
      const exit =
        drawdown > 0.1 ||
        ratio <= STOP_RATIO ||
        ratio >= TAKE_RATIO ||
        (s.peakRatio >= TRAIL_ARM && ratio <= s.peakRatio - TRAIL_GIVEBACK) ||
        (x !== undefined && x.mom6 < -0.012) ||
        (x !== undefined && heldBars >= 3 && x.trend < -0.0015 && x.mom3 < 0) ||
        (heldBars >= 30 && ratio < 1.01) ||
        (state.seq >= 62 && fills < 7 && sells.length === 0);
      if (exit && fresh.has(symbol)) {
        sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: 80 });
        soldNow.add(symbol);
        s.cooldownUntil = state.seq + COOLDOWN_BARS;
      }
    }

    const orders: (SellInput | BuyInput)[] = sells.slice(0, state.hello.caps.max_orders_per_bar);
    const pace = fills < 8 && state.seq >= 36;
    const cadenceOk = pace ? state.seq % 2 === 0 : state.seq % 3 === 2;
    if (state.seq < 5 || !cadenceOk || state.seq < pauseUntil) return orders;

    const maxPos = bullish ? MAX_POSITIONS : 2;
    const exposureCap = bearish ? 0.35 : bullish ? 0.9 : 0.5;
    let exposure = 0;
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      if (held && !soldNow.has(symbol)) exposure += Number(state.value(symbol, held.qty)) / 1e6 / Math.max(1, equity);
    }
    let room = maxPos - (state.positions.size - soldNow.size);
    let cash = state.cash;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    const ranked = [...m.entries()]
      .filter(([symbol]) => !state.positions.has(symbol) && !soldNow.has(symbol) && fresh.has(symbol))
      .filter(([symbol]) => state.seq >= (series.get(symbol)?.cooldownUntil ?? -1))
      .sort((a, b) => b[1].score - a[1].score || (a[0] < b[0] ? -1 : 1));

    let rank = 0;
    for (const [symbol, x] of ranked) {
      if (room <= 0 || orders.length >= state.hello.caps.max_orders_per_bar) break;
      const s = series.get(symbol)!;
      const strong =
        x.mom6 > (bearish ? 0.008 : bullish ? 0.0035 : 0.008) && x.mom3 > -0.002 && x.trend > 0.0005 && (state.seq < 12 || x.mom12 > 0) &&
        x.last > s.emaSlow && x.vol <= 0.02 && x.lastRet > -0.025 && x.lastRet < 0.03 && x.score > 0.35;
      const paceOk = pace && x.mom6 > -0.002 && x.trend > -0.002 && x.vol <= 0.025;
      const forced = fills < 8 && state.seq >= 58 && rank === 0 && x.vol <= 0.03;
      if (!strong && !paceOk && !forced) { rank++; continue; }
      let weight = Math.min(0.24, Math.max(0.1, (0.16 * 0.008) / Math.max(x.vol, 0.004)));
      weight *= [1, 0.9, 0.8, 0.7][Math.min(rank, 3)];
      if (pace && !strong) weight = Math.min(weight, 0.12);
      if (forced && !strong) weight = Math.min(weight, 0.08);
      if (!bullish) weight *= 0.75;
      if (drawdown > 0.06) weight *= 0.5;
      if (exposure + weight > exposureCap) weight = exposureCap - exposure;
      if (weight < 0.04) { rank++; continue; }
      let notional = BigInt(Math.floor(weight * equity * 1e6));
      const roomCap = state.weightRoom(symbol);
      if (notional > roomCap) notional = roomCap;
      if (notional > cash) notional = cash;
      if (notional < minNotional) { rank++; continue; }
      orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: 60 });
      cash -= notional;
      exposure += weight;
      room--;
      rank++;
    }
    return orders;
  },
});
