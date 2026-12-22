// Synthetic card fixtures. Invented bank "Acme", invented numbers.
// NEVER use real card terms or real data here.
import { parseRule, type EarnRule } from '../../src/domain/schema'

const R = (raw: unknown): EarnRule => parseRule(raw)

const base = {
  origin: 'custom' as const,
  valid_from: '2026-01-01',
  valid_to: null,
  engine_min: 1,
  last_verified: '2026-12-01',
}

export const ACME_PLATINUM: EarnRule[] = [
  R({
    ...base,
    id: 'acme-platinum/base',
    card_id: 'acme-platinum',
    priority: 0,
    match: {},
    earn: { kind: 'per_block', block_minor: 10_000, units_per_block: 200, rounding: 'floor_per_txn', stack: 'replace_base' },
  }),
  R({
    ...base,
    id: 'acme-platinum/grocery-bonus',
    card_id: 'acme-platinum',
    priority: 20,
    match: { categories: ['grocery'], mcc_exclude: ['5499'] },
    earn: { kind: 'per_block', block_minor: 15_000, units_per_block: 1_000, rounding: 'floor_per_txn', stack: 'add_to_base' },
    cap: { group: 'grocery-bonus', period: 'statement_cycle', unit: 'points', limit_scaled: 200_000, after_cap: 'base' },
  }),
  R({
    ...base,
    id: 'acme-platinum/fuel',
    card_id: 'acme-platinum',
    priority: 30,
    match: { categories: ['fuel'] },
    earn: { kind: 'none', stack: 'add_to_base' },
    fees: [
      {
        kind: 'surcharge',
        rate_bps: 100,
        tax_bps: 1800,
        waiver: { min_minor: 40_000, max_minor: 400_000, cap: { period: 'statement_cycle', unit: 'fee_minor', limit_minor: 25_000 } },
      },
    ],
  }),
]

export const ACME_SIMPLE: EarnRule[] = [
  R({
    ...base,
    id: 'acme-simple/cashback',
    card_id: 'acme-simple',
    priority: 0,
    match: {},
    earn: { kind: 'pct_bps', bps: 150, stack: 'replace_base' },
  }),
  R({
    ...base,
    id: 'acme-simple/bills-flat',
    card_id: 'acme-simple',
    priority: 10,
    match: { categories: ['bills'], channel: ['online', 'recurring'] },
    earn: { kind: 'flat_per_txn', units_scaled: 5_000, stack: 'add_to_base' },
    cap: { group: 'bills-flat', period: 'calendar_month', unit: 'points', limit_scaled: 20_000, after_cap: 'none' },
  }),
  R({
    ...base,
    id: 'acme-simple/shopping-slab',
    card_id: 'acme-simple',
    priority: 10,
    match: { categories: ['online_shopping'] },
    earn: {
      kind: 'slab',
      tiers: [
        { upto_minor: 50_000, per_block_minor: 10_000, units_per_block: 100 },
        { upto_minor: null, per_block_minor: 10_000, units_per_block: 300 },
      ],
      stack: 'add_to_base',
    },
  }),
]

export const ACME_TRAVEL: EarnRule[] = [
  R({
    ...base,
    id: 'acme-travel/base',
    card_id: 'acme-travel',
    priority: 0,
    match: {},
    earn: { kind: 'per_block', block_minor: 10_000, units_per_block: 200, rounding: 'floor_per_txn', stack: 'replace_base' },
  }),
  R({
    ...base,
    id: 'acme-travel/flights-portal',
    card_id: 'acme-travel',
    priority: 20,
    match: { categories: ['flights'], booking_portal: true, channel: ['online'] },
    earn: { kind: 'multiplier_on_base', factor_bps: 50_000, base_block_minor: 10_000, base_units_per_block: 200, stack: 'exclusive' },
  }),
]

export const ALL_RULES: EarnRule[] = [...ACME_PLATINUM, ...ACME_SIMPLE, ...ACME_TRAVEL]