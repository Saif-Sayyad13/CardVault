// Tests for indexeddb.ts - using fake-indexeddb
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import {
  createVaultMeta,
  getVaultMeta,
  updateVaultMeta,
  listVaults,
  deleteVault,
  putSnapshot,
  getSnapshot,
  getLatestSnapshot,
  listSnapshots,
  deleteOldSnapshots,
  resetDbForTesting,
} from '../../src/storage/indexeddb'
import type { VaultMeta, EncryptedSnapshot, VaultId } from '../../src/storage/types'
import { indexedDB } from 'fake-indexeddb'

// Set up global indexedDB
vi.stubGlobal('indexedDB', indexedDB)
vi.stubGlobal('IDBKeyRange', indexedDB.IDBKeyRange)

describe('indexeddb', () => {
  beforeEach(() => {
    // Reset the database connection
    resetDbForTesting()
    // Re-stub globals
    vi.stubGlobal('indexedDB', indexedDB)
    vi.stubGlobal('IDBKeyRange', indexedDB.IDBKeyRange)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const baseMeta: VaultMeta = {
    id: 'vault-1' as VaultId,
    name: 'Test Vault',
    createdAt: 1000,
    updatedAt: 2000,
    schemaVersion: 1,
    kdfParams: {
      algorithm: 'argon2id',
      iterations: 3,
      memory: 65536,
      parallelism: 4,
      salt: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
    },
    currentGenerationIv: new Uint8Array(12).fill(5),
    currentGeneration: 1,
  }

  const baseSnapshot: EncryptedSnapshot = {
    vaultId: 'vault-1' as VaultId,
    generation: 1,
    createdAt: 1000,
    iv: new Uint8Array(12).fill(1),
    ciphertext: new Uint8Array([1, 2, 3, 4]),
    plaintextHash: new Uint8Array(32).fill(2),
  }

  function uniqueId(prefix: string): string {
    return `${prefix}-${Math.random().toString(36).slice(2, 9)}`
  }

  describe('createVaultMeta', () => {
    it('stores vault metadata', async () => {
      const meta = { ...baseMeta, id: uniqueId('vault') as VaultId }
      await createVaultMeta(meta)
      const result = await getVaultMeta(meta.id)
      expect(result?.id).toBe(meta.id)
      expect(result?.name).toBe('Test Vault')
    })
  })

  describe('getVaultMeta', () => {
    it('retrieves vault metadata', async () => {
      const meta = { ...baseMeta, id: uniqueId('vault') as VaultId }
      await createVaultMeta(meta)
      const result = await getVaultMeta(meta.id)
      expect(result?.id).toBe(meta.id)
      expect(result?.kdfParams.salt).toBeInstanceOf(Uint8Array)
    })

    it('returns null for missing vault', async () => {
      const result = await getVaultMeta(uniqueId('missing') as VaultId)
      expect(result).toBeNull()
    })
  })

  describe('updateVaultMeta', () => {
    it('updates vault metadata', async () => {
      const meta = { ...baseMeta, id: uniqueId('vault') as VaultId }
      await createVaultMeta(meta)
      const updatedMeta = { ...meta, name: 'Updated Vault', updatedAt: 3000 }
      await updateVaultMeta(updatedMeta)
      const result = await getVaultMeta(meta.id)
      expect(result?.name).toBe('Updated Vault')
      expect(result?.updatedAt).toBe(3000)
    })
  })

  describe('listVaults', () => {
    it('returns all vaults', async () => {
      const id1 = uniqueId('vault') as VaultId
      const id2 = uniqueId('vault') as VaultId
      await createVaultMeta({ ...baseMeta, id: id1, name: 'Vault 1' })
      await createVaultMeta({ ...baseMeta, id: id2, name: 'Vault 2' })
      const result = await listVaults()
      expect(result.length).toBeGreaterThanOrEqual(2)
      const names = result.map(v => v.name)
      expect(names).toContain('Vault 1')
      expect(names).toContain('Vault 2')
    })
  })

  describe('deleteVault', () => {
    it('deletes vault and snapshots', async () => {
      const vaultId = uniqueId('vault') as VaultId
      await createVaultMeta({ ...baseMeta, id: vaultId })
      await putSnapshot({ ...baseSnapshot, vaultId })
      await deleteVault(vaultId)
      const meta = await getVaultMeta(vaultId)
      expect(meta).toBeNull()
    })
  })

  describe('putSnapshot', () => {
    it('stores encrypted snapshot', async () => {
      const vaultId = uniqueId('vault') as VaultId
      await putSnapshot({ ...baseSnapshot, vaultId })
      const result = await getSnapshot(vaultId, 1)
      expect(result?.generation).toBe(1)
      expect(result?.iv).toBeInstanceOf(Uint8Array)
    })
  })

  describe('getSnapshot', () => {
    it('retrieves specific generation', async () => {
      const vaultId = uniqueId('vault') as VaultId
      await putSnapshot({ ...baseSnapshot, vaultId })
      const result = await getSnapshot(vaultId, 1)
      expect(result?.generation).toBe(1)
      expect(result?.iv).toBeInstanceOf(Uint8Array)
    })

    it('returns null for missing generation', async () => {
      const vaultId = uniqueId('vault') as VaultId
      const result = await getSnapshot(vaultId, 999)
      expect(result).toBeNull()
    })
  })

  describe('getLatestSnapshot', () => {
    it('returns latest generation', async () => {
      const vaultId = uniqueId('vault') as VaultId
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 1 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 2, createdAt: 2000 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 3, createdAt: 3000 })
      const result = await getLatestSnapshot(vaultId)
      expect(result?.generation).toBe(3)
    })

    it('returns null for no snapshots', async () => {
      const vaultId = uniqueId('vault') as VaultId
      const result = await getLatestSnapshot(vaultId)
      expect(result).toBeNull()
    })
  })

  describe('listSnapshots', () => {
    it('returns all snapshots sorted by generation desc', async () => {
      const vaultId = uniqueId('vault') as VaultId
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 1 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 3 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 2 })
      const result = await listSnapshots(vaultId)
      expect(result).toHaveLength(3)
      expect(result[0].generation).toBe(3)
      expect(result[1].generation).toBe(2)
      expect(result[2].generation).toBe(1)
    })
  })

  describe('deleteOldSnapshots', () => {
    it('keeps only N latest generations', async () => {
      const vaultId = uniqueId('vault') as VaultId
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 1 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 2 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 3 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 4 })
      await putSnapshot({ ...baseSnapshot, vaultId, generation: 5 })

      await deleteOldSnapshots(vaultId, 2)

      const snapshots = await listSnapshots(vaultId)
      expect(snapshots).toHaveLength(2)
      expect(snapshots[0].generation).toBe(5)
      expect(snapshots[1].generation).toBe(4)
    })
  })
})