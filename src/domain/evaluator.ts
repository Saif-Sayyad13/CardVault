// The rule engine. Pure function: rules in, (units, cashback, fees, cap
// consumption, trace) out. Never reads a clock, never throws on valid input.
import type { CapSpec, EarnRule, MatchSpec } from './schema'
import { bpsOf } from './money'
import { categoriesMatch } from './taxonomy'

export type Channel = 'pos' | 'online' | 'contactless' | 'upi' | 'wallet' | 'recurring' | 'other'

export type EvalTxn = {
  amountMinor: number
  date: string // YYYY-MM-DD
  category: string
  mcc?: string | null
  merchantKey?: string | null
  channel: Channel
  region: 'domestic' | 'international'
  bookingPortal?: boolean
  weekday?: number // 0=Sun..6=Sat; derived by caller if absent
}

/** Cap period keys, computed by the caller (the evaluator never reads a clock). */
export type PeriodKeys = Partial<Record<CapSpec['period'], string>>

/** A cap's current state for one period key. Mutated only inside evaluate(). */
export type CapStateEntry = { unit: 'points' | 'spend'; limit: number; used: number }
export type CapState = Map<string, CapStateEntry> // key: `${group}|${period}|${periodKey}`

export type CapConsumption = {
  key: string
  group: string
  period: CapSpec['period']
  period_key: string
  points_used_scaled: number
  spend_used_minor: number
  fee_waived_minor: number
}

export type TraceStep = {
  rule_id: string
  outcome: 'matched' | 'no_match' | 'not_valid' | 'capped' | 'overridden'
  detail: string
}

export type EvalResult = {
  units_scaled: number
  cashback_minor: number
  fee_minor: number
  matched_rule_ids: string[]
  cap_consumption: CapConsumption[]
  /** The full cap ledger AFTER this evaluation (seed state + consumption). */
  ledger_after: CapState
  trace: TraceStep[]
  warnings: string[]
}

// ---------------------------------------------------------------- matching

export function matches(rule: MatchSpec, txn: EvalTxn): boolean {
  if (!categoriesMatch(rule.categories, txn.category, txn.mcc ?? null)) return false
  const mcc = txn.mcc ?? null
  if (rule.mcc_include && rule.mcc_include.length > 0) {
    if (mcc === null || !rule.mcc_include.includes(mcc)) return false
  }
  if (rule.mcc_exclude && mcc !== null && rule.mcc_exclude.includes(mcc)) return false
  if (rule.merchant_keys && rule.merchant_keys.length > 0) {
    if (txn.merchantKey === null || txn.merchantKey === undefined || !rule.merchant_keys.includes(txn.merchantKey)) {
      return false
    }
  }
  if (rule.channel && !rule.channel.includes(txn.channel)) return false
  if (rule.region && rule.region !== txn.region) return false
  if (rule.amount_min_minor !== undefined && txn.amountMinor < rule.amount_min_minor) return false
  if (rule.amount_max_minor !== undefined && txn.amountMinor > rule.amount_max_minor) return false
  if (rule.weekdays && rule.weekdays.length > 0) {
    const wd = txn.weekday
    if (wd === undefined || !rule.weekdays.includes(wd)) return false
  }
  if (rule.date_window && (txn.date < rule.date_window.from || txn.date > rule.date_window.to)) return false
  if (rule.booking_portal !== undefined && (txn.bookingPortal ?? false) !== rule.booking_portal) return false
  return true
}

function isValidOn(rule: EarnRule, date: string): boolean {
  if (date < rule.valid_from) return false
  if (rule.valid_to !== null && date > rule.valid_to) return false
  return true
}

// ------------------------------------------------------------- earn values

type ComponentValue = { units_scaled: number; cashback_minor: number }

function perBlockUnits(amountMinor: number, blockMinor: number, unitsPerBlock: number, rounding: string): number {
  const blocks =
    rounding === 'nearest'
      ? Math.round(amountMinor / blockMinor)
      : Math.floor(amountMinor / blockMinor)
  return blocks * unitsPerBlock
}

