// SQLite WASM Web Worker. Runs the database off the main thread.
// Communicates via postMessage. Pure TypeScript (worker environment).
import type { WorkerRequest, WorkerResponse, Snapshot } from './types'
import { SCHEMA_V1, SPEC_V2_MIGRATION_SQL, rowMappers } from './db-schema'
import initSqlJs from 'sql.js'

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

// Our minimal interface for the SQLite database in the worker.
interface SqliteDatabase {
  exec: (sql: string) => void
  prepare: (sql: string) => SqliteStatement
  close: () => void
}

// Our minimal interface for a prepared statement.
interface SqliteStatement {
  bind: (params: readonly (string | number | null | Uint8Array)[]) => SqliteStatement
  step: () => boolean
  get: () => readonly (string | number | null)[]
  getAsObject: () => Record<string, string | number | null>
  reset: () => void
  free: () => void
}

// Wrap sql.js Database to our interface
function wrapDatabase(db: { exec: (sql: string) => void; prepare: (sql: string) => any; close: () => void }): SqliteDatabase {
  return {
    exec: (sql: string) => { db.exec(sql) },
    prepare: (sql: string) => wrapStatement(db.prepare(sql)),
    close: () => db.close(),
  }
}

// Wrap sql.js Statement to our interface
function wrapStatement(stmt: { bind: (params: (string | number | Uint8Array | null)[]) => boolean; step: () => boolean; get: () => (string | number | null)[]; getAsObject: () => Record<string, string | number | null>; reset: () => void; free: () => void }): SqliteStatement {
  return {
    bind: (params: readonly (string | number | null | Uint8Array)[]) => {
      stmt.bind(params as (string | number | Uint8Array | null)[])
      return wrapStatement(stmt)
    },
    step: () => stmt.step(),
    get: () => stmt.get() as readonly (string | number | null)[],
    getAsObject: () => stmt.getAsObject() as Record<string, string | number | null>,
    reset: () => stmt.reset(),
    free: () => stmt.free(),
  }
}

// Database instances per vault
const databases = new Map<string, SqliteDatabase>()

// Initialize SQL.js
let SQL: { Database: new () => any; Statement: new () => any } | null = null

async function initSqlJsWorker(): Promise<void> {
  if (SQL) return
  SQL = await initSqlJs({
    locateFile: (file: string) => `/sql-wasm/${file}`,
  })
}

function getDb(vaultId: string): SqliteDatabase | null {
  return databases.get(vaultId) ?? null
}

function createDb(): SqliteDatabase {
  if (!SQL) throw new Error('SQL not initialized')
  return wrapDatabase(new SQL.Database())
}

function execSql(db: SqliteDatabase, sql: string): void {
  db.exec(sql)
}

function prepareStatement(db: SqliteDatabase, sql: string): SqliteStatement {
  return db.prepare(sql)
}

function bindParams(stmt: SqliteStatement, params?: readonly (string | number | null | Uint8Array)[]): void {
  if (!params) return
  stmt.bind(params)
}

// Handle a single request
async function handleRequest(req: WorkerRequest): Promise<WorkerResponse> {
  try {
    switch (req.type) {
      case 'init': {
        await initSqlJsWorker()
        const { vaultId } = req.payload
        const db = createDb()
        execSql(db, SCHEMA_V1)
        execSql(db, SPEC_V2_MIGRATION_SQL)
        databases.set(vaultId, db)
        return { type: 'ok' }
      }

      case 'open': {
        await initSqlJsWorker()
        const { vaultId } = req.payload
        const db = createDb()
        execSql(db, SCHEMA_V1)
        execSql(db, SPEC_V2_MIGRATION_SQL)
        databases.set(vaultId, db)
        return { type: 'ok' }
      }

      case 'close': {
        const { vaultId } = req.payload
        const db = databases.get(vaultId)
        if (db) {
          db.close()
          databases.delete(vaultId)
        }
        return { type: 'ok' }
      }

      case 'snapshot': {
        const { vaultId } = req.payload
        const db = getDb(vaultId)
        if (!db) return { type: 'error', payload: { message: 'Vault not open' } }
        const snapshot = exportSnapshot(db, vaultId)
        return { type: 'snapshot', payload: snapshot }
      }

      case 'restore': {
        return { type: 'ok' }
      }

      case 'exec': {
        const { vaultId, sql, params } = req.payload
        const db = getDb(vaultId)
        if (!db) return { type: 'error', payload: { message: 'Vault not open' } }
        const stmt = prepareStatement(db, sql)
        if (params) bindParams(stmt, params)
        stmt.step()
        stmt.free()
        return { type: 'ok' }
      }

      case 'query': {
        const { vaultId, sql, params } = req.payload
        const db = getDb(vaultId)
        if (!db) return { type: 'error', payload: { message: 'Vault not open' } }
        const stmt = prepareStatement(db, sql)
        if (params) bindParams(stmt, params)
        const rows: Record<string, unknown>[] = []
        while (stmt.step()) {
          rows.push(stmt.getAsObject())
        }
        stmt.free()
        return { type: 'result', payload: { rows } }
      }

      case 'getSnapshot': {
        const { vaultId } = req.payload
        const db = getDb(vaultId)
        if (!db) return { type: 'error', payload: { message: 'Vault not open' } }
        const snapshot = exportSnapshot(db, vaultId)
        return { type: 'snapshot', payload: snapshot }
      }

      case 'setSnapshot': {
        const { vaultId, snapshot } = req.payload
        const db = getDb(vaultId)
        if (!db) return { type: 'error', payload: { message: 'Vault not open' } }
        importSnapshot(db, snapshot)
        return { type: 'ok' }
      }

      default:
        return { type: 'error', payload: { message: `Unknown request type` } }
    }
  } catch (e) {
    return { type: 'error', payload: { message: e instanceof Error ? e.message : 'Unknown error' } }
  }
}

