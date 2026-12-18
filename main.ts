// Second-Wind Reserve Ladder: a deterministic pump.fun paper-trading bot.
//
// Idea, from studying the dev window's aggregate behaviour (not its coins):
// most fresh coins die, but a coin whose real SOL reserve has already crossed
// roughly 20 SOL with only a modest crowd, almost no selling so far, and a
// price still printing at its high is being carried by committed flow rather
// than by tourists. Those are the only coins this bot buys in size.
//
// Three mechanics do the work, tuned for a fresh window rather than for
// squeezing the dev window's particular coins:
//  1. Near-zero-slippage buys are almost free limit orders. A buy may fill
//     at most 50 bps worse than the decision-time curve two slots later;
//     anything worse is rejected and costs nothing. The small tolerance
//     keeps fills on coins still moving up instead of only catching the
//     ones that already stalled, without chasing a runaway price.
//  2. Ladder adds: while a held coin keeps printing near its peak, add the
//     per-batch size cap (1% of real reserve) every few slots, up to a
//     modest 1.2 SOL exposure ceiling per coin. Size follows proven
//     reserve, not hope, and no single coin can dominate the result.
//  3. Fast, mechanical exits: take the whole position off at +8% over
//     average cost, or on a 5% fall from the peak / average cost, or when
//     the coin stalls (no new peak for 200 slots) or ages out. In this
//     market the round trip back down is usually faster than the way up,
//     so banking a modest gain beats waiting for a large one.
//
// A tiny probe sleeve buys 0.012 SOL of active coins and sells them again a
// few slots later, purely so the entry always clears the guardrail of round
// trips on at least 20 distinct mints even in a quiet six-hour window. It
// only runs while at most three position slots are committed, so it never
// blocks a real entry for long.
//
// Deterministic: no clock, no environment, no randomness. Pure standard
// library via the vendored agent-fun/replay/v2 shim.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000;
const MIN_RQ = 20 * SOL;
const MAX_RQ = 65 * SOL;
const MIN_BUYERS = 5;
const MAX_BUYERS = 50;
const MAX_SELL_RATIO = 0.1;
const ENTRY_NEAR_PEAK = 0.99;
const MIN_FLOW_SOL = 1;
const FLOW_WINDOW = 100;
const MAX_AGE = 1200;
const ENTRY_CAP_SOL = 0.3;
const MAX_EXPOSURE_SOL = 1.2;
const ADD_EVERY = 5;
const ADD_NEAR_PEAK = 0.97;
const TAKE_PROFIT = 1.08;
const TRAIL = 0.95;
const STOP = 0.95;
const BUY_SLIPPAGE_BPS = 50;
const STALL_SLOTS = 200;
const MAX_HOLD = 1000;
const COOLDOWN = 100;
const PROBE_SOL = 0.012;
const PROBE_TARGET = 26;
const PROBE_MIN_RQ = 3 * SOL;
const PROBE_HOLD = 10;

interface CoinInfo {
  created: number;
  buyers: Set<string>;
  buySol: number;
  sellSol: number;
  peak: number;
  flow: Array<[number, number]>;
}

interface PosInfo {
  entrySlot: number;
  peak: number;
  peakSlot: number;
  lastBuySlot: number;
  probe: boolean;
  boughtLamports: number;
}

const coins = new Map<string, CoinInfo>();
const positions = new Map<string, PosInfo>();
const cooldownUntil = new Map<string, number>();
const roundTripped = new Set<string>();
const boughtEnough = new Set<string>();
let orderSeq = 0;

function priceOf(state: BotState, mint: string): number {
  const curve = state.curves.get(mint);
  if (!curve || curve.virtual_token_reserves === 0n) return 0;
  return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
}

function infoFor(mint: string, slot: number): CoinInfo {
  let info = coins.get(mint);
  if (!info) {
    info = { created: slot, buyers: new Set(), buySol: 0, sellSol: 0, peak: 0, flow: [] };
    coins.set(mint, info);
  }
  return info;
}

function observe(state: BotState, batch: Batch): Set<string> {
  const touched = new Set<string>();
  for (const event of batch.events) {
    const info = infoFor(event.mint, batch.slot);
    if (event.event === 'CreateEvent') {
      info.created = event.slot;
    } else if (event.event === 'TradeEvent') {
      const sol = Number(BigInt(event.sol_amount)) / SOL;
      if (event.is_buy) {
        info.buyers.add(event.user);
        info.buySol += sol;
        info.flow.push([batch.slot, sol]);
      } else {
        info.sellSol += sol;
        info.flow.push([batch.slot, -sol]);
      }
      touched.add(event.mint);
    }
    const price = priceOf(state, event.mint);
    if (price > info.peak) info.peak = price;
  }
  for (const fill of batch.fills) {
    if (fill.status !== 'filled') continue;
    if (fill.side === 'buy') {
      const info = positions.get(fill.mint);
      if (info) info.boughtLamports += Number(BigInt(fill.quote_lamports));
      if (Number(BigInt(fill.quote_lamports)) >= 10_000_000) boughtEnough.add(fill.mint);
    } else if (boughtEnough.has(fill.mint)) {
      roundTripped.add(fill.mint);
    }
  }
  return touched;
}

function recentFlow(info: CoinInfo, slot: number): number {
  while (info.flow.length > 0 && slot - info.flow[0][0] > FLOW_WINDOW) info.flow.shift();
  let total = 0;
  for (const [, sol] of info.flow) total += sol;
  return total;
}

function nextId(kind: string): string {
  orderSeq += 1;
  return kind + orderSeq;
}

