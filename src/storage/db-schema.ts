// SQLite schema definition and ordered forward migrations.
// Pure TypeScript: no DOM, storage or network imports.
import type { Snapshot, CardRecord, EarnRule, LoggedTxn, LimitGroup, CapAdjustment, ProgramValuation } from '../domain/types'
import type { CapSpec } from '../domain/schema'
import { SCHEMA_VERSION } from './types'

// Helper type with all possible earn properties as optional for safe property access after kind check
// Using explicit types instead of conditional types from discriminated union
type EarnWithAllProps = {
  kind: 'pct_bps' | 'flat_per_txn' | 'per_block' | 'slab' | 'multiplier_on_base' | 'fixed_cashback' | 'none'
  stack: 'replace_base' | 'add_to_base' | 'max_of' | 'exclusive'
  bps?: number
  units_scaled?: number
  block_minor?: number
  units_per_block?: number
  rounding?: 'floor_per_cycle' | 'floor_per_txn' | 'nearest'
  tiers?: Array<{ upto_minor: number | null; per_block_minor: number; units_per_block: number }>
  base_block_minor?: number
  base_units_per_block?: number
  factor_bps?: number
  cashback_minor?: number
}

// Helper type for cap with all properties optional
type CapWithAllProps = {
  group?: string
  period?: 'txn' | 'day' | 'statement_cycle' | 'calendar_month' | 'quarter' | 'anniversary_year' | 'lifetime'
  unit?: 'points' | 'spend'
  limit_scaled?: number
  limit_minor?: number
  after_cap?: 'base' | 'none'
}

/** SQL statements for schema version 1 (initial). */
export const SCHEMA_V1 = `
-- Cards table
CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  issuer TEXT NOT NULL,
  program_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'closed')),
  statement_day INTEGER NOT NULL CHECK (statement_day BETWEEN 0 AND 31),
  due_mode TEXT NOT NULL CHECK (due_mode IN ('fixed_day', 'days_after_statement')),
  due_value INTEGER NOT NULL,
  annual_fee_minor INTEGER NOT NULL DEFAULT 0,
  limit_group_id TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Limit groups table
CREATE TABLE limit_groups (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  limit_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Earn rules table
CREATE TABLE earn_rules (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  match_categories TEXT NOT NULL, -- JSON array
  match_mcc_include TEXT, -- JSON array
  match_mcc_exclude TEXT, -- JSON array
  match_merchant_keys TEXT, -- JSON array
  match_channel TEXT, -- JSON array
  match_region TEXT CHECK (match_region IN ('domestic', 'international')),
  match_amount_min_minor INTEGER,
  match_amount_max_minor INTEGER,
  match_weekdays TEXT, -- JSON array
  match_date_window_from TEXT,
  match_date_window_to TEXT,
  match_booking_portal INTEGER, -- 0 or 1
  earn_kind TEXT NOT NULL,
  earn_bps INTEGER,
  earn_units_scaled INTEGER,
  earn_block_minor INTEGER,
  earn_units_per_block INTEGER,
  earn_rounding TEXT,
  earn_tiers TEXT, -- JSON array
  earn_base_block_minor INTEGER,
  earn_base_units_per_block INTEGER,
  earn_factor_bps INTEGER,
  earn_cashback_minor INTEGER,
  earn_stack TEXT NOT NULL CHECK (earn_stack IN ('replace_base', 'add_to_base', 'max_of')),
  cap_group TEXT,
  cap_period TEXT CHECK (cap_period IN ('txn', 'lifetime', 'statement_cycle', 'calendar_month', 'quarter', 'day', 'anniversary')),
  cap_unit TEXT CHECK (cap_unit IN ('points', 'spend')),
  cap_limit_scaled INTEGER,
  cap_limit_minor INTEGER,
  cap_after_cap TEXT CHECK (cap_after_cap IN ('none', 'base_rate')),
  fees TEXT, -- JSON array
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
);

-- Transactions table
CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  date TEXT NOT NULL, -- YYYY-MM-DD
  posted_date TEXT,
  amount_minor INTEGER NOT NULL,
  category TEXT NOT NULL,
  mcc TEXT,
  merchant_key TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('pos', 'online', 'contactless', 'upi', 'wallet', 'recurring', 'other')),
  region TEXT NOT NULL CHECK (region IN ('domestic', 'international')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
);
CREATE INDEX idx_transactions_card_date ON transactions(card_id, date);
CREATE INDEX idx_transactions_date ON transactions(date);

-- Cap adjustments table
CREATE TABLE cap_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id TEXT NOT NULL,
  cap_key TEXT NOT NULL,
  period_start TEXT NOT NULL,
  used_scaled INTEGER NOT NULL,
  used_minor INTEGER,
  entered_on TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
);
CREATE INDEX idx_cap_adjustments_card_key ON cap_adjustments(card_id, cap_key);

-- Program valuations table
CREATE TABLE program_valuations (
  program_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('conservative', 'typical', 'optimistic')),
  milli_minor_per_unit INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (program_id, mode)
);

-- Schema version table
CREATE TABLE schema_version (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
INSERT INTO schema_version (version, applied_at) VALUES (1, strftime('%s', 'now') * 1000);
`

