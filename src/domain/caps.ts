// Cap-used computation: replays logged transactions through the engine and
// applies manual cap-adjustment baselines. Pure; no clock.
import { evaluate, type CapState, type EvalTxn } from './evaluator'
import { cycleForPurchase, weekdayOf } from './dates'
import type { CardRecord, Snapshot } from './types'
import type { EarnRule } from './schema'

const DAY_MS = 86_400_000

export function daysSince(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / DAY_MS)
}

function rulesForCard(s: Snapshot, cardId: string): EarnRule[] {
  return s.rules.filter((r) => r.card_id === cardId)
}

/**
 * Cap usage for one card: replays its logged transactions through the engine
 * (deterministic), then applies manual cap-adjustment baselines. A baseline is
 * authoritative on its entered_on date; logged spends after that date add on
 * top (via max, so a check-in never under-reports usage).
 */
export function computeCapState(
  s: Snapshot,
  card: CardRecord,
  asOf: string,
): { capState: CapState; periodSpendMinor: number; capAgeDays: number } {
  const rules = rulesForCard(s, card.id)
  const capState: CapState = new Map()
  const cardTxns = s.transactions
    .filter((t) => t.cardId === card.id && t.date <= asOf)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const monthKey = asOf.slice(0, 7)
  let periodSpendMinor = 0
  for (const t of cardTxns) {
    if (t.date.slice(0, 7) === monthKey) periodSpendMinor += t.amountMinor
  }

  const adjustments = s.capAdjustments.filter((a) => a.cardId === card.id && a.periodStart <= asOf)

  for (const t of cardTxns) {
    const cycle = cycleForPurchase(card.statementDay, card.dueMode, card.dueValue, t.date)
    const q: EvalTxn = {
      amountMinor: t.amountMinor,
      date: t.date,
      category: t.category,
      mcc: t.mcc ?? null,
      merchantKey: t.merchantKey ?? null,
      channel: t.channel,
      region: t.region,
      weekday: weekdayOf(t.date),
    }
    const res = evaluate(rules, q, {
      capState,
      periodKeys: {
        statement_cycle: cycle.end,
        calendar_month: t.date.slice(0, 7),
        quarter: `${t.date.slice(0, 4)}-Q${Math.ceil(Number(t.date.slice(5, 7)) / 3)}`,
        day: t.date,
      },
      txnId: t.id,
      periodSpendMinor: 0,
    })
    // Merge the post-evaluation ledger back into the running cap state.
    for (const [k, v] of res.ledger_after) {
      const existing = capState.get(k)
      capState.set(k, existing === undefined ? { ...v } : { ...v, used: Math.max(existing.used, v.used) })
    }
  }

  for (const adj of adjustments) {
    const existing = capState.get(adj.capKey)
    if (existing !== undefined) {
      const baselineUsed = existing.unit === 'spend' ? (adj.usedMinor ?? 0) : adj.usedScaled
      existing.used = Math.max(existing.used, baselineUsed)
    } else {
      const [group] = adj.capKey.split('|') as [string, string]
      const rule = rules.find((r) => r.cap?.group === group)
      const unit = rule?.cap?.unit === 'spend' ? 'spend' : 'points'
      capState.set(adj.capKey, {
        unit,
        limit: unit === 'spend' ? (rule?.cap?.limit_minor ?? 0) : (rule?.cap?.limit_scaled ?? 0),
        used: unit === 'spend' ? (adj.usedMinor ?? 0) : adj.usedScaled,
      })
    }
  }

  let capAgeDays = 999
  const latest = [...cardTxns].sort((a, b) => (a.date < b.date ? 1 : -1))[0]
  if (latest !== undefined) {
    capAgeDays = Math.min(capAgeDays, daysSince(latest.date, asOf))
  }
  const latestAdj = [...adjustments].sort((a, b) => (a.enteredOn < b.enteredOn ? 1 : -1))[0]
  if (latestAdj !== undefined) {
    capAgeDays = Math.min(capAgeDays, daysSince(latestAdj.enteredOn, asOf))
  }

  return { capState, periodSpendMinor, capAgeDays }
}