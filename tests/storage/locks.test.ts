// Tests for locks.ts (Web Locks API)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock navigator.locks
const mockLock = {
  name: 'test-lock',
  mode: 'exclusive' as const,
}

let mockCallback: ((lock: typeof mockLock) => Promise<void>) | null = null
let mockResolveCallback: (() => void) | null = null
let mockRejectCallback: ((err: Error) => void) | null = null
let mockRequestLock: ReturnType<typeof vi.fn>

function setupMocks() {
  mockCallback = null
  mockResolveCallback = null
  mockRejectCallback = null
  mockRequestLock = vi.fn()
  mockRequestLock.mockImplementation(async (name: string, options: any, callback: any) => {
    mockCallback = callback
    return new Promise<void>((resolve, reject) => {
      mockResolveCallback = resolve
      mockRejectCallback = reject
      callback(mockLock)
    })
  })
  vi.stubGlobal('navigator', {
    locks: {
      request: mockRequestLock,
    },
  })
}

// Helper to simulate lock release
async function releaseMockLock() {
  if (mockResolveCallback) {
    mockResolveCallback()
    mockResolveCallback = null
    mockRejectCallback = null
  }
}

// Helper to simulate lock rejection
async function rejectMockLock(err: Error) {
  if (mockRejectCallback) {
    mockRejectCallback(err)
    mockResolveCallback = null
    mockRejectCallback = null
  }
}

// Import the module functions after setting up mocks
async function importLocks() {
  const mod = await import('../../src/storage/locks')
  return {
    requestWriterLock: mod.requestWriterLock,
    requestReaderLock: mod.requestReaderLock,
    releaseLock: mod.releaseLock,
    getLockStatus: mod.getLockStatus,
    isWriter: mod.isWriter,
    isReader: mod.isReader,
    onLockChange: mod.onLockChange,
    queryLockState: mod.queryLockState,
  }
}