/** All migrations in order. Each migration upgrades from version N to N+1. */
export const MIGRATIONS: Array<{ fromVersion: number; toVersion: number; sql: string }> = [
  // Future migrations will be added here
  // Example:
  // {
  //   fromVersion: 1,
  //   toVersion: 2,
  //   sql: `ALTER TABLE cards ADD COLUMN new_column TEXT DEFAULT '';`
  // }
]

/**
 * Apply all pending migrations to bring the database to the target version.
 */
export function getMigrationSql(currentVersion: number): string[] {
  const statements: string[] = []
  for (const m of MIGRATIONS) {
    if (m.fromVersion >= currentVersion && m.toVersion <= SCHEMA_VERSION) {
      statements.push(m.sql)
    }
  }
  return statements
}

/**
 * Convert a domain Snapshot to SQL INSERT statements for the worker.
 */
export function snapshotToSql(snapshot: Snapshot, _vaultId: string): string[] {
  const now = Date.now()
  const statements: string[] = []

  // Cards
  for (const card of snapshot.cards) {
    statements.push(`
      INSERT OR REPLACE INTO cards (id, nickname, issuer, program_id, status, statement_day, due_mode, due_value, annual_fee_minor, limit_group_id, currency, created_at, updated_at)
      VALUES ('${escapeSql(card.id)}', '${escapeSql(card.nickname)}', '${escapeSql(card.issuer)}', '${escapeSql(card.programId)}', '${escapeSql(card.status)}', ${card.statementDay}, '${escapeSql(card.dueMode)}', ${card.dueValue}, ${card.annualFeeMinor}, '${escapeSql(card.limitGroupId)}', '${escapeSql(card.currency)}', ${now}, ${now});
    `)
  }

  // Limit groups
  for (const group of snapshot.limitGroups) {
    statements.push(`
      INSERT OR REPLACE INTO limit_groups (id, issuer, limit_minor, currency, created_at, updated_at)
      VALUES ('${escapeSql(group.id)}', '${escapeSql(group.issuer)}', ${group.limitMinor}, '${escapeSql(group.currency)}', ${now}, ${now});
    `)
  }

  // Earn rules
  for (const rule of snapshot.rules) {
    const match = rule.match
    const earn = rule.earn
    const cap = rule.cap
    const fees = rule.fees

    // Extract earn fields using switch with helper type for safe property access
    const earnWithProps = earn as EarnWithAllProps
    let earnBps: number | null = null
    let earnUnitsScaled: number | null = null
    let earnBlockMinor: number | null = null
    let earnUnitsPerBlock: number | null = null
    let earnRounding: 'floor_per_cycle' | 'floor_per_txn' | 'nearest' | null = null
    let earnTiers: Array<{ upto_minor: number | null; per_block_minor: number; units_per_block: number }> | null = null
    let earnBaseBlockMinor: number | null = null
    let earnBaseUnitsPerBlock: number | null = null
    let earnFactorBps: number | null = null
    let earnCashbackMinor: number | null = null
    switch (earnWithProps.kind) {
      case 'pct_bps':
        earnBps = earnWithProps.bps ?? null
        break
      case 'flat_per_txn':
        earnUnitsScaled = earnWithProps.units_scaled ?? null
        break
      case 'per_block':
        earnBlockMinor = earnWithProps.block_minor ?? null
        earnUnitsPerBlock = earnWithProps.units_per_block ?? null
        earnRounding = earnWithProps.rounding ?? null
        break
      case 'slab':
        earnTiers = earnWithProps.tiers ?? null
        break
      case 'multiplier_on_base':
        earnBaseBlockMinor = earnWithProps.base_block_minor ?? null
        earnBaseUnitsPerBlock = earnWithProps.base_units_per_block ?? null
        earnFactorBps = earnWithProps.factor_bps ?? null
        break
      case 'fixed_cashback':
        earnCashbackMinor = earnWithProps.cashback_minor ?? null
        break
      case 'none':
        break
    }

    statements.push(`
      INSERT OR REPLACE INTO earn_rules (
        id, card_id, priority, valid_from, valid_to,
        match_categories, match_mcc_include, match_mcc_exclude, match_merchant_keys,
        match_channel, match_region, match_amount_min_minor, match_amount_max_minor,
        match_weekdays, match_date_window_from, match_date_window_to, match_booking_portal,
        earn_kind, earn_bps, earn_units_scaled, earn_block_minor, earn_units_per_block,
        earn_rounding, earn_tiers, earn_base_block_minor, earn_base_units_per_block,
        earn_factor_bps, earn_cashback_minor, earn_stack,
        cap_group, cap_period, cap_unit, cap_limit_scaled, cap_limit_minor, cap_after_cap,
        fees, created_at, updated_at
      ) VALUES (
        '${escapeSql(rule.id)}', '${escapeSql(rule.card_id)}', ${rule.priority}, '${escapeSql(rule.valid_from)}', ${rule.valid_to ? `'${escapeSql(rule.valid_to)}'` : 'NULL'},
        '${escapeSql(JSON.stringify(match.categories))}', ${match.mcc_include ? `'${escapeSql(JSON.stringify(match.mcc_include))}'` : 'NULL'}, ${match.mcc_exclude ? `'${escapeSql(JSON.stringify(match.mcc_exclude))}'` : 'NULL'}, ${match.merchant_keys ? `'${escapeSql(JSON.stringify(match.merchant_keys))}'` : 'NULL'},
        ${match.channel ? `'${escapeSql(JSON.stringify(match.channel))}'` : 'NULL'}, ${match.region ? `'${escapeSql(match.region)}'` : 'NULL'}, ${match.amount_min_minor ?? 'NULL'}, ${match.amount_max_minor ?? 'NULL'},
        ${match.weekdays ? `'${escapeSql(JSON.stringify(match.weekdays))}'` : 'NULL'}, ${match.date_window?.from ? `'${escapeSql(match.date_window.from)}'` : 'NULL'}, ${match.date_window?.to ? `'${escapeSql(match.date_window.to)}'` : 'NULL'}, ${match.booking_portal ? 1 : 0},
        '${escapeSql(earn.kind)}', ${earnBps ?? 'NULL'}, ${earnUnitsScaled ?? 'NULL'}, ${earnBlockMinor ?? 'NULL'}, ${earnUnitsPerBlock ?? 'NULL'},
        ${earnRounding ? `'${escapeSql(earnRounding)}'` : 'NULL'}, ${earnTiers ? `'${escapeSql(JSON.stringify(earnTiers))}'` : 'NULL'}, ${earnBaseBlockMinor ?? 'NULL'}, ${earnBaseUnitsPerBlock ?? 'NULL'},
        ${earnFactorBps ?? 'NULL'}, ${earnCashbackMinor ?? 'NULL'}, '${escapeSql(earn.stack)}',
        ${cap?.group ? `'${escapeSql(cap.group)}'` : 'NULL'}, ${cap?.period ? `'${escapeSql(cap.period)}'` : 'NULL'}, ${cap?.unit ? `'${escapeSql(cap.unit)}'` : 'NULL'}, ${cap?.limit_scaled ?? 'NULL'}, ${cap?.limit_minor ?? 'NULL'}, ${cap?.after_cap ? `'${escapeSql(cap.after_cap)}'` : 'NULL'},
        ${fees ? `'${escapeSql(JSON.stringify(fees))}'` : 'NULL'}, ${now}, ${now}
      );
    `)
  }

  // Transactions
  for (const txn of snapshot.transactions) {
    statements.push(`
      INSERT OR REPLACE INTO transactions (id, card_id, date, posted_date, amount_minor, category, mcc, merchant_key, channel, region, created_at)
      VALUES ('${escapeSql(txn.id)}', '${escapeSql(txn.cardId)}', '${escapeSql(txn.date)}', ${txn.postedDate ? `'${escapeSql(txn.postedDate)}'` : 'NULL'}, ${txn.amountMinor}, '${escapeSql(txn.category)}', ${txn.mcc ? `'${escapeSql(txn.mcc)}'` : 'NULL'}, ${txn.merchantKey ? `'${escapeSql(txn.merchantKey)}'` : 'NULL'}, '${escapeSql(txn.channel)}', '${escapeSql(txn.region)}', ${now});
    `)
  }

  // Cap adjustments
  for (const adj of snapshot.capAdjustments) {
    const usedMinor = adj.usedMinor ?? null
    statements.push(`
      INSERT OR REPLACE INTO cap_adjustments (card_id, cap_key, period_start, used_scaled, used_minor, entered_on, created_at)
      VALUES ('${escapeSql(adj.cardId)}', '${escapeSql(adj.capKey)}', '${escapeSql(adj.periodStart)}', ${adj.usedScaled}, ${usedMinor !== null ? usedMinor : 'NULL'}, '${escapeSql(adj.enteredOn)}', ${now});
    `)
  }

  // Program valuations
  for (const val of snapshot.valuations) {
    statements.push(`
      INSERT OR REPLACE INTO program_valuations (program_id, mode, milli_minor_per_unit, updated_at)
      VALUES ('${escapeSql(val.programId)}', '${escapeSql(val.mode)}', ${val.milliMinorPerUnit}, ${now});
    `)
  }

  return statements
}

