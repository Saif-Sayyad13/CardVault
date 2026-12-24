// Three-way merge for catalog rule updates (preserving user overrides) + 12-month replay diff.
import type { EarnRule } from '../domain/schema'
import type { Snapshot, RecommendationOptions } from '../domain/types'
import { recommend } from '../domain/recommend'

export interface RuleMergeConflict {
  ruleId: string
  base: EarnRule
  incoming: EarnRule
  local: EarnRule
}

export interface ThreeWayMergeResult {
  merged: EarnRule[]
  conflicts: RuleMergeConflict[]
  keptLocalIds: string[]
}

export function threeWayMergeRules(
  baseRules: readonly EarnRule[],
  incomingRules: readonly EarnRule[],
  localRules: readonly EarnRule[]
): ThreeWayMergeResult {
  const baseById = new Map(baseRules.map((r) => [r.id, r]))
  const localById = new Map(localRules.map((r) => [r.id, r]))
  const merged: EarnRule[] = []
  const conflicts: RuleMergeConflict[] = []
  const keptLocalIds: string[] = []
  const seen = new Set<string>()

  for (const inc of incomingRules) {
    seen.add(inc.id)
    const base = baseById.get(inc.id)
    const local = localById.get(inc.id)
    if (!local) {
      merged.push(inc)
      continue
    }
    const localJson = JSON.stringify(local)
    const baseJson = base ? JSON.stringify(base) : null
    const incJson = JSON.stringify(inc)
    if (base && localJson !== baseJson && incJson !== baseJson && localJson !== incJson) {
      conflicts.push({ ruleId: inc.id, base, incoming: inc, local })
      merged.push(local)
      keptLocalIds.push(inc.id)
    } else if (base && localJson !== baseJson) {
      merged.push(local)
      keptLocalIds.push(inc.id)
    } else {
      merged.push(inc)
    }
  }

  for (const local of localRules) {
    if (!seen.has(local.id)) {
      merged.push(local)
      keptLocalIds.push(local.id)
    }
  }
  return { merged, conflicts, keptLocalIds }
}

export function replayDevaluationImpactMinor(
  snapshot: Snapshot,
  proposedRules: EarnRule[],
  opts: RecommendationOptions
): { beforeTotalMinor: number; afterTotalMinor: number; deltaMinor: number } {
  const afterSnapshot: Snapshot = { ...snapshot, rules: proposedRules }
  let beforeTotalMinor = 0
  let afterTotalMinor = 0
  for (const txn of snapshot.transactions) {
    if (txn.amountMinor <= 0) continue
    const q = {
      amountMinor: txn.amountMinor,
      currency: snapshot.cards.find((c) => c.id === txn.cardId)?.currency ?? 'INR',
      category: txn.category,
      mcc: txn.mcc ?? null,
      merchantKey: txn.merchantKey ?? null,
      channel: txn.channel,
      region: txn.region,
    }
    const beforeRec = recommend(snapshot, q, { ...opts, asOf: txn.date }).ranked.find((r) => r.cardId === txn.cardId)
    const afterRec = recommend(afterSnapshot, q, { ...opts, asOf: txn.date }).ranked.find((r) => r.cardId === txn.cardId)
    beforeTotalMinor += beforeRec?.netValueMinor ?? 0
    afterTotalMinor += afterRec?.netValueMinor ?? 0
  }
  return { beforeTotalMinor, afterTotalMinor, deltaMinor: afterTotalMinor - beforeTotalMinor }
}
