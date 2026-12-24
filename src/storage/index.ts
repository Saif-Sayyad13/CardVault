// Main storage API: vault management, encryption, worker coordination, and snapshots.
// Pure TypeScript: no DOM, storage or network imports (except indexedDB, navigator.locks, crypto globals).
import {
  randomBytes,
  deriveKey,
  encrypt,
  decrypt,
  sha256,
  snapshotToBytes,
  bytesToSnapshot,
  createEncryptedSnapshot,
  decryptSnapshot,
  ARGON2ID_PARAMS,
} from './crypto'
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
} from './indexeddb'
import { requestWriterLock, requestReaderLock, releaseLock, getLockStatus, isWriter, isReader, onLockChange, queryLockState } from './locks'
import { isValidPan, extractLast4, sanitizePanInput, validateNoFullPan, maskPan, detectCardBrand } from './guardrail'
import { loadCatalogIndex, loadCatalogPack, loadAllCatalogPacks, catalogCardToDomain, catalogRuleToDomain } from './catalog-loader'
import { SCHEMA_V1, snapshotToSql, snapshotFromRows, rowMappers } from './db-schema'
import { recommend } from '../domain/recommend'
import type { Query, RecommendationOptions } from '../domain/types'
import type {
  VaultId,
  VaultMeta,
  EncryptedSnapshot,
  VaultHandle,
  Snapshot,
  WorkerRequest,
  WorkerResponse,
} from './types'

// Worker instance
let worker: Worker | null = null
const workerMessageHandlers = new Map<string, (response: WorkerResponse) => void>()
let messageId = 0

/** Initialize the storage system (call once on app start). */
export async function initStorage(): Promise<void> {
  if (worker) return

  // Create worker from the worker.ts module
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const response = event.data
    // Handle responses with correlation IDs
    if (response && typeof response === 'object' && 'correlationId' in response) {
      const handler = workerMessageHandlers.get((response as WorkerResponse & { correlationId: string }).correlationId)
      if (handler) {
        workerMessageHandlers.delete((response as WorkerResponse & { correlationId: string }).correlationId)
        handler(response)
      }
    }
  }

  worker.onerror = (error) => {
    console.error('Storage worker error:', error)
    worker = null
  }
}

/** Send a request to the worker and wait for response. */
async function sendToWorker<T>(request: WorkerRequest): Promise<T> {
  if (!worker) throw new Error('Storage not initialized. Call initStorage() first.')

  const correlationId = `msg-${++messageId}`
  const requestWithId = { ...request, correlationId } as WorkerRequest & { correlationId: string }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      workerMessageHandlers.delete(correlationId)
      reject(new Error('Worker request timeout'))
    }, 30000)

    workerMessageHandlers.set(correlationId, (response) => {
      clearTimeout(timeout)
      if (response.type === 'error') {
        reject(new Error(response.payload.message))
      } else {
        resolve(response as T)
      }
    })

    worker!.postMessage(requestWithId)
  })
}


const sessionKeys = new Map<string, CryptoKey>()

export async function persistVaultState(vaultId: VaultId): Promise<number | null> {
  const key = sessionKeys.get(vaultId)
  if (!key) return null
  const meta = await getVaultMeta(vaultId)
  if (!meta) return null
  const response = await sendToWorker<{ type: 'snapshot'; payload: Snapshot }>({ type: 'snapshot', payload: { vaultId } })
  const nextGeneration = meta.currentGeneration + 1
  const encryptedSnapshot = await createEncryptedSnapshot(key, response.payload, nextGeneration, vaultId)
  await putSnapshot(encryptedSnapshot)
  meta.currentGeneration = nextGeneration
  meta.currentGenerationIv = encryptedSnapshot.iv
  meta.updatedAt = Date.now()
  await updateVaultMeta(meta)
  await deleteOldSnapshots(vaultId, 3)
  return nextGeneration
}

