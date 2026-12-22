// Golden tests: hand-computed expected values for synthetic cards.
// Every number below was derived by hand from the fixture rules.
import { describe, it, expect } from 'vitest'
import { evaluate, type CapState, type EvalTxn } from '../../src/domain/evaluator'
import { ACME_PLATINUM, ACME_SIMPLE, ACME_TRAVEL } from '../fixtures/cards'
import type { EarnRule } from '../../src/domain/schema'

const rulesOf = (card: EarnRule[]) => card

const txn = (over: Partial<EvalTxn> & Pick<EvalTxn, 'amountMinor' | 'category'>): EvalTxn => ({
  date: '2026-03-15',
  weekday: 0,
  channel: 'pos',
  region: 'domestic',
  ...over,
})

describe('acme-platinum', () => {
  it('grocery ₹6,000: base 120 + bonus 400 points = 520 (52,000 scaled), no fees', () => {
    const r = evaluate(rulesOf(ACME_PLATINUM), txn({ amountMinor: 600_000, category: 'grocery' }), {
      periodKeys: { statement_cycle: '2026-03-05' },
    })
    // base: floor(600000/10000)=60 blocks * 200 = 12,000
    // grocery: floor(600000/15000)=40 blocks * 1000 = 40,000; cap 200,000 untouched
    expect(r.units_scaled).toBe(52_000)
    expect(r.fee_minor).toBe(0)
    expect(r.cap_consumption).toHaveLength(1)
    expect(r.cap_consumption[0]?.points_used_scaled).toBe(40_000)
  })

  it('grocery bonus excludes MCC 5499 (convenience stores)', () => {
    const r = evaluate(rulesOf(ACME_PLATINUM), txn({ amountMinor: 600_000, category: 'grocery', mcc: '5499' }))
    // Only the base rule matches: 60 blocks * 200 = 12,000
    expect(r.units_scaled).toBe(12_000)
    expect(r.matched_rule_ids).toEqual(['acme-platinum/base'])
  })

  it('cap straddle: 1,000 scaled bonus left -> ₹15,000 bonus + remainder at base', () => {
    const capState: CapState = new Map([
      ['grocery-bonus|statement_cycle|2026-03-05', { unit: 'points', limit: 200_000, used: 199_000 }],
    ])
    const r = evaluate(
      rulesOf(ACME_PLATINUM),
      txn({ amountMinor: 600_000, category: 'grocery' }),
      { capState, periodKeys: { statement_cycle: '2026-03-05' } },
    )
    // remaining = 1,000 scaled -> blocksAllowed = floor(1000/1000) = 1 -> eligible 15,000
    // bonus part: 1 * 1000 = 1,000
    // base component (add_to_base) earns on the FULL amount: floor(600000/10000)=60 * 200 = 12,000
    expect(r.units_scaled).toBe(13_000)
    const c = r.cap_consumption[0]
    expect(c?.points_used_scaled).toBe(1_000)
    expect(c?.spend_used_minor).toBe(15_000)
  })

  it('cap fully used: after_cap base still earns base rate', () => {
    const capState: CapState = new Map([
      ['grocery-bonus|statement_cycle|2026-03-05', { unit: 'points', limit: 200_000, used: 200_000 }],
    ])
    const r = evaluate(
      rulesOf(ACME_PLATINUM),
      txn({ amountMinor: 600_000, category: 'grocery' }),
      { capState, periodKeys: { statement_cycle: '2026-03-05' } },
    )
    expect(r.units_scaled).toBe(12_000) // base only
    expect(r.trace.some((t) => t.outcome === 'capped')).toBe(true)
  })

  it('fuel ₹6,000: excluded earn + 1% surcharge + 18% tax = ₹70.80 fee', () => {
    const r = evaluate(rulesOf(ACME_PLATINUM), txn({ amountMinor: 600_000, category: 'fuel' }))
    // surcharge: bpsOf(600000,100)=6000; out of waiver band (max 400000)
    // tax: bpsOf(6000,1800)=1080 -> 7080
    expect(r.fee_minor).toBe(7_080)
    expect(r.units_scaled).toBe(12_000) // base still applies (fuel rule earns none)
  })

  it('fuel ₹3,000: inside waiver band, fee fully waived', () => {
    const r = evaluate(rulesOf(ACME_PLATINUM), txn({ amountMinor: 300_000, category: 'fuel' }))
    expect(r.fee_minor).toBe(0)
  })

  it('fuel ₹3,000 again after waiver cap used: full fee + tax charged', () => {
    const capState: CapState = new Map([
      ['acme-platinum/fuel|waiver|statement_cycle|2026-03-05', { unit: 'spend', limit: 25_000, used: 25_000 }],
    ])
    const r = evaluate(
      rulesOf(ACME_PLATINUM),
      txn({ amountMinor: 300_000, category: 'fuel' }),
      { capState, periodKeys: { statement_cycle: '2026-03-05' } },
    )
    // gross 3000, waived min(3000, 25000-25000)=0, tax bpsOf(3000,1800)=540
    expect(r.fee_minor).toBe(3_540)
  })
})

