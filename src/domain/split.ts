// Split planner: for a concave, piecewise-linear value function per card,
// filling the highest marginal-rate segments first is optimal. Fee waiver
// bands break concavity, so the planner also tests splits landing exactly on
// each band edge and keeps the best. A split is only suggested when its gain
// beats the user's minimum.
import { evaluate, eligibleAmountForCap, matches, type EvalTxn, type CapState } from './evaluator'
import { cycleForPurchase, weekdayOf } from './dates'
import { computeCapState } from './caps'
import type { CardRecord, Query, RecommendationOptions, Snapshot, SplitPart, SplitPlan } from './types'
import type { EarnRule } from './schema'

/** Net value (minor units) of putting `amountMinor` of the query on one card. */
export function valueAtCard(
  s: Snapshot,
  card: CardRecord,
  amountMinor: number,
  q: Query,
  opts: RecommendationOptions,
  milliMinorPerUnit: number,
): number {
  if (amountMinor <= 0) return 0
  const rules = s.rules.filter((r) => r.card_id === card.id)
  const cardCycle = cycleForPurchase(card.statementDay, card.dueMode, card.dueValue, opts.asOf)
  const { capState, periodSpendMinor } = computeCapState(s, card, opts.asOf)
  const txn: EvalTxn = {
    amountMinor,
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
    txnId: 'split-probe',
  })
  const rewardValueMinor = Number((BigInt(res.units_scaled) * BigInt(milliMinorPerUnit)) / 100_000n)
  return rewardValueMinor + res.cashback_minor - res.fee_minor
}

function milliFor(s: Snapshot, programId: string, opts: RecommendationOptions): number {
  return s.valuations.find((v) => v.programId === programId && v.mode === opts.valuationMode)?.milliMinorPerUnit ?? 0
}

/** Cap boundaries (amounts where the bonus ends) for one card at this query. */
function capBoundaries(
  s: Snapshot,
  card: CardRecord,
  q: Query,
  opts: RecommendationOptions,
  amount: number,
): number[] {
  const rules = s.rules.filter((r) => r.card_id === card.id && r.cap !== undefined)
  if (rules.length === 0) return []
  const cardCycle = cycleForPurchase(card.statementDay, card.dueMode, card.dueValue, opts.asOf)
  const { capState } = computeCapState(s, card, opts.asOf)
  const txn: EvalTxn = {
    amountMinor: amount,
    date: opts.asOf,
    category: q.category,
    mcc: q.mcc ?? null,
    merchantKey: q.merchantKey ?? null,
    channel: q.channel,
    region: q.region,
    bookingPortal: q.bookingPortal ?? false,
    weekday: weekdayOf(opts.asOf),
  }
  const boundaries: number[] = []
  const probe: EvalTxn = {
    amountMinor: amount,
    date: opts.asOf,
    category: q.category,
    mcc: q.mcc ?? null,
    merchantKey: q.merchantKey ?? null,
    channel: q.channel,
    region: q.region,
    bookingPortal: q.bookingPortal ?? false,
    weekday: weekdayOf(opts.asOf),
  }
  for (const rule of rules) {
    const cap = rule.cap
    if (cap === undefined) continue
    if (!matches(rule.match, probe)) continue // a cap on a non-matching rule bounds nothing
    const periodKey =
      cap.period === 'txn' ? 'split-probe'
      : cap.period === 'lifetime' ? 'lifetime'
      : cap.period === 'statement_cycle' ? cardCycle.end
      : cap.period === 'calendar_month' ? opts.asOf.slice(0, 7)
      : cap.period === 'quarter' ? `${opts.asOf.slice(0, 4)}-Q${Math.ceil(Number(opts.asOf.slice(5, 7)) / 3)}`
      : cap.period === 'day' ? opts.asOf
      : 'anniversary'
    const key = `${cap.group}|${cap.period}|${periodKey}`
    const entry = capState.get(key)
    const limit = entry?.limit ?? (cap.unit === 'points' ? (cap.limit_scaled ?? 0) : (cap.limit_minor ?? 0))
    const used = entry?.used ?? 0
    const remaining = Math.max(0, limit - used)
    // Eligible spend for this cap alone (assume fresh ledger for the probe).
    const fresh: CapState = new Map([[key, { unit: cap.unit, limit, used }]])
    const eligible = eligibleAmountForCap(cap, remaining, rule, txn)
    void fresh
    if (eligible > 0 && eligible < amount) boundaries.push(eligible)
  }
  return [...new Set(boundaries)].sort((a, b) => a - b)
}

/** Waiver band edges (fee rules) that could be landing points of a split. */
function waiverEdges(s: Snapshot, card: CardRecord, amount: number): number[] {
  const edges: number[] = []
  for (const rule of s.rules.filter((r) => r.card_id === card.id)) {
    for (const fee of rule.fees ?? []) {
      if (fee.kind !== 'surcharge' || fee.waiver === undefined) continue
      for (const edge of [fee.waiver.min_minor, fee.waiver.max_minor]) {
        if (edge !== null && edge > 0 && edge < amount) edges.push(edge)
      }
    }
  }
  return [...new Set(edges)]
}

