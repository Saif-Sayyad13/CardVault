// Catalog loader: the ONLY module allowed to use fetch() for same-origin GET.
// Loads card catalog packs from /catalog/*.json. Pure TypeScript otherwise.
import type { CatalogCard, CatalogPack } from './types'
import type { EarnRule as DomainEarnRule, CapSpec, FeeSpec, MatchSpec, EarnSpec } from '../domain/schema'

const CATALOG_BASE = '/catalog/'

// Valid values from domain schema
const CAP_PERIODS = ['txn', 'day', 'statement_cycle', 'calendar_month', 'quarter', 'anniversary_year', 'lifetime'] as const
const ROUNDING = ['floor_per_txn', 'floor_per_cycle', 'nearest'] as const
const STACKS = ['replace_base', 'add_to_base', 'max_of', 'exclusive'] as const
const EARN_KINDS = ['none', 'pct_bps', 'flat_per_txn', 'per_block', 'slab', 'multiplier_on_base', 'fixed_cashback'] as const
const FEE_KINDS = ['surcharge', 'flat'] as const
const REGIONS = ['domestic', 'international'] as const
const CAP_UNITS = ['points', 'spend'] as const
const AFTER_CAP = ['base', 'none'] as const

/** Load the catalog index (list of available packs). */
export async function loadCatalogIndex(): Promise<string[]> {
  const response = await fetch(`${CATALOG_BASE}index.json`, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Failed to load catalog index: ${response.status}`)
  }
  return response.json()
}

/** Load a specific catalog pack by name. */
export async function loadCatalogPack(name: string): Promise<CatalogPack> {
  const response = await fetch(`${CATALOG_BASE}${name}.json`, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Failed to load catalog pack "${name}": ${response.status}`)
  }
  const pack = await response.json()
  return validateCatalogPack(pack)
}

/** Load all catalog packs. */
export async function loadAllCatalogPacks(): Promise<CatalogPack[]> {
  const index = await loadCatalogIndex()
  const packs = await Promise.all(index.map((name) => loadCatalogPack(name)))
  return packs
}

/** Validate a catalog pack structure. */
export function validateCatalogPack(pack: unknown): CatalogPack {
  if (!pack || typeof pack !== 'object') {
    throw new Error('Invalid catalog pack: not an object')
  }
  const p = pack as Record<string, unknown>

  if (p.version !== 1) {
    throw new Error(`Unsupported catalog pack version: ${p.version}`)
  }

  if (!Array.isArray(p.cards)) {
    throw new Error('Invalid catalog pack: missing cards array')
  }

  if (!Array.isArray(p.limitGroups)) {
    throw new Error('Invalid catalog pack: missing limitGroups array')
  }

  if (!Array.isArray(p.programs)) {
    throw new Error('Invalid catalog pack: missing programs array')
  }

  // Validate each card
  for (const card of p.cards) {
    validateCatalogCard(card)
  }

  return pack as CatalogPack
}

/** Validate a single catalog card. */
export function validateCatalogCard(card: unknown): void {
  if (!card || typeof card !== 'object') {
    throw new Error('Invalid card: not an object')
  }
  const c = card as Record<string, unknown>

  const requiredFields = ['id', 'name', 'issuer', 'programId', 'annualFeeMinor', 'defaultStatementDay', 'defaultDueMode', 'defaultDueValue', 'defaultLimitGroupId', 'currency', 'rules']
  for (const field of requiredFields) {
    if (!(field in c)) {
      throw new Error(`Invalid card: missing required field "${field}"`)
    }
  }

  if (typeof c.id !== 'string' || !c.id) throw new Error('Invalid card: id must be non-empty string')
  if (typeof c.name !== 'string' || !c.name) throw new Error('Invalid card: name must be non-empty string')
  if (typeof c.issuer !== 'string' || !c.issuer) throw new Error('Invalid card: issuer must be non-empty string')
  if (typeof c.programId !== 'string' || !c.programId) throw new Error('Invalid card: programId must be non-empty string')
  if (typeof c.annualFeeMinor !== 'number' || c.annualFeeMinor < 0) throw new Error('Invalid card: annualFeeMinor must be non-negative number')
  if (typeof c.defaultStatementDay !== 'number' || c.defaultStatementDay < 1 || c.defaultStatementDay > 28) throw new Error('Invalid card: defaultStatementDay must be 1-28')
  if (!['fixed_day', 'days_after_statement'].includes(c.defaultDueMode as string)) throw new Error('Invalid card: defaultDueMode must be fixed_day or days_after_statement')
  if (typeof c.defaultDueValue !== 'number' || c.defaultDueValue < 1) throw new Error('Invalid card: defaultDueValue must be positive number')
  if (typeof c.defaultLimitGroupId !== 'string' || !c.defaultLimitGroupId) throw new Error('Invalid card: defaultLimitGroupId must be non-empty string')
  if (typeof c.currency !== 'string' || !c.currency) throw new Error('Invalid card: currency must be non-empty string')
  if (!Array.isArray(c.rules)) throw new Error('Invalid card: rules must be array')

  // Validate rules
  for (const rule of c.rules) {
    validateCatalogRule(rule, c.id as string)
  }
}