/** Create a new vault with a passphrase. */
export async function createVault(name: string, passphrase: string): Promise<VaultId> {
  const vaultId = `vault-${randomBytes(8).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '')}` as VaultId
  const salt = randomBytes(ARGON2ID_PARAMS.saltLength)
  const { cryptoKey } = await deriveKey(passphrase, salt)
  sessionKeys.set(vaultId, cryptoKey)
  const iv = randomBytes(12)

  // Create empty snapshot
  const emptySnapshot: Snapshot = {
    cards: [],
    limitGroups: [],
    rules: [],
    transactions: [],
    capAdjustments: [],
    valuations: [],
  }

  // Encrypt initial snapshot
  const encryptedSnapshot = await createEncryptedSnapshot(cryptoKey, emptySnapshot, 1, vaultId)

  // Store metadata
  const meta: VaultMeta = {
    id: vaultId,
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    schemaVersion: 1,
    kdfParams: {
      algorithm: 'argon2id',
      iterations: ARGON2ID_PARAMS.iterations,
      memory: ARGON2ID_PARAMS.memory,
      parallelism: ARGON2ID_PARAMS.parallelism,
      salt,
    },
    currentGenerationIv: iv,
    currentGeneration: 1,
  }

  await createVaultMeta(meta)
  await putSnapshot(encryptedSnapshot)

  // Initialize worker with this vault
  await sendToWorker({ type: 'init', payload: { vaultId, passphrase, kdfSalt: salt } })

  return vaultId
}

/** Open an existing vault with passphrase. */
export async function openVault(vaultId: VaultId, passphrase: string): Promise<VaultHandle> {
  const meta = await getVaultMeta(vaultId)
  if (!meta) throw new Error('Vault not found')

  const cryptoKey = sessionKeys.get(vaultId) ?? (await deriveKey(passphrase, meta.kdfParams.salt)).cryptoKey
  sessionKeys.set(vaultId, cryptoKey)

  // Get latest snapshot
  const encryptedSnapshot = await getLatestSnapshot(vaultId)
  if (!encryptedSnapshot) throw new Error('No snapshot found for vault')

  // Decrypt and verify snapshot
  const snapshot = await decryptSnapshot(cryptoKey, encryptedSnapshot) as Snapshot

  // Load into worker
  await sendToWorker({ type: 'open', payload: { vaultId, passphrase } })
  await sendToWorker({ type: 'setSnapshot', payload: { vaultId, snapshot } })

  // Acquire writer lock without blocking openVault until lock release
  await new Promise<void>((resolve) => {
    let settled = false
    const unsub = onLockChange((status) => {
      if (!settled && (status === 'writer' || status === 'reader')) {
        settled = true
        unsub()
        resolve()
      }
    })
    void requestWriterLock(vaultId).catch(() => {
      if (!settled) {
        settled = true
        unsub()
        resolve()
      }
    })
    setTimeout(() => {
      if (!settled) {
        settled = true
        unsub()
        resolve()
      }
    }, 150)
  })

  return {
    vaultId,
    name: meta.name,
    db: {
      exec: (sql: string) => sendToWorker({ type: 'exec', payload: { vaultId, sql } }),
      prepare: (_sql: string) => ({
        bind: (_params: readonly (string | number | null | Uint8Array)[]) => {
          // This is a simplified interface; real implementation would use worker
          return {} as any
        },
        step: () => false,
        get: () => [],
        getAsObject: () => ({}),
        reset: () => {},
        free: () => {},
      }),
      close: () => sendToWorker({ type: 'close', payload: { vaultId } }),
    },
    close: async () => {
      await releaseLock()
      await sendToWorker({ type: 'close', payload: { vaultId } })
    },
  }
}

/** Close a vault and release locks. */
export async function closeVault(vaultId: VaultId): Promise<void> {
  sessionKeys.delete(vaultId)
  await releaseLock()
  await sendToWorker({ type: 'close', payload: { vaultId } })
}

