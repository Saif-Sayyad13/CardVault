// The recommender: one pure function ranking every active card for a query.
// Takes the date as input, never reads a clock.
import { evaluate, type EvalTxn } from './evaluator'
import { computeCapState, daysSince } from './caps'
import { cycleForPurchase, payByDate, floatDays as floatDaysFor, weekdayOf } from './dates'
import { addMinor } from './money'
import type {
  CardRecord,
  CapMeter,
  Query,
  Recommendation,
  RecommendationOptions,
  Skipped,
  Snapshot,
  SplitPlan,
} from './types'
import type { EarnRule } from './schema'
import { buildSplitPlan } from './split'

function rulesForCard(s: Snapshot, cardId: string): EarnRule[] {
  return s.rules.filter((r) => r.card_id === cardId)
}

function valuationMinorPerScaledUnit(s: Snapshot, programId: string, mode: string): number {
  const v = s.valuations.find((x) => x.programId === programId && x.mode === mode)
  return v?.milliMinorPerUnit ?? 0
}

function utilizationBps(s: Snapshot, _card: CardRecord, asOf: string): { before: number; after: number; groupSpend: number; limit: number } {
  const group = s.limitGroups.find((g) => g.id === _card.limitGroupId)
  if (group === undefined || group.limitMinor <= 0) return { before: 0, after: 0, groupSpend: 0, limit: 0 }
  const groupCardIds = new Set(
    s.cards.filter((c) => c.limitGroupId === group.id).map((c) => c.id),
  )
  const groupSpend = s.transactions
    .filter((t) => groupCardIds.has(t.cardId) && t.date <= asOf)
    .reduce((sum, t) => sum + t.amountMinor, 0)
  const before = Math.floor((groupSpend * 10_000) / group.limitMinor)
  return { before, after: before, groupSpend, limit: group.limitMinor }
}

function confidenceFor(
  s: Snapshot,
  _card: CardRecord,
  matchedRuleIds: string[],
  capAgeDays: number,
  opts: RecommendationOptions,
  aggregator: boolean,
): 'high' | 'medium' | 'low' {
  const staleRules = matchedRuleIds.some((id) => {
    const r = s.rules.find((x) => x.id === id)
    if (r === undefined) return true
    if (r.last_verified === null) return true
    return daysSince(r.last_verified, opts.asOf) > 90
  })
  const staleCaps = capAgeDays > 7
  const staleCount = (staleRules ? 1 : 0) + (staleCaps ? 1 : 0)
  if (aggregator || staleCount >= 2) return 'low'
  if (staleCount === 1) return 'medium'
  return 'high'
}

export function recommend(
  s: Snapshot,
  q: Query,
  opts: RecommendationOptions,
): { ranked: Recommendation[]; split?: SplitPlan; skipped: Skipped[] } {
  const ranked: Recommendation[] = []
  const skipped: Skipped[] = []

  for (const card of s.cards) {
    if (card.status !== 'active') {
      skipped.push({ cardId: card.id, nickname: card.nickname, reason: 'card is not active' })
      continue
    }
    const rules = rulesForCard(s, card.id)
    const cardCycle = cycleForPurchase(card.statementDay, card.dueMode, card.dueValue, opts.asOf)
    const { capState, periodSpendMinor, capAgeDays } = computeCapState(s, card, opts.asOf)

    const util = utilizationBps(s, card, opts.asOf)
    const utilAfter = util.limit > 0 ? Math.floor(((util.groupSpend + q.amountMinor) * 10_000) / util.limit) : 0
    if (util.limit > 0 && utilAfter > opts.utilHardBps) {
      skipped.push({ cardId: card.id, nickname: card.nickname, reason: `utilization would reach ${Math.round(utilAfter / 100)}% (hard limit ${Math.round(opts.utilHardBps / 100)}%)` })
      continue
    }

    const txn: EvalTxn = {
      amountMinor: q.amountMinor,
      date: opts.asOf,
      category: q.category,
      mcc: q.mcc ?? null,
      merchantKey: q.merchantKey ?? null,
      channel: q.channel,
      region: q.region,
      bookingPortal: q.bookingPortal ?? false,
      weekday: weekdayOf(opts.asOf),
    }
    const res = evaluate(rules, txn, {
      capState,
      periodSpendMinor,
      periodKeys: {
        statement_cycle: cardCycle.end,
        calendar_month: opts.asOf.slice(0, 7),
        quarter: `${opts.asOf.slice(0, 4)}-Q${Math.ceil(Number(opts.asOf.slice(5, 7)) / 3)}`,
        day: opts.asOf,
      },
      txnId: 'query',
    })

    const milli = valuationMinorPerScaledUnit(s, card.programId, opts.valuationMode)
    const rewardValueMinor = Number((BigInt(res.units_scaled) * BigInt(milli)) / 100_000n)
    const fl = floatDaysFor(card.statementDay, card.dueMode, card.dueValue, opts.asOf)
    const floatValueMinor =
      opts.opportunityRateBps > 0
        ? Math.floor((q.amountMinor * opts.opportunityRateBps * fl) / (365 * 10_000))
        : 0

    const t =
      util.limit > 0 && opts.utilHardBps > opts.utilSoftBps
        ? Math.min(1, Math.max(0, (util.before - opts.utilSoftBps) / (opts.utilHardBps - opts.utilSoftBps)))
        : 0
    const penaltyMinor = Math.floor((q.amountMinor * opts.utilPenaltyBps * t) / 10_000)

    const netValueMinor = addMinor(
      addMinor(addMinor(rewardValueMinor, res.cashback_minor), floatValueMinor),
      -(res.fee_minor + penaltyMinor),
    )

    const capsAfter: CapMeter[] = []
    for (const c of res.cap_consumption) {
      const entry = capState.get(c.key)
      const limit = entry?.limit ?? 0
      const used = entry !== undefined ? entry.used : 0
      capsAfter.push({
        group: c.group,
        period: c.period,
        limit,
        used,
        remaining: Math.max(0, limit - used),
        unit: entry?.unit ?? 'points',
      })
    }

    const warnings: string[] = []
    if (res.fee_minor > 0) warnings.push(`fees of ${res.fee_minor} minor units apply`)

    ranked.push({
      cardId: card.id,
      nickname: card.nickname,
      netValueMinor,
      rewardValueMinor,
      cashbackMinor: res.cashback_minor,
      unitsScaled: res.units_scaled,
      feesMinor: res.fee_minor,
      floatDays: fl,
      payBy: payByDate(cardCycle.dueOn, opts.payByBufferDays),
      utilizationBeforeBps: util.before,
      utilizationAfterBps: utilAfter,
      capsAfter,
      warnings,
      confidence: confidenceFor(s, card, res.matched_rule_ids, capAgeDays, opts, opts.aggregatorMerchant ?? false),
      trace: res.trace,
    })
  }

  // Tie-breaks: net value desc, float desc, utilization after asc, id asc.
  ranked.sort((a, b) => {
    if (a.netValueMinor !== b.netValueMinor) return b.netValueMinor - a.netValueMinor
    if (a.floatDays !== b.floatDays) return b.floatDays - a.floatDays
    if (a.utilizationAfterBps !== b.utilizationAfterBps) return a.utilizationAfterBps - b.utilizationAfterBps
    return a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0
  })

  const split =
    ranked.length >= 2
      ? buildSplitPlan(s, q, opts, ranked.map((r) => r.cardId))
      : undefined

  return split !== undefined ? { ranked, split, skipped } : { ranked, skipped }
}