// Golden tests for the recommender and split planner. All values hand-computed.
import { describe, it, expect } from 'vitest'
import { recommend } from '../../src/domain/recommend'
import { emptySnapshot } from '../fixtures/snapshot'
import type { Query, RecommendationOptions, Snapshot } from '../../src/domain/types'

const OPTS: RecommendationOptions = {
  asOf: '2026-03-15',
  valuationMode: 'conservative',
  utilSoftBps: 3000,
  utilHardBps: 8000,
  minSplitGainMinor: 2000,
  payByBufferDays: 2,
  opportunityRateBps: 0,
  utilPenaltyBps: 50,
  capDataAgeDays: 999,
}

const GROCERY_6K: Query = {
  amountMinor: 600_000,
  currency: 'INR',
  category: 'grocery',
  channel: 'pos',
  region: 'domestic',
}

describe('recommend ranking', () => {
  it('grocery ₹6,000: Platinum 520pts=₹260 beats Simple ₹90 beats Travel ₹60', () => {
    const s = emptySnapshot()
    const { ranked, skipped, split } = recommend(s, GROCERY_6K, OPTS)
    expect(skipped).toEqual([])
    expect(ranked.map((r) => r.cardId)).toEqual(['acme-platinum', 'acme-simple', 'acme-travel'])
    const p = ranked[0]
    expect(p?.unitsScaled).toBe(52_000)
    expect(p?.rewardValueMinor).toBe(26_000) // 520 pts * ₹0.50 = ₹260
    expect(p?.cashbackMinor).toBe(0)
    expect(ranked[1]?.cashbackMinor).toBe(9_000) // 1.5% of ₹6,000
    expect(ranked[2]?.rewardValueMinor).toBe(6_000) // 120 pts * ₹0.50
    // no split: Platinum dominates, splitting gains nothing
    expect(split).toBeUndefined()
  })

  it('float days and pay-by for each card (statement 5/+20, 12/+18, 22/+15)', () => {
    const { ranked } = recommend(emptySnapshot(), GROCERY_6K, OPTS)
    // asOf 2026-03-15: platinum cycle Mar 6..Apr 5, due Apr 25 -> float 41, pay-by Apr 23
    const p = ranked.find((r) => r.cardId === 'acme-platinum')
    expect(p?.floatDays).toBe(41)
    expect(p?.payBy).toBe('2026-04-23')
    const t = ranked.find((r) => r.cardId === 'acme-travel')
    // travel cycle Mar 6..Mar 22? statement day 22: purchase Mar 15 belongs to cycle ending Mar 22, due Apr 6 -> float 22
    expect(t?.floatDays).toBe(22)
    expect(t?.payBy).toBe('2026-04-04')
  })

  it('utilization above hard limit skips the card with a plain reason', () => {
    const s = emptySnapshot()
    // ₹17,000,000 already spent on the shared Acme limit (85%); adding ₹6,000 exceeds 80%.
    s.transactions.push({
      id: 't1', cardId: 'acme-platinum', date: '2026-03-10', amountMinor: 17_000_000,
      category: 'other', channel: 'pos', region: 'domestic',
    })
    const { ranked, skipped } = recommend(s, GROCERY_6K, OPTS)
    expect(skipped.map((x) => x.cardId)).toEqual(['acme-platinum', 'acme-simple', 'acme-travel'])
    expect(skipped[0]?.reason).toContain('hard limit')
    expect(ranked).toEqual([])
  })

  it('inactive cards are skipped', () => {
    const s = emptySnapshot()
    s.cards[1] = { ...s.cards[1] as (typeof s.cards)[number], status: 'closed' }
    const { ranked, skipped } = recommend(s, GROCERY_6K, OPTS)
    expect(skipped.some((x) => x.cardId === 'acme-simple' && x.reason === 'card is not active')).toBe(true)
    expect(ranked.every((r) => r.cardId !== 'acme-simple')).toBe(true)
  })

  it('ranking is stable when the card array is reordered', () => {
    const a = recommend(emptySnapshot(), GROCERY_6K, OPTS)
    const s2 = emptySnapshot()
    s2.cards = [s2.cards[2] as never, s2.cards[0] as never, s2.cards[1] as never]
    const b = recommend(s2, GROCERY_6K, OPTS)
    expect(a.ranked.map((r) => r.cardId)).toEqual(b.ranked.map((r) => r.cardId))
  })

  it('confidence drops to medium when cap data is old, and to low for aggregators', () => {
    const { ranked } = recommend(emptySnapshot(), GROCERY_6K, OPTS)
    // no logged spends -> capAgeDays 999 -> one stale signal -> medium
    expect(ranked[0]?.confidence).toBe('medium')
    const agg = recommend(emptySnapshot(), GROCERY_6K, { ...OPTS, aggregatorMerchant: true })
    expect(agg.ranked[0]?.confidence).toBe('low')
  })
})

describe('split planner', () => {
  // Grocery ₹40,000: Platinum's bonus cap (2,000 pts at 10/₹150) is reached at ₹30,000.
  const GROCERY_40K: Query = { ...GROCERY_6K, amountMinor: 4_000_000 }

  it('splits ₹30,000 Platinum + ₹10,000 Simple when the gain beats the minimum', () => {
    const s: Snapshot = emptySnapshot()
    const { split, ranked } = recommend(s, GROCERY_40K, OPTS)
    expect(split).toBeDefined()
    const parts = split?.parts
    expect(parts).toBeDefined()
    const total = (parts ?? []).reduce((sum, p) => sum + p.amountMinor, 0)
    expect(total).toBe(4_000_000)
    const plat = (parts ?? []).find((p) => p.cardId === 'acme-platinum')
    expect(plat?.amountMinor).toBe(3_000_000) // exactly the cap boundary
    // hand-computed: Platinum ₹30,000 -> base 60,000 + bonus 200,000 scaled = 260,000 -> ₹1,300
    //                 Simple ₹10,000 -> 1.5% = ₹150
    // total ₹1,450 vs best single (Platinum ₹40,000 -> base 80,000 + bonus 200,000 = 280,000 -> ₹1,400)
    expect(split?.totalValueMinor).toBe(145_000)
    expect(split?.gainVersusBestSingleMinor).toBe(5_000) // ₹50 >= ₹20 minimum
    expect(ranked[0]?.cardId).toBe('acme-platinum')
  })

  it('no split when the gain is below the minimum', () => {
    const s = emptySnapshot()
    // Small amount where splitting gains less than ₹20.
    const { split } = recommend(s, { ...GROCERY_6K, amountMinor: 20_000 }, { ...OPTS, minSplitGainMinor: 100_000 })
    expect(split).toBeUndefined()
  })
})