/**
 * Reconstruct a Snapshot from database query results.
 */
export function snapshotFromRows(
  cards: CardRecord[],
  limitGroups: LimitGroup[],
  rules: EarnRule[],
  transactions: LoggedTxn[],
  capAdjustments: CapAdjustment[],
  valuations: ProgramValuation[],
): Snapshot {
  return { cards, limitGroups, rules, transactions, capAdjustments, valuations }
}

/**
 * Escape a string for safe SQL interpolation (basic, for trusted data only).
 * In production, use parameterized queries via the worker.
 */
function escapeSql(str: string): string {
  return str.replace(/'/g, "''")
}

/**
 * Row mappers for converting SQLite rows to domain types.
 */
export const rowMappers = {
  card: (row: Record<string, unknown>): CardRecord => ({
    id: row.id as string,
    nickname: row.nickname as string,
    issuer: row.issuer as string,
    programId: row.program_id as string,
    status: row.status as CardRecord['status'],
    statementDay: row.statement_day as number,
    dueMode: row.due_mode as CardRecord['dueMode'],
    dueValue: row.due_value as number,
    annualFeeMinor: row.annual_fee_minor as number,
    limitGroupId: row.limit_group_id as string,
    currency: row.currency as string,
  }),

  limitGroup: (row: Record<string, unknown>): LimitGroup => ({
    id: row.id as string,
    issuer: row.issuer as string,
    limitMinor: row.limit_minor as number,
    currency: row.currency as string,
  }),

  rule: (row: Record<string, unknown>): EarnRule => {
    const earnKind = row.earn_kind as EarnRule['earn']['kind']
    const stack = row.earn_stack as EarnRule['earn']['stack']

    // Build earn object based on discriminated union kind
    let earn: EarnRule['earn']
    switch (earnKind) {
      case 'pct_bps':
        earn = { kind: 'pct_bps', bps: row.earn_bps as number, stack }
        break
      case 'flat_per_txn':
        earn = { kind: 'flat_per_txn', units_scaled: row.earn_units_scaled as number, stack }
        break
      case 'per_block':
        earn = {
          kind: 'per_block',
          block_minor: row.earn_block_minor as number,
          units_per_block: row.earn_units_per_block as number,
          rounding: (row.earn_rounding as 'floor_per_cycle' | 'floor_per_txn' | 'nearest') ?? 'floor_per_txn',
          stack,
        }
        break
      case 'slab':
        earn = {
          kind: 'slab',
          tiers: row.earn_tiers ? JSON.parse(row.earn_tiers as string) : [],
          stack,
        }
        break
      case 'multiplier_on_base':
        earn = {
          kind: 'multiplier_on_base',
          factor_bps: row.earn_factor_bps as number,
          base_block_minor: row.earn_base_block_minor as number,
          base_units_per_block: row.earn_base_units_per_block as number,
          stack,
        }
        break
      case 'fixed_cashback':
        earn = { kind: 'fixed_cashback', cashback_minor: row.earn_cashback_minor as number, stack }
        break
      case 'none':
        earn = { kind: 'none', stack }
        break
      default:
        earn = { kind: 'none', stack }
    }

    // Build cap object if present
    const capGroup = row.cap_group as string | undefined
    const capRow = row as Record<string, unknown> & CapWithAllProps
    const cap = capGroup ? {
      group: capGroup,
      period: capRow.cap_period as CapSpec['period'],
      unit: capRow.cap_unit as CapSpec['unit'],
      limit_scaled: capRow.cap_limit_scaled as number | undefined,
      limit_minor: capRow.cap_limit_minor as number | undefined,
      after_cap: (capRow.cap_after_cap as CapSpec['after_cap'] | undefined) ?? 'base',
    } : undefined

    return {
      id: row.id as string,
      card_id: row.card_id as string,
      origin: 'catalog' as const,
      priority: row.priority as number,
      valid_from: row.valid_from as string,
      valid_to: (row.valid_to as string) ?? null,
      engine_min: 1,
      last_verified: null,
      match: {
        categories: JSON.parse(row.match_categories as string),
        mcc_include: row.match_mcc_include ? JSON.parse(row.match_mcc_include as string) : undefined,
        mcc_exclude: row.match_mcc_exclude ? JSON.parse(row.match_mcc_exclude as string) : undefined,
        merchant_keys: row.match_merchant_keys ? JSON.parse(row.match_merchant_keys as string) : undefined,
        channel: row.match_channel ? JSON.parse(row.match_channel as string) : undefined,
        region: row.match_region as EarnRule['match']['region'],
        amount_min_minor: row.match_amount_min_minor as number | undefined,
        amount_max_minor: row.match_amount_max_minor as number | undefined,
        weekdays: row.match_weekdays ? JSON.parse(row.match_weekdays as string) : undefined,
        date_window: row.match_date_window_from && row.match_date_window_to
          ? { from: row.match_date_window_from as string, to: row.match_date_window_to as string }
          : undefined,
        booking_portal: Boolean(row.match_booking_portal),
      },
      earn,
      cap,
      fees: row.fees ? JSON.parse(row.fees as string) : undefined,
    }
  },

  transaction: (row: Record<string, unknown>): LoggedTxn => ({
    id: row.id as string,
    cardId: row.card_id as string,
    date: row.date as string,
    postedDate: (row.posted_date as string) ?? null,
    amountMinor: row.amount_minor as number,
    category: row.category as string,
    mcc: (row.mcc as string) ?? null,
    merchantKey: (row.merchant_key as string) ?? null,
    channel: row.channel as LoggedTxn['channel'],
    region: row.region as LoggedTxn['region'],
  }),

  capAdjustment: (row: Record<string, unknown>): CapAdjustment => {
    const result: CapAdjustment = {
      cardId: row.card_id as string,
      capKey: row.cap_key as string,
      periodStart: row.period_start as string,
      usedScaled: row.used_scaled as number,
      enteredOn: row.entered_on as string,
    }
    if (row.used_minor !== null && row.used_minor !== undefined) {
      result.usedMinor = row.used_minor as number
    }
    return result
  },

  valuation: (row: Record<string, unknown>): ProgramValuation => ({
    programId: row.program_id as string,
    mode: row.mode as ProgramValuation['mode'],
    milliMinorPerUnit: row.milli_minor_per_unit as number,
  }),
}


/** Forward migration v2: full Master Build Spec STRICT tables. */
export const SPEC_V2_MIGRATION_SQL = [
  "CREATE TABLE IF NOT EXISTS programs (id TEXT PRIMARY KEY, catalog_id TEXT, name TEXT NOT NULL, unit TEXT NOT NULL CHECK (unit IN ('points','miles','cashback','credit')), scale INTEGER NOT NULL DEFAULT 100, expiry_json TEXT NOT NULL DEFAULT '{}', pooled INTEGER NOT NULL DEFAULT 1) STRICT;",
  "CREATE TABLE IF NOT EXISTS redemption_options (id TEXT PRIMARY KEY, program_id TEXT NOT NULL REFERENCES programs(id), kind TEXT NOT NULL CHECK (kind IN ('statement_credit','cashback','voucher','merchandise','transfer','travel_portal','emi_offset','other')), label TEXT NOT NULL, units_cost_scaled INTEGER NOT NULL, value_minor INTEGER NOT NULL, fee_minor INTEGER NOT NULL DEFAULT 0, min_units_scaled INTEGER NOT NULL DEFAULT 0, transfer_json TEXT, valid_from TEXT, valid_to TEXT, source_url TEXT, last_verified TEXT) STRICT;",
  "CREATE TABLE IF NOT EXISTS milestones (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id), period TEXT NOT NULL CHECK (period IN ('statement_cycle','calendar_month','quarter','anniversary_year')), spend_target_minor INTEGER NOT NULL, reward_json TEXT NOT NULL, valid_from TEXT NOT NULL, valid_to TEXT) STRICT;",
  "CREATE TABLE IF NOT EXISTS offers (id TEXT PRIMARY KEY, card_id TEXT REFERENCES cards(id), label TEXT NOT NULL, spec_json TEXT NOT NULL, valid_from TEXT NOT NULL, valid_to TEXT NOT NULL, source_url TEXT) STRICT;",
  "CREATE TABLE IF NOT EXISTS perks (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id), label TEXT NOT NULL, period TEXT NOT NULL CHECK (period IN ('calendar_month','quarter','anniversary_year','lifetime')), allowance INTEGER NOT NULL) STRICT;",
  "CREATE TABLE IF NOT EXISTS perk_uses (id TEXT PRIMARY KEY, perk_id TEXT NOT NULL REFERENCES perks(id), used_on TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1) STRICT;",
  "CREATE TABLE IF NOT EXISTS statements (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id), cycle_start TEXT NOT NULL, cycle_end TEXT NOT NULL, generated_on TEXT NOT NULL, due_on TEXT NOT NULL, billed_minor INTEGER NOT NULL, min_due_minor INTEGER, paid_minor INTEGER NOT NULL DEFAULT 0, paid_on TEXT, units_posted_scaled INTEGER, reconciled_at TEXT, UNIQUE (card_id, cycle_end)) STRICT;",
  "CREATE TABLE IF NOT EXISTS points_ledger (id TEXT PRIMARY KEY, program_id TEXT NOT NULL REFERENCES programs(id), card_id TEXT REFERENCES cards(id), entry_date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('estimated','posted','bonus','redeemed','expired','adjustment','transfer_in','transfer_out')), units_scaled INTEGER NOT NULL, expires_on TEXT, txn_id TEXT REFERENCES transactions(id), statement_id TEXT REFERENCES statements(id), redemption_option_id TEXT REFERENCES redemption_options(id), note TEXT) STRICT;",
  "CREATE TABLE IF NOT EXISTS merchant_memory (merchant_key TEXT PRIMARY KEY, category TEXT NOT NULL, mcc TEXT, observed_on TEXT, note TEXT) STRICT;",
  "CREATE TABLE IF NOT EXISTS recurring_payments (id TEXT PRIMARY KEY, label TEXT NOT NULL, category TEXT NOT NULL, mcc TEXT, amount_minor INTEGER NOT NULL, cadence TEXT NOT NULL CHECK (cadence IN ('monthly','quarterly','yearly')), day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 31), channel TEXT NOT NULL DEFAULT 'online') STRICT;",
  "CREATE TABLE IF NOT EXISTS catalog_state (template_id TEXT PRIMARY KEY, applied_version TEXT NOT NULL, applied_on TEXT NOT NULL, base_hash TEXT NOT NULL) STRICT;",
  "CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL, op TEXT NOT NULL, before_json TEXT) STRICT;",
  "CREATE INDEX IF NOT EXISTS ix_ledger_program ON points_ledger(program_id, expires_on);"
].join('\n')
