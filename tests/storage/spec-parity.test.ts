import { describe, it, expect } from 'vitest'
import { createCcv1Envelope, openCcv1Envelope, rewrapCcv1Passphrase } from '../../src/storage/ccv1-envelope'
import { threeWayMergeRules, replayDevaluationImpactMinor } from '../../src/storage/catalog-merge'
import { SPEC_V2_MIGRATION_SQL } from '../../src/storage/db-schema'
import type { EarnRule } from '../../src/domain/schema'
import type { Snapshot } from '../../src/domain/types'

describe('Master Build Spec parity', () => {
  it('defines all v2 STRICT tables including points_ledger, statements, merchant_memory, and recurring_payments', () => {
    for (const tbl of ['programs', 'redemption_options', 'milestones', 'offers', 'perks', 'perk_uses', 'statements', 'points_ledger', 'merchant_memory', 'recurring_payments', 'catalog_state', 'events']) {
      expect(SPEC_V2_MIGRATION_SQL).toContain('CREATE TABLE IF NOT EXISTS ' + tbl)
    }
  })

  it('round-trips CCV1 envelope via passphrase and recovery key, supports re-wrap, and rejects tampered gen AAD', async () => {
    const raw = new TextEncoder().encode('synthetic-vault-bytes')
    const buf = new ArrayBuffer(raw.byteLength)
    const plain = new Uint8Array(buf)
    plain.set(raw)
    const { envelope, recoveryKey } = await createCcv1Envelope('vault-test-1', plain, 'twelve-word-pass', 7)
    expect(envelope.magic).toBe('CCV1')
    expect(recoveryKey.replace(/-/g, '').length).toBeGreaterThanOrEqual(32)
    expect(await openCcv1Envelope(envelope, 'twelve-word-pass', 'passphrase')).toEqual(plain)
    expect(await openCcv1Envelope(envelope, recoveryKey, 'recovery')).toEqual(plain)
    const rewrapped = await rewrapCcv1Passphrase(envelope, 'twelve-word-pass', 'new-strong-passphrase')
    expect(await openCcv1Envelope(rewrapped, 'new-strong-passphrase', 'passphrase')).toEqual(plain)
    await expect(openCcv1Envelope(rewrapped, 'twelve-word-pass', 'passphrase')).rejects.toThrow()
    const tamperedGen = { ...envelope, gen: 8 }
    await expect(openCcv1Envelope(tamperedGen, 'twelve-word-pass', 'passphrase')).rejects.toThrow()
  })

  it('preserves user overrides during three-way catalog merge and computes devaluation delta', () => {
    const baseRule: EarnRule = {
      id: 'acme/grocery',
      card_id: 'card-1',
      origin: 'catalog',
      priority: 50,
      valid_from: '2026-01-01',
      valid_to: null,
      engine_min: 1,
      last_verified: '2026-01-01',
      match: { categories: ['groceries'] },
      earn: { kind: 'pct_bps', bps: 500, stack: 'replace_base' },
    }
    const incomingDevalued: EarnRule = { ...baseRule, earn: { kind: 'pct_bps', bps: 200, stack: 'replace_base' } }
    const localOverride: EarnRule = { ...baseRule, origin: 'user_override', earn: { kind: 'pct_bps', bps: 400, stack: 'replace_base' } }
    const merge = threeWayMergeRules([baseRule], [incomingDevalued], [localOverride])
    expect(merge.conflicts).toHaveLength(1)
    expect(merge.merged[0]?.earn).toEqual(localOverride.earn)
    const snap: Snapshot = {
      cards: [{ id: 'card-1', nickname: 'Acme Test', issuer: 'Acme', programId: 'cashback', status: 'active', statementDay: 1, dueMode: 'fixed_day', dueValue: 20, annualFeeMinor: 0, limitGroupId: 'lg-1', currency: 'INR' }],
      limitGroups: [{ id: 'lg-1', issuer: 'Acme', limitMinor: 50000000, currency: 'INR' }],
      rules: [baseRule],
      transactions: [{ id: 't1', cardId: 'card-1', date: '2026-06-10', amountMinor: 100000, category: 'groceries', channel: 'pos', region: 'domestic' }],
      capAdjustments: [],
      valuations: [{ programId: 'cashback', mode: 'conservative', milliMinorPerUnit: 100000 }],
    }
    const delta = replayDevaluationImpactMinor(snap, [incomingDevalued], {
      asOf: '2026-06-10',
      valuationMode: 'conservative',
      utilSoftBps: 3000,
      utilHardBps: 8000,
      minSplitGainMinor: 2000,
      payByBufferDays: 2,
      opportunityRateBps: 0,
      utilPenaltyBps: 50,
      capDataAgeDays: 0,
    })
    expect(delta.beforeTotalMinor).toBe(5000)
    expect(delta.afterTotalMinor).toBe(2000)
    expect(delta.deltaMinor).toBe(-3000)
  })
})