/** Validate a catalog rule (without card_id and id which are assigned on import). */
export function validateCatalogRule(rule: unknown, cardId: string): void {
  if (!rule || typeof rule !== 'object') {
    throw new Error(`Invalid rule for card ${cardId}: not an object`)
  }
  const r = rule as Record<string, unknown>

  if (typeof r.priority !== 'number') throw new Error(`Invalid rule for card ${cardId}: priority must be number`)
  if (typeof r.valid_from !== 'string') throw new Error(`Invalid rule for card ${cardId}: valid_from must be string`)
  if (r.valid_to !== null && r.valid_to !== undefined && typeof r.valid_to !== 'string') throw new Error(`Invalid rule for card ${cardId}: valid_to must be string or null`)

  if (!r.match || typeof r.match !== 'object') throw new Error(`Invalid rule for card ${cardId}: match must be object`)
  const m = r.match as Record<string, unknown>
  if (!Array.isArray(m.categories)) throw new Error(`Invalid rule for card ${cardId}: match.categories must be array`)
  if (m.mcc_include !== undefined && !Array.isArray(m.mcc_include)) throw new Error(`Invalid rule for card ${cardId}: match.mcc_include must be array`)
  if (m.mcc_exclude !== undefined && !Array.isArray(m.mcc_exclude)) throw new Error(`Invalid rule for card ${cardId}: match.mcc_exclude must be array`)
  if (m.merchant_keys !== undefined && !Array.isArray(m.merchant_keys)) throw new Error(`Invalid rule for card ${cardId}: match.merchant_keys must be array`)
  if (m.channel !== undefined && !Array.isArray(m.channel)) throw new Error(`Invalid rule for card ${cardId}: match.channel must be array`)
  if (m.region !== undefined && !REGIONS.includes(m.region as typeof REGIONS[number])) throw new Error(`Invalid rule for card ${cardId}: match.region must be domestic or international`)
  if (m.amount_min_minor !== undefined && typeof m.amount_min_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: match.amount_min_minor must be number`)
  if (m.amount_max_minor !== undefined && typeof m.amount_max_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: match.amount_max_minor must be number`)
  if (m.weekdays !== undefined && !Array.isArray(m.weekdays)) throw new Error(`Invalid rule for card ${cardId}: match.weekdays must be array`)
  if (m.date_window !== undefined && m.date_window !== null) {
    const dw = m.date_window as Record<string, unknown>
    if (typeof dw.from !== 'string' || typeof dw.to !== 'string') throw new Error(`Invalid rule for card ${cardId}: match.date_window must have from/to strings`)
  }
  if (m.booking_portal !== undefined && typeof m.booking_portal !== 'boolean') throw new Error(`Invalid rule for card ${cardId}: match.booking_portal must be boolean`)

  if (!r.earn || typeof r.earn !== 'object') throw new Error(`Invalid rule for card ${cardId}: earn must be object`)
  const e = r.earn as Record<string, unknown>
  if (!EARN_KINDS.includes(e.kind as typeof EARN_KINDS[number])) throw new Error(`Invalid rule for card ${cardId}: earn.kind must be one of ${EARN_KINDS.join(', ')}`)
  if (e.bps !== undefined && typeof e.bps !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.bps must be number`)
  if (e.units_scaled !== undefined && typeof e.units_scaled !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.units_scaled must be number`)
  if (e.block_minor !== undefined && typeof e.block_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.block_minor must be number`)
  if (e.units_per_block !== undefined && typeof e.units_per_block !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.units_per_block must be number`)
  if (e.rounding !== undefined && !ROUNDING.includes(e.rounding as typeof ROUNDING[number])) throw new Error(`Invalid rule for card ${cardId}: earn.rounding must be one of ${ROUNDING.join(', ')}`)
  if (e.tiers !== undefined && !Array.isArray(e.tiers)) throw new Error(`Invalid rule for card ${cardId}: earn.tiers must be array`)
  if (e.base_block_minor !== undefined && typeof e.base_block_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.base_block_minor must be number`)
  if (e.base_units_per_block !== undefined && typeof e.base_units_per_block !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.base_units_per_block must be number`)
  if (e.factor_bps !== undefined && typeof e.factor_bps !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.factor_bps must be number`)
  if (e.cashback_minor !== undefined && typeof e.cashback_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: earn.cashback_minor must be number`)
  if (!STACKS.includes(e.stack as typeof STACKS[number])) throw new Error(`Invalid rule for card ${cardId}: earn.stack must be one of ${STACKS.join(', ')}`)

  if (r.cap !== undefined && r.cap !== null) {
    const cap = r.cap as Record<string, unknown>
    if (typeof cap.group !== 'string') throw new Error(`Invalid rule for card ${cardId}: cap.group must be string`)
    if (!CAP_PERIODS.includes(cap.period as typeof CAP_PERIODS[number])) throw new Error(`Invalid rule for card ${cardId}: cap.period must be one of ${CAP_PERIODS.join(', ')}`)
    if (!CAP_UNITS.includes(cap.unit as typeof CAP_UNITS[number])) throw new Error(`Invalid rule for card ${cardId}: cap.unit must be points or spend`)
    if (cap.limit_scaled !== undefined && typeof cap.limit_scaled !== 'number') throw new Error(`Invalid rule for card ${cardId}: cap.limit_scaled must be number`)
    if (cap.limit_minor !== undefined && typeof cap.limit_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: cap.limit_minor must be number`)
    if (cap.after_cap !== undefined && !AFTER_CAP.includes(cap.after_cap as typeof AFTER_CAP[number])) throw new Error(`Invalid rule for card ${cardId}: cap.after_cap must be base or none`)
  }

  if (r.fees !== undefined && r.fees !== null) {
    if (!Array.isArray(r.fees)) throw new Error(`Invalid rule for card ${cardId}: fees must be array`)
    for (const fee of r.fees) {
      if (!fee || typeof fee !== 'object') throw new Error(`Invalid rule for card ${cardId}: fee must be object`)
      const f = fee as Record<string, unknown>
      if (!FEE_KINDS.includes(f.kind as typeof FEE_KINDS[number])) throw new Error(`Invalid rule for card ${cardId}: fee.kind must be surcharge or flat`)
      if (typeof f.rate_bps !== 'number') throw new Error(`Invalid rule for card ${cardId}: fee.rate_bps must be number`)
      if (typeof f.tax_bps !== 'number') throw new Error(`Invalid rule for card ${cardId}: fee.tax_bps must be number`)
      if (f.waiver !== undefined && f.waiver !== null) {
        const w = f.waiver as Record<string, unknown>
        if (typeof w.min_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: fee.waiver.min_minor must be number`)
        if (w.max_minor !== null && w.max_minor !== undefined && typeof w.max_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: fee.waiver.max_minor must be number or null`)
        if (w.cap !== undefined && w.cap !== null) {
          const wc = w.cap as Record<string, unknown>
          if (!CAP_PERIODS.includes(wc.period as typeof CAP_PERIODS[number])) throw new Error(`Invalid rule for card ${cardId}: fee.waiver.cap.period must be one of ${CAP_PERIODS.join(', ')}`)
          if (typeof wc.limit_minor !== 'number') throw new Error(`Invalid rule for card ${cardId}: fee.waiver.cap.limit_minor must be number`)
          if (wc.unit !== undefined && wc.unit !== 'fee_minor') throw new Error(`Invalid rule for card ${cardId}: fee.waiver.cap.unit must be fee_minor`)
        }
      }
    }
  }
}

/** Convert a catalog card to a domain CardRecord with generated IDs. */
export function catalogCardToDomain(card: CatalogCard, cardId: string, _now: number = Date.now()): import('../domain/types').CardRecord {
  return {
    id: cardId,
    nickname: card.name,
    issuer: card.issuer,
    programId: card.programId,
    status: 'active',
    statementDay: card.defaultStatementDay,
    dueMode: card.defaultDueMode,
    dueValue: card.defaultDueValue,
    annualFeeMinor: card.annualFeeMinor,
    limitGroupId: card.defaultLimitGroupId,
    currency: card.currency,
  }
}

/** Convert a catalog rule to a domain EarnRule with generated ID. */
export function catalogRuleToDomain(rule: CatalogCard['rules'][0], cardId: string, ruleId: string): DomainEarnRule {
  return {
    id: ruleId,
    card_id: cardId,
    origin: 'catalog',
    priority: rule.priority,
    valid_from: rule.valid_from,
    valid_to: rule.valid_to ?? null,
    engine_min: 1,
    match: rule.match as MatchSpec,
    earn: rule.earn as EarnSpec,
    cap: rule.cap as CapSpec | undefined,
    fees: rule.fees as FeeSpec[] | undefined,
    last_verified: null,
  }
}
