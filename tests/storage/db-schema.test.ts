// Tests for db-schema.ts
import { describe, it, expect } from 'vitest'
import {
  SCHEMA_V1,
  MIGRATIONS,
  getMigrationSql,
  snapshotToSql,
  snapshotFromRows,
  rowMappers,
} from '../../src/storage/db-schema'
import type { Snapshot, CardRecord, EarnRule, LoggedTxn, LimitGroup, CapAdjustment, ProgramValuation } from '../../src/domain/types'

describe('db-schema', () => {
  describe('SCHEMA_V1', () => {
    it('contains all required tables', () => {
      expect(SCHEMA_V1).toContain('CREATE TABLE cards')
      expect(SCHEMA_V1).toContain('CREATE TABLE limit_groups')
      expect(SCHEMA_V1).toContain('CREATE TABLE earn_rules')
      expect(SCHEMA_V1).toContain('CREATE TABLE transactions')
      expect(SCHEMA_V1).toContain('CREATE TABLE cap_adjustments')
      expect(SCHEMA_V1).toContain('CREATE TABLE program_valuations')
      expect(SCHEMA_V1).toContain('CREATE TABLE schema_version')
    })

    it('has proper constraints', () => {
      expect(SCHEMA_V1).toContain("CHECK (status IN ('active', 'paused', 'closed'))")
      expect(SCHEMA_V1).toContain('CHECK (statement_day BETWEEN 0 AND 31)')
      expect(SCHEMA_V1).toContain("CHECK (due_mode IN ('fixed_day', 'days_after_statement'))")
      expect(SCHEMA_V1).toContain("CHECK (channel IN ('pos', 'online', 'contactless', 'upi', 'wallet', 'recurring', 'other'))")
      expect(SCHEMA_V1).toContain("CHECK (region IN ('domestic', 'international'))")
      expect(SCHEMA_V1).toContain("CHECK (earn_stack IN ('replace_base', 'add_to_base', 'max_of'))")
      expect(SCHEMA_V1).toContain("CHECK (cap_period IN ('txn', 'lifetime', 'statement_cycle', 'calendar_month', 'quarter', 'day', 'anniversary'))")
      expect(SCHEMA_V1).toContain("CHECK (cap_unit IN ('points', 'spend'))")
      expect(SCHEMA_V1).toContain("CHECK (cap_after_cap IN ('none', 'base_rate'))")
    })

    it('has indexes', () => {
      expect(SCHEMA_V1).toContain('CREATE INDEX idx_transactions_card_date ON transactions(card_id, date)')
      expect(SCHEMA_V1).toContain('CREATE INDEX idx_transactions_date ON transactions(date)')
      expect(SCHEMA_V1).toContain('CREATE INDEX idx_cap_adjustments_card_key ON cap_adjustments(card_id, cap_key)')
    })

    it('has foreign keys with cascade delete', () => {
      expect(SCHEMA_V1).toContain('FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE')
    })
  })

  describe('MIGRATIONS', () => {
    it('is an array (empty for v1)', () => {
      expect(Array.isArray(MIGRATIONS)).toBe(true)
      expect(MIGRATIONS.length).toBe(0)
    })
  })

  describe('getMigrationSql', () => {
    it('returns empty array for current version', () => {
      const sql = getMigrationSql(1)
      expect(sql).toEqual([])
    })

    it('returns empty array for future version', () => {
      const sql = getMigrationSql(5)
      expect(sql).toEqual([])
    })
  })

  describe('snapshotToSql', () => {
    it('generates SQL for empty snapshot', () => {
      const snapshot: Snapshot = {
        cards: [],
        limitGroups: [],
        rules: [],
        transactions: [],
        capAdjustments: [],
        valuations: [],
      }
      const statements = snapshotToSql(snapshot, 'vault-1')
      expect(statements).toEqual([])
    })

    it('generates INSERT statements for cards', () => {
      const snapshot: Snapshot = {
        cards: [{
          id: 'card-1',
          nickname: 'Test Card',
          issuer: 'Test Bank',
          programId: 'prog-1',
          status: 'active',
          statementDay: 5,
          dueMode: 'fixed_day',
          dueValue: 15,
          annualFeeMinor: 0,
          limitGroupId: 'group-1',
          currency: 'INR',
        }],
        limitGroups: [],
        rules: [],
        transactions: [],
        capAdjustments: [],
        valuations: [],
      }
      const statements = snapshotToSql(snapshot, 'vault-1')
      expect(statements.length).toBe(1)
      expect(statements[0]).toContain("INSERT OR REPLACE INTO cards")
      expect(statements[0]).toContain("'card-1'")
      expect(statements[0]).toContain("'Test Card'")
      expect(statements[0]).toContain("'Test Bank'")
    })

    it('generates INSERT statements for limit groups', () => {
      const snapshot: Snapshot = {
        cards: [],
        limitGroups: [{
          id: 'group-1',
          issuer: 'Test Bank',
          limitMinor: 1000000,
          currency: 'INR',
        }],
        rules: [],
        transactions: [],
        capAdjustments: [],
        valuations: [],
      }
      const statements = snapshotToSql(snapshot, 'vault-1')
      expect(statements.length).toBe(1)
      expect(statements[0]).toContain("INSERT OR REPLACE INTO limit_groups")
      expect(statements[0]).toContain("'group-1'")
      expect(statements[0]).toContain('1000000')
    })

    it('generates INSERT statements for rules with JSON fields', () => {
      const snapshot: Snapshot = {
        cards: [],
        limitGroups: [],
        rules: [{
          id: 'rule-1',
          card_id: 'card-1',
          priority: 10,
          valid_from: '2024-01-01',
          valid_to: null,
          match: {
            categories: ['groceries'],
            mcc_include: ['5411'],
            mcc_exclude: null,
            merchant_keys: null,
            channel: ['pos'],
            region: 'domestic',
            amount_min_minor: null,
            amount_max_minor: null,
            weekdays: null,
            date_window: null,
            booking_portal: false,
          },
          earn: {
            kind: 'pct_bps',
            bps: 500,
            units_scaled: null,
            block_minor: null,
            units_per_block: null,
            rounding: null,
            tiers: null,
            base_block_minor: null,
            base_units_per_block: null,
            factor_bps: null,
            cashback_minor: null,
            stack: 'add_to_base',
          },
          cap: {
            group: 'bonus',
            period: 'calendar_month',
            unit: 'points',
            limit_scaled: 10000,
            limit_minor: null,
            after_cap: 'none',
          },
          fees: null,
        }],
        transactions: [],
        capAdjustments: [],
        valuations: [],
      }
      const statements = snapshotToSql(snapshot, 'vault-1')
      expect(statements.length).toBe(1)
      const sql = statements[0]
      expect(sql).toContain("INSERT OR REPLACE INTO earn_rules")
      expect(sql).toContain("'rule-1'")
      expect(sql).toContain("'card-1'")
      expect(sql).toContain('["groceries"]')
      expect(sql).toContain('["5411"]')
      expect(sql).toContain('["pos"]')
      expect(sql).toContain('500')
      expect(sql).toContain("'calendar_month'")
      expect(sql).toContain("'points'")
      expect(sql).toContain('10000')
    })

    it('escapes single quotes in strings', () => {
      const snapshot: Snapshot = {
        cards: [{
          id: 'card-1',
          nickname: "O'Reilly Card",
          issuer: "Bank's Best",
          programId: 'prog-1',
          status: 'active',
          statementDay: 5,
          dueMode: 'fixed_day',
          dueValue: 15,
          annualFeeMinor: 0,
          limitGroupId: 'group-1',
          currency: 'INR',
        }],
        limitGroups: [],
        rules: [],
        transactions: [],
        capAdjustments: [],
        valuations: [],
      }
      const statements = snapshotToSql(snapshot, 'vault-1')
      const sql = statements[0]
      expect(sql).toContain("O''Reilly Card")
      expect(sql).toContain("Bank''s Best")
    })
  })

  describe('snapshotFromRows', () => {
    it('reconstructs snapshot from row arrays', () => {
      const cards: CardRecord[] = [{
        id: 'c1', nickname: 'Card', issuer: 'Bank', programId: 'p1', status: 'active',
        statementDay: 1, dueMode: 'fixed_day', dueValue: 15, annualFeeMinor: 0,
        limitGroupId: 'g1', currency: 'INR',
      }]
      const limitGroups: LimitGroup[] = [{ id: 'g1', issuer: 'Bank', limitMinor: 1000000, currency: 'INR' }]
      const rules: EarnRule[] = []
      const transactions: LoggedTxn[] = []
      const capAdjustments: CapAdjustment[] = []
      const valuations: ProgramValuation[] = []

      const snapshot = snapshotFromRows(cards, limitGroups, rules, transactions, capAdjustments, valuations)

      expect(snapshot.cards).toEqual(cards)
      expect(snapshot.limitGroups).toEqual(limitGroups)
      expect(snapshot.rules).toEqual(rules)
      expect(snapshot.transactions).toEqual(transactions)
      expect(snapshot.capAdjustments).toEqual(capAdjustments)
      expect(snapshot.valuations).toEqual(valuations)
    })
  })

  describe('rowMappers', () => {
    it('maps card row correctly', () => {
      const row = {
        id: 'c1',
        nickname: 'Card',
        issuer: 'Bank',
        program_id: 'p1',
        status: 'active',
        statement_day: 5,
        due_mode: 'fixed_day',
        due_value: 15,
        annual_fee_minor: 1000,
        limit_group_id: 'g1',
        currency: 'INR',
      }
      const card = rowMappers.card(row)
      expect(card).toEqual({
        id: 'c1',
        nickname: 'Card',
        issuer: 'Bank',
        programId: 'p1',
        status: 'active',
        statementDay: 5,
        dueMode: 'fixed_day',
        dueValue: 15,
        annualFeeMinor: 1000,
        limitGroupId: 'g1',
        currency: 'INR',
      })
    })

    it('maps limit group row correctly', () => {
      const row = { id: 'g1', issuer: 'Bank', limit_minor: 1000000, currency: 'INR' }
      const group = rowMappers.limitGroup(row)
      expect(group).toEqual({ id: 'g1', issuer: 'Bank', limitMinor: 1000000, currency: 'INR' })
    })

    it('maps rule row with JSON parsing', () => {
      const row = {
        id: 'r1',
        card_id: 'c1',
        priority: 10,
        valid_from: '2024-01-01',
        valid_to: null,
        match_categories: '["groceries"]',
        match_mcc_include: '["5411"]',
        match_mcc_exclude: null,
        match_merchant_keys: null,
        match_channel: '["pos"]',
        match_region: 'domestic',
        match_amount_min_minor: null,
        match_amount_max_minor: null,
        match_weekdays: null,
        match_date_window_from: null,
        match_date_window_to: null,
        match_booking_portal: 0,
        earn_kind: 'pct_bps',
        earn_bps: 500,
        earn_units_scaled: null,
        earn_block_minor: null,
        earn_units_per_block: null,
        earn_rounding: null,
        earn_tiers: null,
        earn_base_block_minor: null,
        earn_base_units_per_block: null,
        earn_factor_bps: null,
        earn_cashback_minor: null,
        earn_stack: 'add_to_base',
        cap_group: 'bonus',
        cap_period: 'calendar_month',
        cap_unit: 'points',
        cap_limit_scaled: 10000,
        cap_limit_minor: null,
        cap_after_cap: 'none',
        fees: null,
      }
      const rule = rowMappers.rule(row)
      expect(rule.id).toBe('r1')
      expect(rule.card_id).toBe('c1')
      expect(rule.match.categories).toEqual(['groceries'])
      expect(rule.match.mcc_include).toEqual(['5411'])
      expect(rule.match.channel).toEqual(['pos'])
      expect(rule.earn.kind).toBe('pct_bps')
      expect(rule.earn.bps).toBe(500)
      expect(rule.cap?.group).toBe('bonus')
      expect(rule.cap?.period).toBe('calendar_month')
    })

    it('maps transaction row correctly', () => {
      const row = {
        id: 't1',
        card_id: 'c1',
        date: '2024-01-15',
        posted_date: '2024-01-16',
        amount_minor: 50000,
        category: 'groceries',
        mcc: '5411',
        merchant_key: 'merchant-1',
        channel: 'pos',
        region: 'domestic',
      }
      const txn = rowMappers.transaction(row)
      expect(txn).toEqual({
        id: 't1',
        cardId: 'c1',
        date: '2024-01-15',
        postedDate: '2024-01-16',
        amountMinor: 50000,
        category: 'groceries',
        mcc: '5411',
        merchantKey: 'merchant-1',
        channel: 'pos',
        region: 'domestic',
      })
    })

    it('maps cap adjustment row correctly', () => {
      const row = {
        card_id: 'c1',
        cap_key: 'bonus|calendar_month|2024-01',
        period_start: '2024-01-01',
        used_scaled: 5000,
        used_minor: null,
        entered_on: '2024-01-15',
      }
      const adj = rowMappers.capAdjustment(row)
      expect(adj).toEqual({
        cardId: 'c1',
        capKey: 'bonus|calendar_month|2024-01',
        periodStart: '2024-01-01',
        usedScaled: 5000,
        usedMinor: undefined,
        enteredOn: '2024-01-15',
      })
    })

    it('maps valuation row correctly', () => {
      const row = { program_id: 'p1', mode: 'typical', milli_minor_per_unit: 2500 }
      const val = rowMappers.valuation(row)
      expect(val).toEqual({ programId: 'p1', mode: 'typical', milliMinorPerUnit: 2500 })
    })
  })
})