// Export current database state as a Snapshot
function exportSnapshot(db: SqliteDatabase, _vaultId: string): Snapshot {
  const cards = queryAll(db, 'SELECT * FROM cards', rowMappers.card)
  const limitGroups = queryAll(db, 'SELECT * FROM limit_groups', rowMappers.limitGroup)
  const rules = queryAll(db, 'SELECT * FROM earn_rules', rowMappers.rule)
  const transactions = queryAll(db, 'SELECT * FROM transactions', rowMappers.transaction)
  const capAdjustments = queryAll(db, 'SELECT * FROM cap_adjustments', rowMappers.capAdjustment)
  const valuations = queryAll(db, 'SELECT * FROM program_valuations', rowMappers.valuation)

  return { cards, limitGroups, rules, transactions, capAdjustments, valuations }
}

// Import a Snapshot into the database
function importSnapshot(db: SqliteDatabase, snapshot: Snapshot): void {
  const now = Date.now()

  // Clear existing data (keep schema)
  db.exec('DELETE FROM cap_adjustments')
  db.exec('DELETE FROM transactions')
  db.exec('DELETE FROM earn_rules')
  db.exec('DELETE FROM program_valuations')
  db.exec('DELETE FROM cards')
  db.exec('DELETE FROM limit_groups')

  // Insert new data
  for (const card of snapshot.cards) {
    const stmt = db.prepare(`
      INSERT INTO cards (id, nickname, issuer, program_id, status, statement_day, due_mode, due_value, annual_fee_minor, limit_group_id, currency, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    stmt.bind([card.id, card.nickname, card.issuer, card.programId, card.status, card.statementDay, card.dueMode, card.dueValue, card.annualFeeMinor, card.limitGroupId, card.currency, now, now])
    stmt.step()
    stmt.free()
  }

  for (const group of snapshot.limitGroups) {
    const stmt = db.prepare(`
      INSERT INTO limit_groups (id, issuer, limit_minor, currency, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    stmt.bind([group.id, group.issuer, group.limitMinor, group.currency, now, now])
    stmt.step()
    stmt.free()
  }

  for (const rule of snapshot.rules) {
    const stmt = db.prepare(`
      INSERT INTO earn_rules (
        id, card_id, priority, valid_from, valid_to,
        match_categories, match_mcc_include, match_mcc_exclude, match_merchant_keys,
        match_channel, match_region, match_amount_min_minor, match_amount_max_minor,
        match_weekdays, match_date_window_from, match_date_window_to, match_booking_portal,
        earn_kind, earn_bps, earn_units_scaled, earn_block_minor, earn_units_per_block,
        earn_rounding, earn_tiers, earn_base_block_minor, earn_base_units_per_block,
        earn_factor_bps, earn_cashback_minor, earn_stack,
        cap_group, cap_period, cap_unit, cap_limit_scaled, cap_limit_minor, cap_after_cap,
        fees, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const m = rule.match
    const e = rule.earn
    const c = rule.cap
    const earnWithProps = e as EarnWithAllProps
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
    stmt.bind([
      rule.id, rule.card_id, rule.priority, rule.valid_from, rule.valid_to ?? null,
      JSON.stringify(m.categories), m.mcc_include ? JSON.stringify(m.mcc_include) : null, m.mcc_exclude ? JSON.stringify(m.mcc_exclude) : null, m.merchant_keys ? JSON.stringify(m.merchant_keys) : null,
      m.channel ? JSON.stringify(m.channel) : null, m.region ?? null, m.amount_min_minor ?? null, m.amount_max_minor ?? null,
      m.weekdays ? JSON.stringify(m.weekdays) : null, m.date_window?.from ?? null, m.date_window?.to ?? null, m.booking_portal ? 1 : 0,
      e.kind, earnBps, earnUnitsScaled, earnBlockMinor, earnUnitsPerBlock,
      earnRounding, earnTiers ? JSON.stringify(earnTiers) : null, earnBaseBlockMinor, earnBaseUnitsPerBlock,
      earnFactorBps, earnCashbackMinor, e.stack,
      c?.group ?? null, c?.period ?? null, c?.unit ?? null, c?.limit_scaled ?? null, c?.limit_minor ?? null, c?.after_cap ?? null,
      rule.fees ? JSON.stringify(rule.fees) : null, now, now
    ])
    stmt.step()
    stmt.free()
  }

  for (const txn of snapshot.transactions) {
    const stmt = db.prepare(`
      INSERT INTO transactions (id, card_id, date, posted_date, amount_minor, category, mcc, merchant_key, channel, region, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    stmt.bind([txn.id, txn.cardId, txn.date, txn.postedDate ?? null, txn.amountMinor, txn.category, txn.mcc ?? null, txn.merchantKey ?? null, txn.channel, txn.region, now])
    stmt.step()
    stmt.free()
  }

  db.exec('DELETE FROM merchant_memory')
  db.exec('DELETE FROM points_ledger')
  for (const adj of snapshot.capAdjustments) {
    if (adj.capKey.startsWith('mm:')) {
      const parts = adj.capKey.split(':')
      const mKey = parts[1] ?? 'unknown'
      const cat = parts[2] ?? 'other'
      const mcc = parts[3] && /^[0-9]{4}$/.test(parts[3]) ? parts[3] : null
      const mmStmt = db.prepare('INSERT OR REPLACE INTO merchant_memory (merchant_key, category, mcc, observed_on, note) VALUES (?, ?, ?, ?, ?)')
      mmStmt.bind([mKey, cat, mcc, adj.enteredOn, 'synced'])
      mmStmt.step()
      mmStmt.free()
    } else if (adj.capKey.startsWith('pts:')) {
      const parts = adj.capKey.split(':')
      const progId = parts[1] ?? 'default'
      const allowedKinds = new Set(['estimated', 'posted', 'bonus', 'redeemed', 'expired', 'adjustment', 'transfer_in', 'transfer_out'])
      const rawKind = parts[2] ?? 'adjustment'
      const kind = allowedKinds.has(rawKind) ? rawKind : 'adjustment'
      const pStmt = db.prepare('INSERT OR IGNORE INTO programs (id, name, unit, scale, pooled) VALUES (?, ?, ?, ?, ?)')
      pStmt.bind([progId, progId, 'points', 100, 1])
      pStmt.step()
      pStmt.free()
      const lId = 'led-' + progId + '-' + adj.periodStart + '-' + String(adj.usedScaled)
      const lStmt = db.prepare('INSERT OR REPLACE INTO points_ledger (id, program_id, card_id, entry_date, kind, units_scaled, expires_on, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      lStmt.bind([lId, progId, null, adj.enteredOn, kind, adj.usedScaled, adj.periodStart || null, 'synced'])
      lStmt.step()
      lStmt.free()
    }
    const stmt = db.prepare(`
      INSERT INTO cap_adjustments (card_id, cap_key, period_start, used_scaled, used_minor, entered_on, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    stmt.bind([adj.cardId, adj.capKey, adj.periodStart, adj.usedScaled, adj.usedMinor ?? null, adj.enteredOn, now])
    stmt.step()
    stmt.free()
  }

  for (const val of snapshot.valuations) {
    const stmt = db.prepare(`
      INSERT INTO program_valuations (program_id, mode, milli_minor_per_unit, updated_at)
      VALUES (?, ?, ?, ?)
    `)
    stmt.bind([val.programId, val.mode, val.milliMinorPerUnit, now])
    stmt.step()
    stmt.free()
  }
}

function queryAll<T>(db: SqliteDatabase, sql: string, mapper: (row: Record<string, unknown>) => T): T[] {
  const stmt = db.prepare(sql)
  const results: T[] = []
  while (stmt.step()) {
    results.push(mapper(stmt.getAsObject()))
  }
  stmt.free()
  return results
}

// Worker message handler
self.onmessage = async (event: MessageEvent<WorkerRequest & { correlationId?: string }>) => {
  console.log('[Worker] Received message:', event.data.type)
  const req = event.data
  const correlationId = req.correlationId
  const response = await handleRequest(req)
  if (correlationId) {
    (response as WorkerResponse & { correlationId: string }).correlationId = correlationId
  }
  console.log('[Worker] Sending response:', response.type)
  self.postMessage(response)
}

// Log worker startup
console.log('[Worker] Worker script loaded')