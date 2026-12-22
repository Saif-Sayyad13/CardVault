// Property tests: random valid rules and transactions through the evaluator.
// Invariants from the spec:
// - evaluator never throws on valid input, always returns a trace
// - a cap is never exceeded
// - more remaining cap never lowers value
// - points are never negative
import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { evaluate, type EvalTxn } from '../../src/domain/evaluator'
import { EarnRuleSchema, type EarnRule } from '../../src/domain/schema'
import { ACME_PLATINUM, ACME_SIMPLE, ACME_TRAVEL } from '../fixtures/cards'

const ALL = [...ACME_PLATINUM, ...ACME_SIMPLE, ...ACME_TRAVEL]

const amountArb = fc.integer({ min: 1, max: 5_000_000 }) // up to ₹50,000
const categoryArb = fc.constantFrom('grocery', 'fuel', 'dining', 'bills', 'online_shopping', 'flights', 'other', 'medical')
const channelArb = fc.constantFrom('pos', 'online', 'contactless', 'upi', 'wallet', 'recurring', 'other')

const txnArb: fc.Arbitrary<EvalTxn> = fc.record({
  amountMinor: amountArb,
  date: fc.constantFrom('2026-01-15', '2026-02-28', '2026-03-05', '2026-12-31', '2026-06-15'),
  category: categoryArb,
  mcc: fc.option(fc.constantFrom(null, '5411', '5541', '5499', '5812'), { nil: undefined }),
  channel: channelArb,
  region: fc.constantFrom('domestic', 'international') as fc.Arbitrary<'domestic' | 'international'>,
  weekday: fc.integer({ min: 0, max: 6 }),
  bookingPortal: fc.option(fc.boolean(), { nil: undefined }),
})

// Random rule generator: any valid rule shape the schema accepts.
const ruleArb: fc.Arbitrary<EarnRule> = fc
  .record({
    id: fc.constantFrom('prop/r1', 'prop/r2', 'prop/r3'),
    card_id: fc.constant('prop-card'),
    priority: fc.integer({ min: 0, max: 100 }),
    match: fc.record({
      categories: fc.option(fc.array(fc.constantFrom('grocery', 'fuel', 'dining', 'bills'), { maxLength: 2 }), { nil: undefined }),
      channel: fc.option(fc.array(channelArb, { maxLength: 3 }), { nil: undefined }),
      region: fc.option(fc.constantFrom('domestic', 'international') as fc.Arbitrary<'domestic' | 'international'>, { nil: undefined }),
      amount_max_minor: fc.option(fc.integer({ min: 1, max: 1_000_000 }), { nil: undefined }),
    }),
    earn: fc.oneof(
      fc.record({
        kind: fc.constant('per_block' as const),
        block_minor: fc.integer({ min: 1, max: 100_000 }),
        units_per_block: fc.integer({ min: 0, max: 10_000 }),
        rounding: fc.constant('floor_per_txn' as const),
        stack: fc.constantFrom('replace_base', 'add_to_base', 'max_of', 'exclusive') as fc.Arbitrary<'replace_base' | 'add_to_base' | 'max_of' | 'exclusive'>,
      }),
      fc.record({ kind: fc.constant('pct_bps' as const), bps: fc.integer({ min: 0, max: 5_000 }), stack: fc.constantFrom('replace_base', 'add_to_base') as fc.Arbitrary<'replace_base' | 'add_to_base'> }),
      fc.record({ kind: fc.constant('flat_per_txn' as const), units_scaled: fc.integer({ min: 0, max: 100_000 }), stack: fc.constant('add_to_base' as const) }),
      fc.record({ kind: fc.constant('none' as const), stack: fc.constant('add_to_base' as const) }),
    ),
    cap: fc.option(
      fc.record({
        group: fc.constantFrom('capA', 'capB'),
        period: fc.constantFrom('statement_cycle', 'calendar_month', 'lifetime') as fc.Arbitrary<'statement_cycle' | 'calendar_month' | 'lifetime'>,
        unit: fc.constantFrom('points', 'spend') as fc.Arbitrary<'points' | 'spend'>,
        limit_scaled: fc.option(fc.integer({ min: 0, max: 500_000 }), { nil: undefined }),
        limit_minor: fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: undefined }),
        after_cap: fc.constantFrom('base', 'none') as fc.Arbitrary<'base' | 'none'>,
      }),
      { nil: undefined },
    ).filter((c) => c !== undefined && (c.unit === 'points' ? c.limit_scaled !== undefined && c.limit_minor === undefined : c.limit_minor !== undefined && c.limit_scaled === undefined)),
    valid_from: fc.constant('2026-01-01'),
    valid_to: fc.constant(null),
    engine_min: fc.constant(1),
    last_verified: fc.constant(null),
    origin: fc.constant('custom' as const),
  })
  .map((raw) => EarnRuleSchema.parse(raw))

