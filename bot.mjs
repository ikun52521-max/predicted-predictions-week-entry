// Northstar Prediction Momentum: live prediction-market bot for
// predicted-predictions-week-01 on predicted.gg.
//
// Scoring is annualized MPPM(gamma=10) over UTC daily splits, which
// punishes variance far more than it rewards raw return, and only a
// score above cash par qualifies for a paid place. So this bot does
// not chase lottery YES contracts. It buys the NO side of long-shot
// events (a leader suddenly out, an invasion, a crash to a far
// strike) whose NO price sits near 1 and drifts toward 1 as the
// deadline passes without the event happening. Ten small positions,
// roughly 7% of equity in total, each paid in full in cash: the worst
// case on any one contract is the premium paid, and the daily mark
// moves are tiny, which is exactly what gamma=10 rewards.
//
// Commands (run by the entrant's scheduler, key from CT_API_KEY):
//   open     buy the starter NO basket (skips symbols already held)
//   add      top up the three NO legs whose mark drifted best
//   flatten  sell every position back to cash
//   status   print account, positions and order count
// Every race order is a market order tagged mf1.<commit8>.<n> with a
// counter persisted in bot-state.json, keeping the tagged share at
// 100% and the window fill count above the 10-fill gate.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const HERE = dirname(fileURLToPath(import.meta.url));
const STATE = join(HERE, 'bot-state.json');

// NO contracts on events that would need a shock to happen before
// their expiry. Notional per leg is small on purpose: at a NO price
// near 0.97 a $700 leg risks about $700 only in the tail event, and
// earns the last few cents of drift if nothing happens.
const BASKET = [
  'TRUMP_OUT_AS_PRESIDENT_BEFORE_2027_NO.POLYMARKET',
  'PUTIN_OUT_BEFORE_2027_346_NO.POLYMARKET',
  'WILL_BITCOIN_DIP_TO_35000_BY_DECEMBER_31_E4B4F639_NO.POLYMARKET',
  'WILL_SATOSHI_MOVE_ANY_BITCOIN_BY_JUNE_30_2027_NO.POLYMARKET',
  'WILL_THE_US_INVADE_IRAN_BEFORE_2027_NO.POLYMARKET',
  'WILL_THE_US_INVADE_CUBA_IN_2026_NO.POLYMARKET',
  'WILL_THE_IRANIAN_REGIME_FALL_BY_THE_END_OF_2026_NO.POLYMARKET',
  'PETE_HEGSETH_OUT_AS_SECRETARY_OF_DEFENSE_729EE4F1_NO.POLYMARKET',
  'JENSEN_HUANG_ANNOUNCED_RESIGNATION_OR_REM_0557755C_NO.POLYMARKET',
  'RUSSIA_X_UKRAINE_CEASEFIRE_BY_DECEMBER_31_2026_NO.POLYMARKET',
];
// $700 a leg across ten legs keeps the tail premium near 7% of
// equity while each fill still clears the contract minimum size.
const LEG_NOTIONAL = 700;
const TOPUP_NOTIONAL = 250;
const MAX_GROSS_FRACTION = 0.12;

function loadState() {
  if (existsSync(STATE)) {
    try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { /* fresh */ }
  }
  return { seq: 0, log: [] };
}

function saveState(state) {
  writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n');
}

