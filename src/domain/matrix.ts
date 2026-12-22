// Beyond-one-purchase views: category matrix, month planner, missed-value
// report. All built on the same recommend() as the Which Card board, so the
// dashboard can never disagree with the board (Phase 7 gate).
import { recommend } from './recommend'
import type { Query, RecommendationOptions, Snapshot } from './types'

const TICKET_SIZES_MINOR = [100_000, 500_000, 2_000_000] // ₹1,000 / ₹5,000 / ₹20,000

export type MatrixRow = {
  category: string
  cells: Array<{ ticketMinor: number; cardIds: string[]; netValuesMinor: number[] }>
}

/** For every category and ticket size: the best three cards with net value. */
export function categoryMatrix(
  s: Snapshot,
  categories: string[],
  opts: RecommendationOptions,
): MatrixRow[] {
  return categories.map((category) => ({
    category,
    cells: TICKET_SIZES_MINOR.map((ticketMinor) => {
      const q: Query = {
        amountMinor: ticketMinor,
        currency: 'INR',
        category,
        channel: 'pos',
        region: 'domestic',
      }
      const { ranked } = recommend(s, q, opts)
      const top = ranked.slice(0, 3)
      return {
        ticketMinor,
        cardIds: top.map((r) => r.cardId),
        netValuesMinor: top.map((r) => r.netValueMinor),
      }
    }),
  }))
}

/**
 * Month planner: given expected monthly spend per category, allocate it
 * across cards by the same segment-filling logic the split planner uses.
 * Returns a per-category allocation of card -> amount.
 */
export function monthPlanner(
  s: Snapshot,
  expectedByCategory: Record<string, number>,
  opts: RecommendationOptions,
): Array<{ category: string; allocations: Array<{ cardId: string; amountMinor: number }> }> {
  const out: Array<{ category: string; allocations: Array<{ cardId: string; amountMinor: number }> }> = []
  for (const [category, amountMinor] of Object.entries(expectedByCategory)) {
    const q: Query = { amountMinor, currency: 'INR', category, channel: 'pos', region: 'domestic' }
    const { ranked, split } = recommend(s, q, opts)
    if (split !== undefined && split.parts.length >= 2) {
      out.push({ category, allocations: split.parts })
    } else {
      const best = ranked[0]
      out.push({
        category,
        allocations: best === undefined ? [] : [{ cardId: best.cardId, amountMinor }],
      })
    }
  }
  return out
}

/**
 * Missed-value report: for each logged transaction in the window, what the
 * best card on that day would have earned versus the card actually used.
 */
export function missedValueReport(
  s: Snapshot,
  from: string,
  to: string,
  opts: RecommendationOptions,
): { perTxn: Array<{ txnId: string; usedCardId: string; bestCardId: string; lostMinor: number }>; totalLostMinor: number } {
  const perTxn: Array<{ txnId: string; usedCardId: string; bestCardId: string; lostMinor: number }> = []
  for (const t of s.transactions) {
    if (t.date < from || t.date > to) continue
    const q: Query = {
      amountMinor: t.amountMinor,
      currency: 'INR',
      category: t.category,
      mcc: t.mcc ?? null,
      merchantKey: t.merchantKey ?? null,
      channel: t.channel,
      region: t.region,
    }
    const dayOpts: RecommendationOptions = { ...opts, asOf: t.date }
    const { ranked } = recommend(s, q, dayOpts)
    const best = ranked[0]
    if (best === undefined) continue
    const used = ranked.find((r) => r.cardId === t.cardId)
    if (used === undefined || used.cardId === best.cardId) continue
    const lost = best.netValueMinor - used.netValueMinor
    if (lost > 0) {
      perTxn.push({ txnId: t.id, usedCardId: t.cardId, bestCardId: best.cardId, lostMinor: lost })
    }
  }
  const totalLostMinor = perTxn.reduce((sum, x) => sum + x.lostMinor, 0)
  return { perTxn, totalLostMinor }
}