/** Save current vault state as a new encrypted snapshot generation. */
export async function saveSnapshot(vaultId: VaultId, passphrase: string): Promise<number> {
  const meta = await getVaultMeta(vaultId)
  if (!meta) throw new Error('Vault not found')

  // Get snapshot from worker
  const response = await sendToWorker<{ type: 'snapshot'; payload: Snapshot }>({ type: 'snapshot', payload: { vaultId } })
  const snapshot = response.payload

  // Derive key and encrypt
  const { cryptoKey } = await deriveKey(passphrase, meta.kdfParams.salt)
  const nextGeneration = meta.currentGeneration + 1
  const encryptedSnapshot = await createEncryptedSnapshot(cryptoKey, snapshot, nextGeneration, vaultId)

  // Store snapshot
  await putSnapshot(encryptedSnapshot)

  // Update metadata
  const newIv = randomBytes(12)
  meta.currentGeneration = nextGeneration
  meta.currentGenerationIv = newIv
  meta.updatedAt = Date.now()
  await updateVaultMeta(meta)

  // Cleanup old snapshots (keep last 10)
  await deleteOldSnapshots(vaultId, 10)

  return nextGeneration
}

/** Get a recommendation for a purchase. Runs recommender on main thread with fresh snapshot. */
export async function getRecommendationForVault(
  vaultId: VaultId,
  amountMinor: number,
  category: string,
  options: Partial<RecommendationOptions> = {}
): Promise<{ ranked: Array<{ cardId: string; nickname: string; netValueMinor: number; rewardValueMinor: number; cashbackMinor: number; unitsScaled: number; feesMinor: number; floatDays: number; payBy: string; utilizationBeforeBps: number; utilizationAfterBps: number; capsAfter: Array<{ group: string; period: string; limit: number; used: number; remaining: number; unit: 'points' | 'spend' }>; warnings: string[]; confidence: 'high' | 'medium' | 'low'; trace: unknown[] }>; split?: { parts: Array<{ cardId: string; amountMinor: number }>; totalValueMinor: number; gainVersusBestSingleMinor: number }; skipped: Array<{ cardId: string; nickname: string; reason: string }> } | null> {
  // Get snapshot from worker
  const response = await sendToWorker<{ type: 'snapshot'; payload: Snapshot }>({ type: 'snapshot', payload: { vaultId } })
  const snapshot = response.payload

  const today = new Date().toISOString().slice(0, 10)
  const query: Query = {
    amountMinor,
    currency: 'INR',
    category,
    channel: 'pos',
    region: 'domestic',
  }
  const opts: RecommendationOptions = {
    asOf: today,
    valuationMode: 'typical',
    utilSoftBps: 3000,
    utilHardBps: 8000,
    minSplitGainMinor: 2000,
    payByBufferDays: 2,
    opportunityRateBps: 0,
    utilPenaltyBps: 50,
    capDataAgeDays: 0,
    aggregatorMerchant: false,
    ...options,
  }
  return recommend(snapshot, query, opts)
}

/** Restore vault to a specific generation. */
export async function restoreSnapshot(vaultId: VaultId, generation: number, passphrase: string): Promise<void> {
  const meta = await getVaultMeta(vaultId)
  if (!meta) throw new Error('Vault not found')

  const encryptedSnapshot = await getSnapshot(vaultId, generation)
  if (!encryptedSnapshot) throw new Error(`Snapshot generation ${generation} not found`)

  const { cryptoKey } = await deriveKey(passphrase, meta.kdfParams.salt)
  const snapshot = await decryptSnapshot(cryptoKey, encryptedSnapshot) as Snapshot

  // Load into worker
  await sendToWorker({ type: 'setSnapshot', payload: { vaultId, snapshot } })

  // Update metadata to point to restored generation
  meta.currentGeneration = generation
  meta.currentGenerationIv = encryptedSnapshot.iv
  meta.updatedAt = Date.now()
  await updateVaultMeta(meta)
}

/** Export vault to encrypted portable format. */
export async function exportVault(vaultId: VaultId, _passphrase: string): Promise<string> {
  const meta = await getVaultMeta(vaultId)
  if (!meta) throw new Error('Vault not found')

  const snapshots = await listSnapshots(vaultId)

  const exportData = {
    version: 1,
    vaultId,
    name: meta.name,
    exportedAt: Date.now(),
    schemaVersion: meta.schemaVersion,
    kdfParams: meta.kdfParams,
    currentGeneration: meta.currentGeneration,
    snapshots,
  }

  return JSON.stringify(exportData, (_, value) => {
    if (value instanceof Uint8Array) {
      return btoa(String.fromCharCode(...value))
    }
    return value
  })
}