async function api(path, init = {}) {
  const key = process.env.CT_API_KEY;
  if (!key) throw new Error('CT_API_KEY is not set');
  const res = await fetch(API + path, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}: ${body?.code ?? ''} ${body?.message ?? text.slice(0, 160)}`.trim());
  }
  return body;
}

async function placeOrder(state, fields) {
  const commit8 = process.env.RACE_COMMIT8;
  if (!/^[0-9a-f]{8}$/.test(commit8 ?? '')) {
    throw new Error('RACE_COMMIT8 must be the first 8 hex chars of the submitted commit');
  }
  state.seq += 1;
  const clientOrderId = `mf1.${commit8}.${state.seq}`;
  const body = await api('/v1/orders', {
    method: 'POST',
    body: JSON.stringify({
      client_order_id: clientOrderId,
      asset_class: 'prediction',
      type: 'market',
      time_in_force: 'gtc',
      ...fields,
    }),
  });
  const order = body.order ?? body;
  const record = {
    at: new Date().toISOString(),
    client_order_id: clientOrderId,
    symbol: fields.symbol,
    side: fields.side,
    notional: fields.notional ?? null,
    qty: fields.qty ?? null,
    status: order.status ?? null,
    filled_qty: order.filled_qty ?? null,
  };
  state.log.push(record);
  saveState(state);
  console.log(JSON.stringify(record));
  return record;
}

async function positions() {
  const body = await api('/v1/positions');
  const items = body.items ?? body.positions ?? [];
  return items.map((p) => ({
    symbol: String(p.symbol),
    qty: Number(p.qty ?? 0),
    qtyText: String(p.qty ?? '0'),
    avgCost: p.avg_cost != null ? Number(p.avg_cost) : (p.avg_entry_price != null ? Number(p.avg_entry_price) : null),
    mark: p.mark_price != null ? Number(p.mark_price) : null,
  })).filter((p) => p.qty !== 0);
}

async function account() {
  const body = await api('/v1/account');
  const a = body.account ?? body;
  return { cash: a.cash, equity: a.equity, buying_power: a.buying_power };
}

async function guardGross(extraNotional) {
  const { equity } = await account();
  const equityValue = Number(equity);
  if (!Number.isFinite(equityValue) || equityValue <= 0) return;
  let gross = extraNotional;
  for (const p of await positions()) {
    gross += Math.abs(p.qty) * (p.mark ?? p.avgCost ?? 0);
  }
  if (gross / equityValue > MAX_GROSS_FRACTION) {
    throw new Error(`risk guard: gross would exceed ${MAX_GROSS_FRACTION * 100}% of equity`);
  }
}

async function cmdStatus() {
  console.log('account', JSON.stringify(await account()));
  console.log('positions', JSON.stringify(await positions()));
  console.log('orders placed by this bot:', loadState().seq);
}

async function cmdOpen(state) {
  const held = new Set((await positions()).map((p) => p.symbol));
  for (const symbol of BASKET) {
    if (held.has(symbol)) {
      console.log(`skip ${symbol}: already held`);
      continue;
    }
    await guardGross(LEG_NOTIONAL);
    await placeOrder(state, { symbol, side: 'buy', notional: String(LEG_NOTIONAL) });
  }
  await cmdStatus();
}

async function cmdAdd(state) {
  const held = (await positions())
    .filter((p) => BASKET.includes(p.symbol))
    .map((p) => ({ ...p, drift: p.avgCost && p.mark ? (p.mark - p.avgCost) / p.avgCost : 0 }))
    .sort((a, b) => b.drift - a.drift);
  if (held.length === 0) {
    console.log('no basket positions yet; run open first');
    return;
  }
  for (const p of held.slice(0, 3)) {
    await guardGross(TOPUP_NOTIONAL);
    await placeOrder(state, { symbol: p.symbol, side: 'buy', notional: String(TOPUP_NOTIONAL) });
  }
  await cmdStatus();
}

async function cmdFlatten(state) {
  for (const p of await positions()) {
    if (p.qty > 0) {
      await placeOrder(state, { symbol: p.symbol, side: 'sell', qty: p.qtyText });
    }
  }
  await cmdStatus();
}

const command = process.argv[2] ?? 'status';
const state = loadState();
try {
  if (command === 'status') await cmdStatus();
  else if (command === 'open') await cmdOpen(state);
  else if (command === 'add') await cmdAdd(state);
  else if (command === 'flatten') await cmdFlatten(state);
  else {
    console.error('usage: node bot.mjs <open|add|flatten|status>');
    process.exit(2);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