describe('evaluator properties', () => {
  it('never throws and always returns a trace on random rules + txns (10,000 cases)', () => {
    fc.assert(
      fc.property(fc.array(ruleArb, { maxLength: 4 }), txnArb, (rules, txn) => {
        const res = evaluate(rules, txn, {
          periodKeys: { statement_cycle: '2026-03-05', calendar_month: '2026-03' },
          txnId: 'p1',
        })
        expect(Array.isArray(res.trace)).toBe(true)
        expect(Number.isSafeInteger(res.units_scaled)).toBe(true)
        expect(Number.isSafeInteger(res.cashback_minor)).toBe(true)
        expect(res.units_scaled).toBeGreaterThanOrEqual(0)
        expect(res.cashback_minor).toBeGreaterThanOrEqual(0)
      }),
      { numRuns: 10_000 },
    )
  })

  it('a spend cap is never exceeded', () => {
    fc.assert(
      fc.property(ruleArb, txnArb, (rule, txn) => {
        if (rule.cap === undefined || rule.cap.unit !== 'spend') return
        const res = evaluate([rule], txn, {
          periodKeys: { statement_cycle: '2026-03-05' },
          txnId: 'p2',
        })
        for (const c of res.cap_consumption) {
          if (c.group === rule.cap.group) {
            expect(c.spend_used_minor).toBeLessThanOrEqual(rule.cap.limit_minor ?? 0)
          }
        }
        for (const [, entry] of res.ledger_after) {
          expect(entry.used).toBeLessThanOrEqual(entry.limit)
        }
      }),
      { numRuns: 2_000 },
    )
  })

  it('a points cap is never exceeded', () => {
    fc.assert(
      fc.property(ruleArb, txnArb, (rule, txn) => {
        if (rule.cap === undefined || rule.cap.unit !== 'points') return
        const res = evaluate([rule], txn, {
          periodKeys: { statement_cycle: '2026-03-05' },
          txnId: 'p3',
        })
        for (const [, entry] of res.ledger_after) {
          expect(entry.used).toBeLessThanOrEqual(entry.limit)
        }
      }),
      { numRuns: 2_000 },
    )
  })

  it('more remaining cap never lowers value (monotonicity in cap usage)', () => {
    fc.assert(
      fc.property(txnArb, (txn) => {
        const rules = ACME_PLATINUM
        const key = 'grocery-bonus|statement_cycle|2026-03-05'
        const full = evaluate(rules, { ...txn, category: 'grocery' }, {
          periodKeys: { statement_cycle: '2026-03-05' },
          txnId: 'p4',
          capState: new Map([[key, { unit: 'points', limit: 200_000, used: 0 }]]),
        })
        const partial = evaluate(rules, { ...txn, category: 'grocery' }, {
          periodKeys: { statement_cycle: '2026-03-05' },
          txnId: 'p5',
          capState: new Map([[key, { unit: 'points', limit: 200_000, used: 199_000 }]]),
        })
        expect(full.units_scaled).toBeGreaterThanOrEqual(partial.units_scaled)
      }),
      { numRuns: 1_000 },
    )
  })

  it('evaluating fixture cards never throws for random txns', () => {
    fc.assert(
      fc.property(txnArb, (txn) => {
        for (const rules of [ACME_PLATINUM, ACME_SIMPLE, ACME_TRAVEL]) {
          const res = evaluate(rules, txn, { periodKeys: { statement_cycle: 'x', calendar_month: 'y' }, txnId: 'p6' })
          expect(res.units_scaled).toBeGreaterThanOrEqual(0)
        }
      }),
      { numRuns: 2_000 },
    )
  })
})