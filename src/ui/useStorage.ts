import { useCallback, useState, useEffect } from 'react'
import type { VaultHandle, Snapshot, CardRecord, EarnRule } from '../storage/types'
import { initStorage, openVault, closeVault, workerRequest, createVault, exportVault, importVault, getRecommendationForVault } from '../storage/index'

/** Hook for interacting with the storage worker. */
export function useStorage() {
  const [vaultHandle, setVaultHandle] = useState<VaultHandle | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isInitialized, setIsInitialized] = useState(false)

  // Initialize storage on mount
  useEffect(() => {
    initStorage().then(() => setIsInitialized(true)).catch((e) => {
      console.error('Failed to init storage:', e)
      setIsInitialized(true)
    })
  }, [])

  const unlockVault = useCallback(async (vaultId: string, passphrase: string): Promise<VaultHandle | null> => {
    setIsLoading(true)
    setError(null)
    try {
      const handle = await openVault(vaultId as import('../storage/types').VaultId, passphrase)
      setVaultHandle(handle)
      return handle
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to unlock vault'
      setError(msg)
      return null
    } finally {
      setIsLoading(false)
    }
  }, [])

  const createNewVault = useCallback(async (name: string, passphrase: string): Promise<VaultHandle | null> => {
    setIsLoading(true)
    setError(null)
    try {
      const vaultId = await createVault(name, passphrase)
      const handle = await openVault(vaultId, passphrase)
      setVaultHandle(handle)
      return handle
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to create vault'
      setError(msg)
      return null
    } finally {
      setIsLoading(false)
    }
  }, [])

  const lockVault = useCallback(async () => {
    if (vaultHandle) {
      await closeVault(vaultHandle.vaultId)
      setVaultHandle(null)
    }
  }, [vaultHandle])

  const getSnapshot = useCallback(async (): Promise<Snapshot | null> => {
    if (!vaultHandle) return null
    try {
      const response = await workerRequest<{ type: 'snapshot'; payload: Snapshot }>({
        type: 'snapshot',
        payload: { vaultId: vaultHandle.vaultId },
      })
      return response.payload
    } catch {
      return null
    }
  }, [vaultHandle])

  const getCards = useCallback(async (): Promise<CardRecord[]> => {
    if (!vaultHandle) return []
    try {
      const response = await workerRequest<{ type: 'result'; payload: { rows: CardRecord[] } }>({
        type: 'query',
        payload: { vaultId: vaultHandle.vaultId, sql: 'SELECT * FROM cards ORDER BY name', params: [] },
      })
      return response.payload.rows
    } catch {
      return []
    }
  }, [vaultHandle])

  const getEarnRules = useCallback(async (): Promise<EarnRule[]> => {
    if (!vaultHandle) return []
    try {
      const response = await workerRequest<{ type: 'result'; payload: { rows: EarnRule[] } }>({
        type: 'query',
        payload: { vaultId: vaultHandle.vaultId, sql: 'SELECT * FROM rules ORDER BY priority', params: [] },
      })
      return response.payload.rows
    } catch {
      return []
    }
  }, [vaultHandle])

  const addCard = useCallback(async (card: Omit<CardRecord, 'id'>) => {
    if (!vaultHandle) return false
    try {
      await workerRequest({ type: 'exec', payload: { vaultId: vaultHandle.vaultId, sql: `
        INSERT INTO cards (id, nickname, issuer, program_id, status, statement_day, due_mode, due_value, annual_fee_minor, limit_group_id, currency)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, params: [
        crypto.randomUUID(),
        card.nickname,
        card.issuer,
        card.programId,
        card.status,
        card.statementDay,
        card.dueMode,
        card.dueValue,
        card.annualFeeMinor,
        card.limitGroupId,
        card.currency,
      ] } })
      return true
    } catch {
      return false
    }
  }, [vaultHandle])

  const removeCard = useCallback(async (cardId: string) => {
    if (!vaultHandle) return false
    try {
      await workerRequest({ type: 'exec', payload: { vaultId: vaultHandle.vaultId, sql: 'DELETE FROM cards WHERE id = ?', params: [cardId] } })
      return true
    } catch {
      return false
    }
  }, [vaultHandle])

  const getRecommendation = useCallback(async (amountMinor: number, category: string): Promise<any> => {
    if (!vaultHandle) return null
    try {
      return await getRecommendationForVault(vaultHandle.vaultId, amountMinor, category)
    } catch {
      return null
    }
  }, [vaultHandle])

  const exportVaultData = useCallback(async (passphrase: string): Promise<string | null> => {
    if (!vaultHandle) return null
    try {
      return await exportVault(vaultHandle.vaultId, passphrase)
    } catch {
      return null
    }
  }, [vaultHandle])

  const importVaultData = useCallback(async (data: string, passphrase: string): Promise<VaultHandle | null> => {
    setIsLoading(true)
    setError(null)
    try {
      const vaultId = await importVault(data, passphrase)
      const handle = await openVault(vaultId, passphrase)
      setVaultHandle(handle)
      return handle
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to import vault'
      setError(msg)
      return null
    } finally {
      setIsLoading(false)
    }
  }, [])

  return {
    vaultHandle,
    isLoading,
    error,
    isInitialized,
    unlockVault,
    createNewVault,
    lockVault,
    getSnapshot,
    getCards,
    getEarnRules,
    addCard,
    removeCard,
    getRecommendation,
    exportVaultData,
    importVaultData,
  }
}