function slabUnits(amountMinor: number, periodSpendMinor: number, tiers: NonNullable<Extract<EarnRule['earn'], { kind: 'slab' }>>['tiers']): number {
  let units = 0
  let cursor = periodSpendMinor
  for (const tier of tiers) {
    const tierEnd = tier.upto_minor === null ? Number.MAX_SAFE_INTEGER : tier.upto_minor
    const overlapStart = Math.max(cursor, periodSpendMinor)
    const overlapEnd = Math.min(tierEnd, periodSpendMinor + amountMinor)
    if (overlapEnd > overlapStart) {
      const covered = overlapEnd - overlapStart
      units += Math.floor(covered / tier.per_block_minor) * tier.units_per_block
    }
    if (tier.upto_minor === null) break
    cursor = tierEnd
    if (periodSpendMinor + amountMinor <= tierEnd) break
  }
  return units
}

function componentValue(
  rule: EarnRule,
  txn: EvalTxn,
  baseComponent: ComponentValue | null,
  periodSpendMinor: number,
): ComponentValue {
  const earn = rule.earn
  switch (earn.kind) {
    case 'none':
      return { units_scaled: 0, cashback_minor: 0 }
    case 'pct_bps':
      return { units_scaled: 0, cashback_minor: bpsOf(txn.amountMinor, earn.bps) }
    case 'flat_per_txn':
      return { units_scaled: earn.units_scaled, cashback_minor: 0 }
    case 'per_block':
      return { units_scaled: perBlockUnits(txn.amountMinor, earn.block_minor, earn.units_per_block, earn.rounding), cashback_minor: 0 }
    case 'slab':
      return { units_scaled: slabUnits(txn.amountMinor, periodSpendMinor, earn.tiers), cashback_minor: 0 }
    case 'multiplier_on_base': {
      const base =
        baseComponent !== null
          ? baseComponent
          : { units_scaled: perBlockUnits(txn.amountMinor, earn.base_block_minor, earn.base_units_per_block, 'floor_per_txn'), cashback_minor: 0 }
      return { units_scaled: Math.floor((base.units_scaled * earn.factor_bps) / 10_000), cashback_minor: 0 }
    }
    case 'fixed_cashback':
      return { units_scaled: 0, cashback_minor: earn.cashback_minor }
  }
}

// ------------------------------------------------------------------ caps

function capKeyOf(rule: EarnRule, ctx: { periodKeys: PeriodKeys; txnId: string }): string | null {
  if (rule.cap === undefined) return null
  const period = rule.cap.period
  const pk =
    period === 'txn' ? ctx.txnId : period === 'lifetime' ? 'lifetime' : (ctx.periodKeys[period] ?? null)
  if (pk === null) return null
  return `${rule.cap.group}|${period}|${pk}`
}

function capLimit(entry: CapStateEntry | undefined, cap: CapSpec): number {
  if (entry !== undefined) return entry.limit
  return cap.unit === 'points' ? (cap.limit_scaled ?? 0) : (cap.limit_minor ?? 0)
}

/** Largest amount whose bonus units fit within `remaining` cap units. */
export function eligibleAmountForCap(
  cap: CapSpec,
  remaining: number,
  rule: EarnRule,
  txn: EvalTxn,
): number {
  if (remaining <= 0) return 0
  const full = componentValue(rule, txn, null, 0)
  const fullSpend = txn.amountMinor
  if (cap.unit === 'spend') return Math.min(fullSpend, remaining)
  // points cap
  const totalUnits = full.units_scaled
  if (totalUnits <= remaining) return fullSpend
  if (totalUnits === 0) return fullSpend
  // Scale down proportionally at block granularity, then verify.
  const earn = rule.earn
  if (earn.kind === 'per_block') {
    const blocksAllowed = Math.floor(remaining / earn.units_per_block)
    const amount = blocksAllowed * earn.block_minor
    return Math.min(fullSpend, amount)
  }
  if (earn.kind === 'flat_per_txn') {
    return remaining >= earn.units_scaled ? fullSpend : 0
  }
  // pct/slab/fallback: floor the amount proportionally (conservative).
  const scaled = Math.floor((fullSpend * remaining) / totalUnits)
  return Math.max(0, Math.min(fullSpend, scaled))
}