describe('acme-simple', () => {
  it('₹6,000 anywhere: 1.5% = ₹90.00 cashback', () => {
    const r = evaluate(rulesOf(ACME_SIMPLE), txn({ amountMinor: 600_000, category: 'dining' }))
    expect(r.cashback_minor).toBe(9_000)
    expect(r.units_scaled).toBe(0)
  })

  it('online bill ₹2,000: 1.5% cashback + 50 flat points', () => {
    const r = evaluate(
      rulesOf(ACME_SIMPLE),
      txn({ amountMinor: 200_000, category: 'bills', channel: 'online' }),
    )
    expect(r.cashback_minor).toBe(3_000) // bpsOf(200000,150)
    expect(r.units_scaled).toBe(5_000)
  })

  it('bill flat cap: after 20,000 scaled used in month, extra bills earn after_cap none', () => {
    const capState: CapState = new Map([
      ['bills-flat|calendar_month|2026-03', { unit: 'points', limit: 20_000, used: 18_000 }],
    ])
    const r = evaluate(
      rulesOf(ACME_SIMPLE),
      txn({ amountMinor: 200_000, category: 'bills', channel: 'online' }),
      { capState, periodKeys: { calendar_month: '2026-03' } },
    )
    // remaining 2,000 < 5,000 flat units -> eligible 0 -> after_cap none -> no points
    expect(r.units_scaled).toBe(0)
    expect(r.cashback_minor).toBe(3_000) // base unaffected
  })

  it('online shopping slab: ₹600 spend -> 5 blocks @1 + 1 block @3 = 800 scaled + 1.5% cashback', () => {
    const r = evaluate(rulesOf(ACME_SIMPLE), txn({ amountMinor: 60_000, category: 'online_shopping' }))
    // tier1 covers 0..50,000: 5 blocks * 100 = 500
    // tier2 covers 50,000..60,000: 1 block * 300 = 300
    expect(r.units_scaled).toBe(800)
    expect(r.cashback_minor).toBe(900) // bpsOf(60000,150)
  })

  it('slab with period spend already at ₹500: whole ₹600 in top tier = 1,800 scaled', () => {
    const r = evaluate(
      rulesOf(ACME_SIMPLE),
      txn({ amountMinor: 60_000, category: 'online_shopping' }),
      { periodSpendMinor: 50_000 },
    )
    expect(r.units_scaled).toBe(1_800) // 6 blocks * 300
  })
})

describe('acme-travel', () => {
  it('flights on booking portal ₹5,000: exclusive 5x base = 500 points (50,000 scaled)', () => {
    const r = evaluate(
      rulesOf(ACME_TRAVEL),
      txn({ amountMinor: 500_000, category: 'flights', channel: 'online', bookingPortal: true }),
    )
    // base would be 50 blocks * 200 = 10,000; exclusive multiplier 50000 bps -> 50,000
    expect(r.units_scaled).toBe(50_000)
    expect(r.matched_rule_ids).toEqual(['acme-travel/flights-portal'])
  })

  it('flights NOT on portal: plain base rate', () => {
    const r = evaluate(
      rulesOf(ACME_TRAVEL),
      txn({ amountMinor: 500_000, category: 'flights', channel: 'online', bookingPortal: false }),
    )
    expect(r.units_scaled).toBe(10_000)
    expect(r.matched_rule_ids).toEqual(['acme-travel/base'])
  })
})

describe('matching edge cases', () => {
  it('validity windows exclude rules outside their dates', () => {
    const r = evaluate(rulesOf(ACME_PLATINUM), txn({ amountMinor: 600_000, category: 'grocery', date: '2025-12-31' }))
    // valid_from 2026-01-01: nothing valid on 2025-12-31
    expect(r.units_scaled).toBe(0)
    expect(r.matched_rule_ids).toEqual([])
  })

  it('amount range matching', () => {
    const rules: EarnRule[] = [
      {
        id: 't/small', card_id: 't', origin: 'custom', priority: 0,
        valid_from: '2026-01-01', valid_to: null, engine_min: 1, last_verified: null,
        match: { amount_max_minor: 10_000 },
        earn: { kind: 'flat_per_txn', units_scaled: 100, stack: 'replace_base' },
      },
    ]
    expect(evaluate(rules, txn({ amountMinor: 5_000, category: 'other' })).units_scaled).toBe(100)
    expect(evaluate(rules, txn({ amountMinor: 50_000, category: 'other' })).units_scaled).toBe(0)
  })

  it('trace always present, never throws on tiny unmatched txn', () => {
    const r = evaluate(rulesOf(ACME_PLATINUM), txn({ amountMinor: 1, category: 'nonexistent' }))
    expect(Array.isArray(r.trace)).toBe(true)
    expect(r.units_scaled).toBe(0) // floor(1/10000) = 0 blocks
  })
})