type Segment = {
  cardId: string
  from: number // cumulative amount at segment start for this card
  to: number // cumulative amount at segment end
  rateNum: number // marginal value numerator (integer arithmetic for ordering)
  rateDen: number
}

function segmentsForCard(
  s: Snapshot,
  card: CardRecord,
  q: Query,
  opts: RecommendationOptions,
  amount: number,
  boundaries: number[],
): Segment[] {
  const milli = milliFor(s, card.programId, opts)
  const points = [0, ...boundaries, amount]
  const values: number[] = []
  for (const p of points) values.push(valueAtCard(s, card, p, q, opts, milli))
  const segs: Segment[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i] as number
    const to = points[i + 1] as number
    if (to <= from) continue
    segs.push({
      cardId: card.id,
      from,
      to,
      rateNum: (values[i + 1] as number) - (values[i] as number),
      rateDen: to - from,
    })
  }
  return segs
}

function betterRate(a: Segment, b: Segment): number {
  // Compare a.rateNum/a.rateDen vs b: cross-multiply with BigInt to stay exact.
  const lhs = BigInt(a.rateNum) * BigInt(b.rateDen)
  const rhs = BigInt(b.rateNum) * BigInt(a.rateDen)
  if (lhs > rhs) return -1
  if (lhs < rhs) return 1
  return 0
}

export function buildSplitPlan(
  s: Snapshot,
  q: Query,
  opts: RecommendationOptions,
  cardIds: string[],
): SplitPlan | undefined {
  const amount = q.amountMinor
  const cards = cardIds
    .map((id) => s.cards.find((c) => c.id === id))
    .filter((c): c is CardRecord => c !== undefined)
  if (cards.length < 2) return undefined

  // Best single card.
  let bestSingle: { cardId: string; value: number } = { cardId: '', value: Number.MIN_SAFE_INTEGER }
  for (const card of cards) {
    const v = valueAtCard(s, card, amount, q, opts, milliFor(s, card.programId, opts))
    if (v > bestSingle.value) bestSingle = { cardId: card.id, value: v }
  }

  // Water-fill segments.
  const segsByCard = new Map<string, Segment[]>()
  for (const card of cards) {
    segsByCard.set(card.id, segmentsForCard(s, card, q, opts, amount, capBoundaries(s, card, q, opts, amount)))
  }
  const allocated = new Map<string, number>(cards.map((c) => [c.id, 0]))
  let remaining = amount
  const filledIdx = new Map<string, number>(cards.map((c) => [c.id, 0]))

  while (remaining > 0) {
    // Candidate segments: the next unfilled segment of each card.
    let best: Segment | null = null
    for (const card of cards) {
      const segs = segsByCard.get(card.id) as Segment[]
      const idx = filledIdx.get(card.id) as number
      if (idx >= segs.length) continue
      const seg = segs[idx] as Segment
      if (seg.rateNum <= 0) continue // stop extending a card once marginal value is non-positive
      if (best === null || betterRate(seg, best) < 0) best = seg
    }
    if (best === null) break
    const take = Math.min(remaining, best.to - best.from)
    allocated.set(best.cardId, (allocated.get(best.cardId) as number) + take)
    remaining -= take
    const segs = segsByCard.get(best.cardId) as Segment[]
    filledIdx.set(best.cardId, (filledIdx.get(best.cardId) as number) + 1)
    void segs
  }

  const parts: SplitPart[] = []
  for (const card of cards) {
    const a = allocated.get(card.id) as number
    if (a > 0) parts.push({ cardId: card.id, amountMinor: a })
  }
  parts.sort((x, y) => (x.cardId < y.cardId ? -1 : 1))

  // Waiver-band-edge candidates: put exactly the edge amount on the fee card,
  // everything else on the best single card.
  let bestPlan: SplitPlan | undefined
  const consider = (candParts: SplitPart[]) => {
    const sum = candParts.reduce((t, p) => t + p.amountMinor, 0)
    if (sum !== amount) return
    const v = candParts.reduce((t, p) => {
      const card = cards.find((c) => c.id === p.cardId) as CardRecord
      return t + valueAtCard(s, card, p.amountMinor, q, opts, milliFor(s, card.programId, opts))
    }, 0)
    if (bestPlan === undefined || v > bestPlan.totalValueMinor) {
      bestPlan = {
        parts: [...candParts].sort((x, y) => (x.cardId < y.cardId ? -1 : 1)),
        totalValueMinor: v,
        gainVersusBestSingleMinor: v - bestSingle.value,
      }
    }
  }

  if (parts.length >= 2) consider(parts)

  for (const card of cards) {
    for (const edge of waiverEdges(s, card, amount)) {
      const other = amount - edge
      if (other <= 0) continue
      const otherCardId = bestSingle.cardId
      if (otherCardId === card.id) continue
      consider([
        { cardId: card.id, amountMinor: edge },
        { cardId: otherCardId, amountMinor: other },
      ])
    }
  }

  if (bestPlan === undefined || bestPlan.parts.length < 2) return undefined
  if (bestPlan.gainVersusBestSingleMinor < opts.minSplitGainMinor) return undefined
  return bestPlan
}

/** Exposed for tests: rules of a card. */
export function cardRules(s: Snapshot, cardId: string): EarnRule[] {
  return s.rules.filter((r) => r.card_id === cardId)
}