// IndexedDB wrapper for encrypted snapshot storage with numbered generations and rollback.
// Pure TypeScript: no DOM, storage or network imports (except indexedDB global in browser).
import type { VaultMeta, EncryptedSnapshot, VaultId } from './types'

const DB_NAME = 'CardVault'
const DB_VERSION = 1
const META_STORE = 'vaults'
const SNAPSHOT_STORE = 'snapshots'

let dbPromise: Promise<IDBDatabase> | null = null

function getDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result

      if (!db.objectStoreNames.contains(META_STORE)) {
        const metaStore = db.createObjectStore(META_STORE, { keyPath: 'id' })
        metaStore.createIndex('name', 'name', { unique: false })
      }

      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        const snapStore = db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'key' })
        snapStore.createIndex('vaultId', 'vaultId', { unique: false })
        snapStore.createIndex('generation', 'generation', { unique: false })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

  return dbPromise
}

/** Serialize Uint8Array for IndexedDB storage. */
function serializeBytes(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

/** Deserialize bytes from IndexedDB. */
function deserializeBytes(str: string): Uint8Array {
  const bin = atob(str)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i)
  }
  return bytes
}

/** Transform VaultMeta for storage (Uint8Array -> base64). */
function metaToStorable(meta: VaultMeta): Record<string, unknown> {
  return {
    ...meta,
    kdfParams: {
      ...meta.kdfParams,
      salt: serializeBytes(meta.kdfParams.salt),
    },
    currentGenerationIv: serializeBytes(meta.currentGenerationIv),
  }
}

/** Transform stored meta back to VaultMeta. */
function metaFromStorable(obj: Record<string, unknown>): VaultMeta {
  const kdfParams = obj.kdfParams as Record<string, unknown>
  return {
    ...obj,
    kdfParams: {
      ...kdfParams,
      salt: deserializeBytes(kdfParams.salt as string),
    },
    currentGenerationIv: deserializeBytes(obj.currentGenerationIv as string),
  } as VaultMeta
}

/** Generate storage key for snapshot. */
function snapshotKey(vaultId: VaultId, generation: number): string {
  return `${vaultId}_${generation}`
}

/** Transform EncryptedSnapshot for storage. */
function snapshotToStorable(snap: EncryptedSnapshot): Record<string, unknown> {
  return {
    ...snap,
    key: snapshotKey(snap.vaultId, snap.generation),
    iv: serializeBytes(snap.iv),
    ciphertext: serializeBytes(snap.ciphertext),
    plaintextHash: serializeBytes(snap.plaintextHash),
  }
}

/** Transform stored snapshot back to EncryptedSnapshot. */
function snapshotFromStorable(obj: Record<string, unknown>): EncryptedSnapshot {
  return {
    ...obj,
    iv: deserializeBytes(obj.iv as string),
    ciphertext: deserializeBytes(obj.ciphertext as string),
    plaintextHash: deserializeBytes(obj.plaintextHash as string),
  } as EncryptedSnapshot
}

/** Create a new vault metadata entry. */
export async function createVaultMeta(meta: VaultMeta): Promise<void> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite')
    tx.objectStore(META_STORE).add(metaToStorable(meta))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Get vault metadata by ID. */
export async function getVaultMeta(vaultId: VaultId): Promise<VaultMeta | null> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly')
    const request = tx.objectStore(META_STORE).get(vaultId)
    request.onsuccess = () => resolve(request.result ? metaFromStorable(request.result) : null)
    request.onerror = () => reject(request.error)
  })
}

/** Update vault metadata. */
export async function updateVaultMeta(meta: VaultMeta): Promise<void> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite')
    tx.objectStore(META_STORE).put(metaToStorable(meta))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** List all vaults. */
export async function listVaults(): Promise<VaultMeta[]> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly')
    const request = tx.objectStore(META_STORE).getAll()
    request.onsuccess = () => resolve(request.result.map(metaFromStorable))
    request.onerror = () => reject(request.error)
  })
}

/** Delete a vault and all its snapshots. */
export async function deleteVault(vaultId: VaultId): Promise<void> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction([META_STORE, SNAPSHOT_STORE], 'readwrite')
    tx.objectStore(META_STORE).delete(vaultId)
    // Delete all snapshots for this vault
    const snapIndex = tx.objectStore(SNAPSHOT_STORE).index('vaultId')
    const snapRequest = snapIndex.getAllKeys(vaultId)
    snapRequest.onsuccess = () => {
      for (const key of snapRequest.result) {
        tx.objectStore(SNAPSHOT_STORE).delete(key)
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Store an encrypted snapshot (new generation). */
export async function putSnapshot(snapshot: EncryptedSnapshot): Promise<void> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readwrite')
    tx.objectStore(SNAPSHOT_STORE).put(snapshotToStorable(snapshot))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Get a specific generation snapshot. */
export async function getSnapshot(vaultId: VaultId, generation: number): Promise<EncryptedSnapshot | null> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly')
    const request = tx.objectStore(SNAPSHOT_STORE).get(snapshotKey(vaultId, generation))
    request.onsuccess = () => resolve(request.result ? snapshotFromStorable(request.result) : null)
    request.onerror = () => reject(request.error)
  })
}

/** Get the latest snapshot for a vault. */
export async function getLatestSnapshot(vaultId: VaultId): Promise<EncryptedSnapshot | null> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly')
    const index = tx.objectStore(SNAPSHOT_STORE).index('vaultId')
    const request = index.getAll(vaultId)
    request.onsuccess = () => {
      const result = request.result ?? []
      const snaps = result.map(snapshotFromStorable)
      if (snaps.length === 0) {
        resolve(null)
        return
      }
      snaps.sort((a, b) => b.generation - a.generation)
      const latest = snaps[0]
      if (latest) resolve(latest)
      else resolve(null)
    }
    request.onerror = () => reject(request.error)
  })
}

/** List all snapshots for a vault (for rollback UI). */
export async function listSnapshots(vaultId: VaultId): Promise<EncryptedSnapshot[]> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly')
    const index = tx.objectStore(SNAPSHOT_STORE).index('vaultId')
    const request = index.getAll(vaultId)
    request.onsuccess = () => resolve(request.result.map(snapshotFromStorable).sort((a, b) => b.generation - a.generation))
    request.onerror = () => reject(request.error)
  })
}

/** Delete snapshots older than a given generation (cleanup). */
export async function deleteOldSnapshots(vaultId: VaultId, keepGenerations: number): Promise<void> {
  const db = await getDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readwrite')
    const index = tx.objectStore(SNAPSHOT_STORE).index('vaultId')
    const request = index.getAllKeys(vaultId)
    request.onsuccess = () => {
      const keys = (request.result ?? []) as string[]
      // Keys are now in format "vaultId_generation"
      keys.sort((a, b) => {
        const genA = parseInt(a.split('_')[1]!, 10)
        const genB = parseInt(b.split('_')[1]!, 10)
        return genB - genA // newest first
      })
      for (let i = keepGenerations; i < keys.length; i++) {
        const key = keys[i]!
        tx.objectStore(SNAPSHOT_STORE).delete(key)
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Reset the database connection for testing. */
export function resetDbForTesting(): void {
  dbPromise = null
}
