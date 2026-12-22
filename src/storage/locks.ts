// Web Locks API wrapper for single-writer tab concurrency.
// Second tab opens read-only. Pure TypeScript.
import type { VaultId } from './types'

const LOCK_PREFIX = 'cardvault-vault-'

/** Lock state for the current tab. */
export type LockStatus = 'writer' | 'reader' | 'unlocked'

/** Callback when lock state changes. */
export type LockChangeCallback = (status: LockStatus) => void

let currentLock: Lock | null = null
let currentVaultId: VaultId | null = null
let statusCallbacks = new Set<LockChangeCallback>()
let currentStatus: LockStatus = 'unlocked'

/** Request the writer lock for a vault. Returns true if this tab becomes the writer. */
export async function requestWriterLock(vaultId: VaultId): Promise<boolean> {
  if (currentLock) {
    // Already have a lock for this vault
    if (currentVaultId === vaultId) {
      return currentStatus === 'writer'
    }
    // Different vault - release current and request new
    await releaseLock()
  }

  currentVaultId = vaultId

  try {
    // Try to acquire exclusive writer lock
    let lockAcquired = false
    await navigator.locks.request(LOCK_PREFIX + vaultId, { mode: 'exclusive' }, async (lock) => {
      currentLock = lock
      currentStatus = 'writer'
      lockAcquired = true
      notifyCallbacks()

      // Keep the lock held until explicitly released
      await new Promise<void>((resolve) => {
        const checkRelease = () => {
          if (!currentLock || currentLock !== lock) {
            resolve()
          } else {
            setTimeout(checkRelease, 100)
          }
        }
        checkRelease()
      })
    })

    // Lock was released
    currentStatus = 'unlocked'
    currentLock = null
    currentVaultId = null
    notifyCallbacks()
    return lockAcquired
  } catch {
    // Failed to get exclusive lock, try shared (reader) lock
    return await requestReaderLock(vaultId)
  }
}

/** Request a reader lock (shared mode). Returns true if this tab is a reader. */
export async function requestReaderLock(vaultId: VaultId): Promise<boolean> {
  if (currentLock && currentVaultId === vaultId) {
    return currentStatus === 'reader'
  }

  if (currentLock) {
    await releaseLock()
  }

  currentVaultId = vaultId

  try {
    await navigator.locks.request(LOCK_PREFIX + vaultId, { mode: 'shared' }, async (lock) => {
      currentLock = lock
      currentStatus = 'reader'
      notifyCallbacks()

      await new Promise<void>((resolve) => {
        const checkRelease = () => {
          if (!currentLock || currentLock !== lock) {
            resolve()
          } else {
            setTimeout(checkRelease, 100)
          }
        }
        checkRelease()
      })
    })

    currentStatus = 'unlocked'
    currentLock = null
    currentVaultId = null
    notifyCallbacks()
    return false
  } catch {
    currentStatus = 'unlocked'
    currentLock = null
    currentVaultId = null
    notifyCallbacks()
    return false
  }
}

/** Release the current lock. */
export async function releaseLock(): Promise<void> {
  if (currentLock) {
    // The lock is released by returning from the callback
    // We just clear our references
    currentLock = null
    currentVaultId = null
    currentStatus = 'unlocked'
    notifyCallbacks()
  }
}

/** Get current lock status. */
export function getLockStatus(): LockStatus {
  return currentStatus
}

/** Check if current tab is the writer. */
export function isWriter(): boolean {
  return currentStatus === 'writer'
}

/** Check if current tab is a reader. */
export function isReader(): boolean {
  return currentStatus === 'reader'
}

/** Subscribe to lock status changes. */
export function onLockChange(callback: LockChangeCallback): () => void {
  statusCallbacks.add(callback)
  return () => statusCallbacks.delete(callback)
}

function notifyCallbacks(): void {
  for (const cb of statusCallbacks) {
    try {
      cb(currentStatus)
    } catch {
      // Ignore callback errors
    }
  }
}

/** Query the lock state without acquiring it. */
export async function queryLockState(vaultId: VaultId): Promise<{ mode: 'exclusive' | 'shared' | 'none'; holder: 'self' | 'other' | 'none' }> {
  // Web Locks API doesn't have a direct query method
  // We attempt a non-blocking request to test
  return new Promise((resolve) => {
    navigator.locks.request(LOCK_PREFIX + vaultId, { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (lock) {
        resolve({ mode: 'exclusive', holder: 'self' })
      } else {
        navigator.locks.request(LOCK_PREFIX + vaultId, { mode: 'shared', ifAvailable: true }, (sharedLock) => {
          if (sharedLock) {
            resolve({ mode: 'shared', holder: 'self' })
          } else {
            resolve({ mode: 'none', holder: 'other' })
          }
        })
      }
    })
  })
}