function applyFees(
  rule: EarnRule,
  txn: EvalTxn,
  ledger: CapState,
  consumption: CapConsumption[],
  ctx: { periodKeys: PeriodKeys; txnId: string },
  trace: TraceStep[],
): number {
  let total = 0
  if (rule.fees === undefined) return 0
  for (const fee of rule.fees) {
    if (fee.kind !== 'surcharge') continue
    const gross = bpsOf(txn.amountMinor, fee.rate_bps)
    let waived = 0
    if (fee.waiver !== undefined) {
      const inBand =
        txn.amountMinor >= fee.waiver.min_minor &&
        (fee.waiver.max_minor === null || txn.amountMinor <= fee.waiver.max_minor)
      if (inBand) {
        waived = gross
        if (fee.waiver.cap !== undefined) {
          const wKey = `${rule.id}|waiver|${fee.waiver.cap.period}|${ctx.periodKeys[fee.waiver.cap.period] ?? ctx.txnId}`
          const wEntry = ledger.get(wKey)
          const wLimit = fee.waiver.cap.limit_minor
          const wUsed = wEntry?.used ?? 0
          waived = Math.min(gross, Math.max(0, wLimit - wUsed))
          ledger.set(wKey, { unit: 'spend', limit: wLimit, used: wUsed + waived })
          consumption.push({ key: wKey, group: `${rule.id}-waiver`, period: fee.waiver.cap.period, period_key: ctx.periodKeys[fee.waiver.cap.period] ?? ctx.txnId, points_used_scaled: 0, spend_used_minor: 0, fee_waived_minor: waived })
        }
      }
    }
    const charged = gross - waived
    const tax = bpsOf(charged, fee.tax_bps)
    total += charged + tax
    if (waived > 0) {
      trace.push({ rule_id: rule.id, outcome: 'matched', detail: `fee waived ${waived} of ${gross} minor units` })
    }
  }
  return total
}

// ------------------------------------------------------------- evaluate

export type EvaluateOptions = {
  /** Spend logged so far in the current period, for slab rules. */
  periodSpendMinor?: number
  /** Period keys for cap accounting; caller computes from the txn date. */
  periodKeys?: PeriodKeys
  /** Stable id for the 'txn' period key. */
  txnId?: string
  /** Existing cap usage (logged spends, manual baselines), keyed as in CapState. */
  capState?: CapState
}