describe('locks (Web Locks API)', () => {
  let locks: Awaited<ReturnType<typeof importLocks>>

  beforeEach(async () => {
    vi.clearAllMocks()
    setupMocks()
    vi.resetModules()
    locks = await importLocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('requestWriterLock', () => {
    it('acquires exclusive lock and returns true when released', async () => {
      const lockPromise = locks.requestWriterLock('vault-1' as any)

      // Wait for lock to be acquired
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.getLockStatus()).toBe('writer')
      expect(locks.isWriter()).toBe(true)

      // Release the lock
      await locks.releaseLock()
      await releaseMockLock()

      const result = await lockPromise
      expect(result).toBe(true)
      expect(locks.getLockStatus()).toBe('unlocked')
      expect(mockRequestLock).toHaveBeenCalledWith('cardvault-vault-vault-1', { mode: 'exclusive' }, expect.any(Function))
    })

    it('falls back to reader lock if exclusive fails', async () => {
      mockRequestLock
        .mockRejectedValueOnce(new Error('Lock not available'))
        .mockImplementationOnce(async (name: string, options: any, callback: any) => {
          await callback({ ...mockLock, mode: 'shared' })
        })

      const lockPromise = locks.requestWriterLock('vault-1' as any)

      // Wait for reader lock to be acquired
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.getLockStatus()).toBe('reader')
      expect(locks.isReader()).toBe(true)

      // Release the lock
      await locks.releaseLock()
      await releaseMockLock()

      const result = await lockPromise
      expect(result).toBe(false) // Reader lock returns false
      expect(mockRequestLock).toHaveBeenCalledTimes(2)
    })
  })

  describe('requestReaderLock', () => {
    it('acquires shared lock and returns false when released', async () => {
      const lockPromise = locks.requestReaderLock('vault-1' as any)

      // Wait for lock to be acquired
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.getLockStatus()).toBe('reader')
      expect(locks.isReader()).toBe(true)

      // Release the lock
      await locks.releaseLock()
      await releaseMockLock()

      const result = await lockPromise
      expect(result).toBe(false)
      expect(locks.getLockStatus()).toBe('unlocked')
      expect(mockRequestLock).toHaveBeenCalledWith('cardvault-vault-vault-1', { mode: 'shared' }, expect.any(Function))
    })
  })

  describe('releaseLock', () => {
    it('clears current lock state', async () => {
      const lockPromise = locks.requestWriterLock('vault-1' as any)

      // Wait for lock to be acquired
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.getLockStatus()).toBe('writer')

      await locks.releaseLock()
      await releaseMockLock()
      await lockPromise
      expect(locks.getLockStatus()).toBe('unlocked')
    })
  })

  describe('getLockStatus', () => {
    it('returns unlocked initially', () => {
      expect(locks.getLockStatus()).toBe('unlocked')
    })

    it('returns writer when writer lock held', async () => {
      const lockPromise = locks.requestWriterLock('vault-1' as any)
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.getLockStatus()).toBe('writer')

      await locks.releaseLock()
      await releaseMockLock()
      await lockPromise
    })
  })

  describe('isWriter/isReader', () => {
    it('returns false initially', () => {
      expect(locks.isWriter()).toBe(false)
      expect(locks.isReader()).toBe(false)
    })

    it('returns true when writer lock held', async () => {
      const lockPromise = locks.requestWriterLock('vault-1' as any)
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.isWriter()).toBe(true)
      expect(locks.isReader()).toBe(false)

      await locks.releaseLock()
      await releaseMockLock()
      await lockPromise
    })

    it('returns true when reader lock held', async () => {
      const lockPromise = locks.requestReaderLock('vault-1' as any)
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(locks.isWriter()).toBe(false)
      expect(locks.isReader()).toBe(true)

      await locks.releaseLock()
      await releaseMockLock()
      await lockPromise
    })
  })

  describe('onLockChange', () => {
    it('calls callback on status change', async () => {
      const callback = vi.fn()
      const unsubscribe = locks.onLockChange(callback)

      const lockPromise = locks.requestWriterLock('vault-1' as any)
      await new Promise(resolve => setTimeout(resolve, 50))

      expect(callback).toHaveBeenCalledWith('writer')

      // Release first lock before acquiring second
      await locks.releaseLock()
      await releaseMockLock()
      await lockPromise

      unsubscribe()
      callback.mockClear()

      const lockPromise2 = locks.requestWriterLock('vault-2' as any)
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(callback).not.toHaveBeenCalled()

      await locks.releaseLock()
      await releaseMockLock()
      await lockPromise2
    })
  })

  describe('queryLockState', () => {
    it('queries lock state without blocking', async () => {
      mockRequestLock
        .mockImplementationOnce(async (name: string, options: any, callback: any) => {
          if (options.ifAvailable) {
            await callback(null)
          }
        })
        .mockImplementationOnce(async (name: string, options: any, callback: any) => {
          if (options.ifAvailable) {
            await callback(null)
          }
        })

      const result = await locks.queryLockState('vault-1' as any)
      expect(result).toEqual({ mode: 'none', holder: 'other' })
    })

    it('detects self-held exclusive lock', async () => {
      mockRequestLock.mockImplementationOnce(async (name: string, options: any, callback: any) => {
        if (options.ifAvailable) {
          await callback(mockLock)
        }
      })

      const result = await locks.queryLockState('vault-1' as any)
      expect(result).toEqual({ mode: 'exclusive', holder: 'self' })
    })

    it('detects self-held shared lock', async () => {
      mockRequestLock
        .mockImplementationOnce(async (name: string, options: any, callback: any) => {
          if (options.ifAvailable) {
            await callback(null)
          }
        })
        .mockImplementationOnce(async (name: string, options: any, callback: any) => {
          if (options.ifAvailable) {
            await callback({ ...mockLock, mode: 'shared' })
          }
        })

      const result = await locks.queryLockState('vault-1' as any)
      expect(result).toEqual({ mode: 'shared', holder: 'self' })
    })
  })
})