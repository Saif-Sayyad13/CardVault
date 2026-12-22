// Tests for catalog-loader.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  loadCatalogIndex,
  loadCatalogPack,
  loadAllCatalogPacks,
  catalogCardToDomain,
  catalogRuleToDomain,
  validateCatalogPack,
  validateCatalogCard,
  validateCatalogRule,
} from '../../src/storage/catalog-loader'

// Mock fetch globally
const mockFetch = vi.fn()
global.fetch = mockFetch

describe('catalog-loader', () => {
  beforeEach(() => {
    mockFetch.mockReset()
  })

  describe('loadCatalogIndex', () => {
    it('fetches and parses index.json', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(['pack1', 'pack2']),
      })

      const result = await loadCatalogIndex()
      expect(result).toEqual(['pack1', 'pack2'])
      expect(mockFetch).toHaveBeenCalledWith('/catalog/index.json', { cache: 'no-store' })
    })

    it('throws on HTTP error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      })

      await expect(loadCatalogIndex()).rejects.toThrow('Failed to load catalog index: 404')
    })

    it('throws on network error', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      await expect(loadCatalogIndex()).rejects.toThrow('Network error')
    })
  })

  describe('loadCatalogPack', () => {
    it('fetches and validates pack', async () => {
      const validPack = {
        version: 1,
        cards: [
          {
            id: 'test-card',
            name: 'Test Card',
            issuer: 'Test Bank',
            programId: 'test-program',
            annualFeeMinor: 0,
            defaultStatementDay: 1,
            defaultDueMode: 'fixed_day',
            defaultDueValue: 15,
            defaultLimitGroupId: 'test-group',
            currency: 'INR',
            rules: [
              {
                priority: 100,
                valid_from: '2024-01-01',
                valid_to: null,
                match: {
                  categories: ['other'],
                  mcc_include: undefined,
                  mcc_exclude: undefined,
                  merchant_keys: undefined,
                  channel: undefined,
                  region: 'domestic',
                  amount_min_minor: undefined,
                  amount_max_minor: undefined,
                  weekdays: undefined,
                  date_window: undefined,
                  booking_portal: false,
                },
                earn: {
                  kind: 'pct_bps',
                  bps: 100,
                  units_scaled: undefined,
                  block_minor: undefined,
                  units_per_block: undefined,
                  rounding: undefined,
                  tiers: undefined,
                  base_block_minor: undefined,
                  base_units_per_block: undefined,
                  factor_bps: undefined,
                  cashback_minor: undefined,
                  stack: 'replace_base',
                },
                cap: undefined,
                fees: undefined,
              },
            ],
          },
        ],
        limitGroups: [
          { issuer: 'Test Bank', limitMinor: 1000000, currency: 'INR' },
        ],
        programs: [{ id: 'test-program', name: 'Test Program' }],
      }

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(validPack),
      })

      const result = await loadCatalogPack('test-pack')
      expect(result).toEqual(validPack)
      expect(mockFetch).toHaveBeenCalledWith('/catalog/test-pack.json', { cache: 'no-store' })
    })

    it('throws on invalid version', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ version: 2, cards: [], limitGroups: [], programs: [] }),
      })

      await expect(loadCatalogPack('bad-pack')).rejects.toThrow('Unsupported catalog pack version: 2')
    })

    it('throws on missing cards array', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ version: 1, limitGroups: [], programs: [] }),
      })

      await expect(loadCatalogPack('bad-pack')).rejects.toThrow('Invalid catalog pack: missing cards array')
    })
  })

  describe('loadAllCatalogPacks', () => {
    it('loads all packs from index', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve(['pack1', 'pack2']),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ version: 1, cards: [], limitGroups: [], programs: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ version: 1, cards: [], limitGroups: [], programs: [] }),
        })

      const result = await loadAllCatalogPacks()
      expect(result).toHaveLength(2)
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })
  })

  describe('catalogCardToDomain', () => {
    it('converts catalog card to domain CardRecord', () => {
      const catalogCard = {
        id: 'test-card',
        name: 'Test Card',
        issuer: 'Test Bank',
        programId: 'test-program',
        annualFeeMinor: 50000,
        defaultStatementDay: 5,
        defaultDueMode: 'days_after_statement' as const,
        defaultDueValue: 20,
        defaultLimitGroupId: 'test-group',
        currency: 'INR',
        rules: [],
      }

      const domainCard = catalogCardToDomain(catalogCard, 'generated-id', 1000)

      expect(domainCard).toEqual({
        id: 'generated-id',
        nickname: 'Test Card',
        issuer: 'Test Bank',
        programId: 'test-program',
        status: 'active',
        statementDay: 5,
        dueMode: 'days_after_statement',
        dueValue: 20,
        annualFeeMinor: 50000,
        limitGroupId: 'test-group',
        currency: 'INR',
      })
    })
  })

  describe('catalogRuleToDomain', () => {
    it('converts catalog rule to domain EarnRule with generated ID', () => {
      const catalogRule = {
        priority: 10,
        valid_from: '2024-01-01',
        valid_to: null,
        match: {
          categories: ['groceries'],
          mcc_include: undefined,
          mcc_exclude: undefined,
          merchant_keys: undefined,
          channel: ['pos'] as const,
          region: 'domestic' as const,
          amount_min_minor: undefined,
          amount_max_minor: undefined,
          weekdays: undefined,
          date_window: undefined,
          booking_portal: false,
        },
        earn: {
          kind: 'pct_bps' as const,
          bps: 500,
          units_scaled: undefined,
          block_minor: undefined,
          units_per_block: undefined,
          rounding: undefined,
          tiers: undefined,
          base_block_minor: undefined,
          base_units_per_block: undefined,
          factor_bps: undefined,
          cashback_minor: undefined,
          stack: 'add_to_base' as const,
        },
        cap: undefined,
        fees: undefined,
      }

      const domainRule = catalogRuleToDomain(catalogRule, 'card-1', 'rule-1')

      expect(domainRule).toEqual({
        id: 'rule-1',
        card_id: 'card-1',
        origin: 'catalog',
        priority: 10,
        valid_from: '2024-01-01',
        valid_to: null,
        engine_min: 1,
        match: catalogRule.match,
        earn: catalogRule.earn,
        cap: undefined,
        fees: undefined,
        last_verified: null,
      })
    })
  })

  describe('validation functions', () => {
    it('validateCatalogPack accepts valid pack', () => {
      const validPack = {
        version: 1,
        cards: [],
        limitGroups: [],
        programs: [],
      }
      expect(() => validateCatalogPack(validPack)).not.toThrow()
    })

    it('validateCatalogPack rejects invalid version', () => {
      expect(() => validateCatalogPack({ version: 2, cards: [], limitGroups: [], programs: [] })).toThrow()
    })

    it('validateCatalogCard validates required fields', () => {
      const validCard = {
        id: 'c1',
        name: 'Card',
        issuer: 'Bank',
        programId: 'prog',
        annualFeeMinor: 0,
        defaultStatementDay: 1,
        defaultDueMode: 'fixed_day',
        defaultDueValue: 15,
        defaultLimitGroupId: 'group',
        currency: 'INR',
        rules: [],
      }
      expect(() => validateCatalogCard(validCard)).not.toThrow()
    })

    it('validateCatalogCard rejects missing fields', () => {
      const invalidCard = { id: 'c1', name: 'Card' }
      expect(() => validateCatalogCard(invalidCard)).toThrow('missing required field')
    })

    it('validateCatalogRule validates earn kind', () => {
      const validRule = {
        priority: 100,
        valid_from: '2024-01-01',
        valid_to: null,
        match: { categories: ['other'], region: 'domestic' },
        earn: { kind: 'pct_bps', bps: 100, stack: 'replace_base' },
        cap: null,
        fees: null,
      }
      expect(() => validateCatalogRule(validRule, 'card-1')).not.toThrow()
    })

    it('validateCatalogRule rejects invalid earn kind', () => {
      const invalidRule = {
        priority: 100,
        valid_from: '2024-01-01',
        valid_to: null,
        match: { categories: ['other'], region: 'domestic' },
        earn: { kind: 'invalid_kind', stack: 'replace_base' },
        cap: null,
        fees: null,
      }
      expect(() => validateCatalogRule(invalidRule, 'card-1')).toThrow('earn.kind must be one of')
    })
  })
})