export function evaluate(rules: EarnRule[], txn: EvalTxn, opts: EvaluateOptions = {}): EvalResult {
  const trace: TraceStep[] = []
  const warnings: string[] = []
  const periodSpendMinor = opts.periodSpendMinor ?? 0
  const txnId = opts.txnId ?? txn.date
  const ctx = { periodKeys: opts.periodKeys ?? {}, txnId }

  const valid = rules.filter((r) => isValidOn(r, txn.date))
  for (const r of rules) {
    if (!valid.includes(r)) {
      trace.push({ rule_id: r.id, outcome: 'not_valid', detail: 'outside validity window on txn date' })
    }
  }
  const matched = valid.filter((r) => matches(r.match, txn))
  for (const r of valid) {
    if (!matched.includes(r)) {
      trace.push({ rule_id: r.id, outcome: 'no_match', detail: 'match conditions failed' })
    }
  }
  const sorted = [...matched].sort((a, b) => a.priority - b.priority)

  // Base component: lowest-priority replace_base rule (usually priority 0).
  const baseRules = sorted.filter((r) => r.earn.stack === 'replace_base' && r.earn.kind !== 'none')
  const baseRule = baseRules.length > 0 ? baseRules[0] as EarnRule : null
  const exclusiveRule = [...sorted].reverse().find((r) => r.earn.stack === 'exclusive')

  let components: EarnRule[]
  if (exclusiveRule !== undefined) {
    components = [exclusiveRule]
    for (const r of sorted) {
      if (r !== exclusiveRule && r !== baseRule) {
        trace.push({ rule_id: r.id, outcome: 'overridden', detail: `exclusive rule ${exclusiveRule.id} wins` })
      }
    }
  } else {
    components = []
    if (baseRule !== null) components.push(baseRule)
    for (const r of sorted) {
      if (r === baseRule) continue
      if (r.earn.kind === 'none') continue
      if (r.earn.stack === 'add_to_base' || r.earn.stack === 'max_of') components.push(r)
    }
  }

  // Evaluate components independently (uncapped) for max_of resolution and multiplier base.
  const baseValue = baseRule !== null ? componentValue(baseRule, txn, null, periodSpendMinor) : null
  const resolved: EarnRule[] = []
  for (const r of components) {
    if (r.earn.stack === 'max_of' && baseRule !== null && baseRule !== r) {
      const v = componentValue(r, txn, baseValue, periodSpendMinor)
      if ((baseValue as ComponentValue).units_scaled >= v.units_scaled) {
        trace.push({ rule_id: r.id, outcome: 'overridden', detail: 'max_of: base rate is at least as good' })
        continue
      }
    }
    resolved.push(r)
  }

  // Local cap ledger seeded from the caller's state, consumed in priority order.
  const ledger: CapState = opts.capState !== undefined ? new Map(opts.capState) : new Map()
  const consumption: CapConsumption[] = []
  let unitsTotal = 0
  let cashbackTotal = 0
  let feeTotal = 0

  for (const rule of resolved) {
    const key = capKeyOf(rule, ctx)
    let amountForRule = txn.amountMinor

    if (rule.cap !== undefined && key !== null) {
      const entry = ledger.get(key)
      const limit = capLimit(entry, rule.cap)
      const used = entry?.used ?? 0
      const remaining = Math.max(0, limit - used)
      const eligible = eligibleAmountForCap(rule.cap, remaining, rule, txn)
      if (eligible === 0) {
        trace.push({ rule_id: rule.id, outcome: 'capped', detail: `cap ${rule.cap.group} fully used` })
        continue
      }
      if (eligible < txn.amountMinor) {
        trace.push({
          rule_id: rule.id,
          outcome: 'capped',
          detail: `cap ${rule.cap.group} allows only ${eligible} of ${txn.amountMinor} minor units`,
        })
        // Straddle semantics: with add_to_base stacking the base component
        // already earns on the FULL amount (evaluated separately), so here we
        // only add the bonus portion up to the cap. With replace_base stacking
        // (the capped rule IS the base) there is no fallback rate to add.
        if (rule.cap.after_cap === 'none') {
          amountForRule = eligible
        } else if (rule.earn.stack === 'add_to_base') {
          const partial = { ...txn, amountMinor: eligible }
          const v = componentValue(rule, partial, baseValue, periodSpendMinor)
          unitsTotal += v.units_scaled
          cashbackTotal += v.cashback_minor
          if (rule.cap.unit === 'points') {
            ledger.set(key, { unit: 'points', limit, used: used + v.units_scaled })
            consumption.push({ key, group: rule.cap.group, period: rule.cap.period, period_key: ctx.periodKeys[rule.cap.period] ?? txnId, points_used_scaled: v.units_scaled, spend_used_minor: eligible, fee_waived_minor: 0 })
          } else {
            ledger.set(key, { unit: 'spend', limit, used: used + eligible })
            consumption.push({ key, group: rule.cap.group, period: rule.cap.period, period_key: ctx.periodKeys[rule.cap.period] ?? txnId, points_used_scaled: 0, spend_used_minor: eligible, fee_waived_minor: 0 })
          }
          amountForRule = -1 // marker: already accounted
        } else {
          amountForRule = eligible
        }
      }
    }

    if (amountForRule === -1) continue

    const partialTxn = amountForRule === txn.amountMinor ? txn : { ...txn, amountMinor: amountForRule }
    const value = componentValue(rule, partialTxn, baseValue, periodSpendMinor)
    unitsTotal += value.units_scaled
    cashbackTotal += value.cashback_minor

    if (rule.cap !== undefined && key !== null) {
      const entry = ledger.get(key)
      const limit = capLimit(entry, rule.cap)
      const used = entry?.used ?? 0
      if (rule.cap.unit === 'points') {
        ledger.set(key, { unit: 'points', limit, used: used + value.units_scaled })
        consumption.push({ key, group: rule.cap.group, period: rule.cap.period, period_key: ctx.periodKeys[rule.cap.period] ?? txnId, points_used_scaled: value.units_scaled, spend_used_minor: amountForRule, fee_waived_minor: 0 })
      } else {
        ledger.set(key, { unit: 'spend', limit, used: used + amountForRule })
        consumption.push({ key, group: rule.cap.group, period: rule.cap.period, period_key: ctx.periodKeys[rule.cap.period] ?? txnId, points_used_scaled: 0, spend_used_minor: amountForRule, fee_waived_minor: 0 })
      }
    }
    trace.push({ rule_id: rule.id, outcome: 'matched', detail: `+${value.units_scaled} scaled units, +${value.cashback_minor} minor cashback` })
  }

  // Fees apply to every matched rule, including earn:'none' rules (surcharges
  // on excluded categories) and rules overridden by stacking.
  for (const rule of sorted) {
    feeTotal += applyFees(rule, txn, ledger, consumption, ctx, trace)
  }

  return {
    units_scaled: unitsTotal,
    cashback_minor: cashbackTotal,
    fee_minor: feeTotal,
    matched_rule_ids: resolved.map((r) => r.id),
    cap_consumption: consumption,
    ledger_after: ledger,
    trace,
    warnings,
  }
}