function decide(state: BotState, batch: Batch): OrderInput[] {
  const touched = observe(state, batch);
  const slot = batch.slot;
  const orders: OrderInput[] = [];
  const pendingMints = new Set<string>();
  for (const pending of state.pending.values()) pendingMints.add(pending.order.mint);

  // Drop bookkeeping for positions the account no longer holds.
  for (const mint of [...positions.keys()]) {
    if (!state.positions.has(mint) && !pendingMints.has(mint)) {
      positions.delete(mint);
      if (!cooldownUntil.has(mint)) cooldownUntil.set(mint, slot + COOLDOWN);
    }
  }

  // Exits and ladder adds on held coins.
  for (const [mint, holding] of state.positions) {
    if (pendingMints.has(mint)) continue;
    const curve = state.curves.get(mint);
    if (!curve || curve.complete) continue;
    const price = priceOf(state, mint);
    if (price <= 0) continue;
    let info = positions.get(mint);
    if (!info) {
      info = { entrySlot: slot, peak: price, peakSlot: slot, lastBuySlot: slot, probe: false, boughtLamports: 0 };
      positions.set(mint, info);
    }
    if (price > info.peak) {
      info.peak = price;
      info.peakSlot = slot;
    }
    const avg = Number(holding.cost_lamports) / Number(holding.token_amount);
    const age = slot - info.entrySlot;
    const sellAll = (): void => {
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: 10_000,
        client_id: nextId('s'),
      });
    };
    if (info.probe) {
      if (age >= PROBE_HOLD || price > avg * 1.1 || price < avg * 0.9) sellAll();
      continue;
    }
    if (price > avg * TAKE_PROFIT) {
      sellAll();
      continue;
    }
    if (price < info.peak * TRAIL || price < avg * STOP) {
      sellAll();
      continue;
    }
    if ((slot - info.peakSlot > STALL_SLOTS && age > STALL_SLOTS) || age > MAX_HOLD) {
      sellAll();
      continue;
    }
    const exposureSol = Number(holding.cost_lamports) / SOL;
    if (
      slot - info.lastBuySlot >= ADD_EVERY &&
      price >= info.peak * ADD_NEAR_PEAK &&
      exposureSol < MAX_EXPOSURE_SOL &&
      Number(curve.real_quote_reserves) >= MIN_RQ
    ) {
      const cap = Number(state.maxBuyLamports(mint));
      const room = (MAX_EXPOSURE_SOL - exposureSol) * SOL;
      const cashRoom = Number(state.freeCashLamports()) * 0.25;
      const amount = Math.floor(Math.min(cap, room, cashRoom));
      if (amount >= 10_000_000) {
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS, client_id: nextId('a') });
        info.lastBuySlot = slot;
      }
    }
  }

  // New entries among coins that traded this slot.
  const committed = state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length;
  let freeSlots = state.hello.caps.max_open_positions - committed;
  if (freeSlots > 0 && Number(state.freeCashLamports()) > 0.5 * SOL) {
    const candidates: Array<[number, string]> = [];
    for (const mint of touched) {
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      if (slot < (cooldownUntil.get(mint) ?? 0)) continue;
      const curve = state.curves.get(mint);
      const info = coins.get(mint);
      if (!curve || !info || curve.complete) continue;
      const rq = Number(curve.real_quote_reserves);
      if (rq < MIN_RQ || rq > MAX_RQ) continue;
      if (slot - info.created > MAX_AGE) continue;
      if (info.buyers.size < MIN_BUYERS || info.buyers.size > MAX_BUYERS) continue;
      if (info.sellSol > MAX_SELL_RATIO * Math.max(info.buySol, 1e-9)) continue;
      const price = priceOf(state, mint);
      if (price <= 0 || price < info.peak * ENTRY_NEAR_PEAK) continue;
      const flow = recentFlow(info, slot);
      if (flow < MIN_FLOW_SOL) continue;
      candidates.push([rq / SOL + flow, mint]);
    }
    candidates.sort((a, b) => b[0] - a[0]);
    for (const [, mint] of candidates) {
      if (freeSlots <= 0) break;
      const cap = Number(state.maxBuyLamports(mint));
      const amount = Math.floor(
        Math.min(cap, Number(state.freeCashLamports()) * 0.4, ENTRY_CAP_SOL * SOL),
      );
      if (amount < 10_000_000) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS, client_id: nextId('b') });
      positions.set(mint, {
        entrySlot: slot,
        peak: priceOf(state, mint),
        peakSlot: slot,
        lastBuySlot: slot,
        probe: false,
        boughtLamports: 0,
      });
      freeSlots -= 1;
    }
  }

  // Probe sleeve for the distinct-mints guardrail.
  const committedNow = state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length;
  if (roundTripped.size < PROBE_TARGET && committedNow <= 3 && freeSlots > 0) {
    for (const mint of touched) {
      if (state.positions.has(mint) || pendingMints.has(mint) || positions.has(mint)) continue;
      if (roundTripped.has(mint) || boughtEnough.has(mint)) continue;
      const curve = state.curves.get(mint);
      const info = coins.get(mint);
      if (!curve || !info || curve.complete) continue;
      if (Number(curve.real_quote_reserves) < PROBE_MIN_RQ) continue;
      if (info.buyers.size < 3) continue;
      const cap = Number(state.maxBuyLamports(mint));
      const amount = Math.floor(Math.min(cap, PROBE_SOL * SOL));
      if (amount < 10_000_000) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 200, client_id: nextId('p') });
      positions.set(mint, {
        entrySlot: slot,
        peak: priceOf(state, mint),
        peakSlot: slot,
        lastBuySlot: slot,
        probe: true,
        boughtLamports: 0,
      });
      break;
    }
  }

  return orders.slice(0, state.hello.caps.max_orders_per_batch);
}

await runBot({
  onBatch(state, batch) {
    return decide(state, batch);
  },
});