/** Import vault from encrypted portable format. */
export async function importVault(exportJson: string, passphrase: string): Promise<VaultId> {
  const exportData = JSON.parse(exportJson, (_, value) => {
    if (typeof value === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0) {
      try {
        const bin = atob(value)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        return bytes
      } catch {
        return value
      }
    }
    return value
  }) as { version: number; vaultId: VaultId; name: string; schemaVersion: number; kdfParams: VaultMeta['kdfParams']; currentGeneration: number; snapshots: EncryptedSnapshot[] }

  // Verify version
  if (exportData.version !== 1) {
    throw new Error(`Unsupported export version: ${exportData.version}`)
  }

  // Generate new vault ID to avoid conflicts
  const vaultId = `vault-${randomBytes(8).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '')}` as VaultId

  // Verify we can decrypt with the passphrase
  const { cryptoKey } = await deriveKey(passphrase, exportData.kdfParams.salt)

  // Verify at least one snapshot decrypts
  const firstSnapshot = exportData.snapshots[0]
  if (firstSnapshot) {
    await decryptSnapshot(cryptoKey, firstSnapshot)
  }

  // Store metadata
  const meta: VaultMeta = {
    id: vaultId,
    name: exportData.name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    schemaVersion: exportData.schemaVersion,
    kdfParams: exportData.kdfParams,
    currentGenerationIv: exportData.snapshots[exportData.currentGeneration - 1]?.iv ?? randomBytes(12),
    currentGeneration: exportData.currentGeneration,
  }

  await createVaultMeta(meta)

  // Store all snapshots
  for (const snap of exportData.snapshots) {
    await putSnapshot(snap)
  }

  // Initialize worker
  await sendToWorker({ type: 'init', payload: { vaultId, passphrase, kdfSalt: exportData.kdfParams.salt } })

  return vaultId
}

/** List all available vaults. */
export async function getVaultList(): Promise<VaultMeta[]> {
  return listVaults()
}

/** Delete a vault permanently. */
export async function removeVault(vaultId: VaultId): Promise<void> {
  await releaseLock()
  await sendToWorker({ type: 'close', payload: { vaultId } })
  await deleteVault(vaultId)
}

/** Get current lock status for a vault. */
export { getLockStatus, isWriter, isReader, onLockChange, queryLockState }

/** Guardrail functions for PAN handling. */
export { isValidPan, extractLast4, sanitizePanInput, validateNoFullPan, maskPan, detectCardBrand }

/** Catalog functions. */
export { loadCatalogIndex, loadCatalogPack, loadAllCatalogPacks, catalogCardToDomain, catalogRuleToDomain }

/** Low-level database access (for advanced use). */
export { sendToWorker as workerRequest }

/** Schema and row mappers (for worker/internal use). */
export { SCHEMA_V1, snapshotToSql, snapshotFromRows, rowMappers }

/** Crypto utilities (for testing/advanced use). */
export { randomBytes, deriveKey, encrypt, decrypt, sha256, snapshotToBytes, bytesToSnapshot, createEncryptedSnapshot, decryptSnapshot, ARGON2ID_PARAMS }

/** IndexedDB utilities (for testing/advanced use). */
export { createVaultMeta, getVaultMeta, updateVaultMeta, listVaults, deleteVault, putSnapshot, getSnapshot, getLatestSnapshot, listSnapshots, deleteOldSnapshots }

/** Lock utilities (for testing/advanced use). */
export { requestWriterLock, requestReaderLock, releaseLock }

/** Guardrail utilities (for testing/advanced use). */
export { isValidPan as luhnCheck, extractLast4 as getLast4, sanitizePanInput as sanitizeInput, validateNoFullPan as validateInput, maskPan as maskPanForDisplay, detectCardBrand as getCardBrand }

/** Catalog utilities (for testing/advanced use). */
export { loadCatalogIndex as loadIndex, loadCatalogPack as loadPack, loadAllCatalogPacks as loadAllPacks, catalogCardToDomain as toDomainCard, catalogRuleToDomain as toDomainRule }
