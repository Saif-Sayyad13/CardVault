import { createContext, useContext, useCallback, useState, useEffect, type ReactNode } from 'react'
import type { VaultHandle, VaultMeta, VaultId, Snapshot, CardRecord, EarnRule } from '../storage/types'
import type { LoggedTxn } from '../domain/types'
import {
  initStorage,
  openVault,
  closeVault,
  workerRequest,
  createVault,
  exportVault,
  importVault,
  getRecommendationForVault,
  getVaultList,
  persistVaultState,
  rowMappers,
  validateNoFullPan,
} from '../storage/index'

export interface AddCardOptions {
  last4?: string
  creditLimitMinor?: number
  baseBps?: number
  bonusCategory?: string
  bonusBps?: number
}

interface StorageContextValue {
  vaultHandle: VaultHandle | null
  savedVaults: VaultMeta[]
  isLoading: boolean
  error: string | null
  isInitialized: boolean
  refreshVaultList: () => Promise<VaultMeta[]>
  unlockVault: (vaultId: string, passphrase: string) => Promise<VaultHandle | null>
  createNewVault: (name: string, passphrase: string) => Promise<VaultHandle | null>
  lockVault: () => Promise<void>
  getSnapshot: () => Promise<Snapshot | null>
  getCards: () => Promise<CardRecord[]>
  getEarnRules: () => Promise<EarnRule[]>
  addCard: (card: Omit<CardRecord, 'id'>, opts?: AddCardOptions) => Promise<boolean>
  removeCard: (cardId: string) => Promise<boolean>
  logTransaction: (txn: Omit<LoggedTxn, 'id'>) => Promise<boolean>
  getRecommendation: (
    amountMinor: number,
    category: string
  ) => Promise<Awaited<ReturnType<typeof getRecommendationForVault>>>
  exportVaultData: (passphrase: string) => Promise<string | null>
  importVaultData: (data: string, passphrase: string) => Promise<VaultHandle | null>
}

const StorageContext = createContext<StorageContextValue | null>(null)

export function StorageProvider({ children }: { children: ReactNode }) {
  const [vaultHandle, setVaultHandle] = useState<VaultHandle | null>(null)
  const [savedVaults, setSavedVaults] = useState<VaultMeta[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isInitialized, setIsInitialized] = useState(false)

  const refreshVaultList = useCallback(async (): Promise<VaultMeta[]> => {
    try {
      const list = await getVaultList()
      const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt)
      setSavedVaults(sorted)
      return sorted
    } catch {
      setSavedVaults([])
      return []
    }
  }, [])

  useEffect(() => {
    initStorage()
      .then(async () => {
        await refreshVaultList()
        setIsInitialized(true)
      })
      .catch((e) => {
        console.error('Failed to init storage:', e)
        setIsInitialized(true)
      })
  }, [refreshVaultList])

  const unlockVault = useCallback(
    async (vaultId: string, passphrase: string): Promise<VaultHandle | null> => {
      setIsLoading(true)
      setError(null)
      try {
        await initStorage()
        const handle = await openVault(vaultId as VaultId, passphrase)
        setVaultHandle(handle)
        await refreshVaultList()
        return handle
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to unlock vault'
        setError(msg)
        return null
      } finally {
        setIsLoading(false)
      }
    },
    [refreshVaultList]
  )

  const createNewVault = useCallback(
    async (name: string, passphrase: string): Promise<VaultHandle | null> => {
      setIsLoading(true)
      setError(null)
      try {
        await initStorage()
        const vaultId = await createVault(name, passphrase)
        const handle = await openVault(vaultId, passphrase)
        setVaultHandle(handle)
        await refreshVaultList()
        return handle
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to create vault'
        setError(msg)
        return null
      } finally {
        setIsLoading(false)
      }
    },
    [refreshVaultList]
  )

  const lockVault = useCallback(async () => {
    if (vaultHandle) {
      await closeVault(vaultHandle.vaultId)
      setVaultHandle(null)
      await refreshVaultList()
    }
  }, [vaultHandle, refreshVaultList])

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
      const response = await workerRequest<{
        type: 'result'
        payload: { rows: Record<string, unknown>[] }
      }>({
        type: 'query',
        payload: {
          vaultId: vaultHandle.vaultId,
          sql: 'SELECT * FROM cards ORDER BY nickname',
          params: [],
        },
      })
      return response.payload.rows.map((row) => rowMappers.card(row))
    } catch {
      return []
    }
  }, [vaultHandle])

  const getEarnRules = useCallback(async (): Promise<EarnRule[]> => {
    if (!vaultHandle) return []
    try {
      const response = await workerRequest<{
        type: 'result'
        payload: { rows: Record<string, unknown>[] }
      }>({
        type: 'query',
        payload: {
          vaultId: vaultHandle.vaultId,
          sql: 'SELECT * FROM earn_rules ORDER BY priority DESC',
          params: [],
        },
      })
      return response.payload.rows.map((row) => rowMappers.rule(row))
    } catch {
      return []
    }
  }, [vaultHandle])

  const addCard = useCallback(
    async (card: Omit<CardRecord, 'id'>, opts?: AddCardOptions) => {
      if (!vaultHandle) return false
      try {
        const panCheck = validateNoFullPan(card.nickname + ' ' + (opts?.last4 ?? ''))
        if (!panCheck.valid) {
          setError(panCheck.reason ?? 'Full PAN rejected')
          return false
        }

        const now = Date.now()
        const rawUuid = crypto.randomUUID().replace(/-/g, '').slice(0, 10)
        const cleanLast4 =
          opts?.last4 && /^[0-9]{4}$/.test(opts.last4) ? opts.last4 : rawUuid.slice(-4)
        const cardId = 'card-' + rawUuid.slice(0, 6) + '-' + cleanLast4
        const limitMinor = opts?.creditLimitMinor ?? 20000000
        const baseBps = opts?.baseBps ?? 100
        const bonusCategory = opts?.bonusCategory ?? 'groceries'
        const bonusBps = opts?.bonusBps ?? 500

        await workerRequest({
          type: 'exec',
          payload: {
            vaultId: vaultHandle.vaultId,
            sql: 'INSERT OR IGNORE INTO limit_groups (id, issuer, limit_minor, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            params: [card.limitGroupId, card.issuer, limitMinor, card.currency, now, now],
          },
        })

        await workerRequest({
          type: 'exec',
          payload: {
            vaultId: vaultHandle.vaultId,
            sql: 'INSERT INTO cards (id, nickname, issuer, program_id, status, statement_day, due_mode, due_value, annual_fee_minor, limit_group_id, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            params: [
              cardId,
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
              now,
              now,
            ],
          },
        })

        const valuationModes: Array<{
          mode: 'conservative' | 'typical' | 'optimistic'
          val: number
        }> = [
          { mode: 'conservative', val: 80000 },
          { mode: 'typical', val: 100000 },
          { mode: 'optimistic', val: 120000 },
        ]
        for (const vm of valuationModes) {
          await workerRequest({
            type: 'exec',
            payload: {
              vaultId: vaultHandle.vaultId,
              sql: 'INSERT OR IGNORE INTO program_valuations (program_id, mode, milli_minor_per_unit, updated_at) VALUES (?, ?, ?, ?)',
              params: [card.programId, vm.mode, vm.val, now],
            },
          })
        }

        const baseRuleId = 'rule-base-' + cardId
        await workerRequest({
          type: 'exec',
          payload: {
            vaultId: vaultHandle.vaultId,
            sql: 'INSERT INTO earn_rules (id, card_id, priority, valid_from, match_categories, earn_kind, earn_bps, earn_stack, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            params: [
              baseRuleId,
              cardId,
              10,
              '2020-01-01',
              JSON.stringify(['any']),
              'pct_bps',
              baseBps,
              'replace_base',
              now,
              now,
            ],
          },
        })

        if (bonusCategory && bonusBps > baseBps) {
          const bonusRuleId = 'rule-bonus-' + cardId
          await workerRequest({
            type: 'exec',
            payload: {
              vaultId: vaultHandle.vaultId,
              sql: 'INSERT INTO earn_rules (id, card_id, priority, valid_from, match_categories, earn_kind, earn_bps, earn_stack, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              params: [
                bonusRuleId,
                cardId,
                100,
                '2020-01-01',
                JSON.stringify([bonusCategory, 'dining', 'online_shopping']),
                'pct_bps',
                bonusBps,
                'replace_base',
                now,
                now,
              ],
            },
          })
        }

        await persistVaultState(vaultHandle.vaultId)
        return true
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to add card'
        setError(msg)
        return false
      }
    },
    [vaultHandle]
  )

  const removeCard = useCallback(
    async (cardId: string) => {
      if (!vaultHandle) return false
      try {
        await workerRequest({
          type: 'exec',
          payload: {
            vaultId: vaultHandle.vaultId,
            sql: 'DELETE FROM earn_rules WHERE card_id = ?',
            params: [cardId],
          },
        })
        await workerRequest({
          type: 'exec',
          payload: {
            vaultId: vaultHandle.vaultId,
            sql: 'DELETE FROM cards WHERE id = ?',
            params: [cardId],
          },
        })
        await persistVaultState(vaultHandle.vaultId)
        return true
      } catch {
        return false
      }
    },
    [vaultHandle]
  )

  const logTransaction = useCallback(
    async (txn: Omit<LoggedTxn, 'id'>) => {
      if (!vaultHandle) return false
      try {
        if (txn.merchantKey) {
          const check = validateNoFullPan(txn.merchantKey)
          if (!check.valid) return false
        }
        const txnId = 'txn-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12)
        await workerRequest({
          type: 'exec',
          payload: {
            vaultId: vaultHandle.vaultId,
            sql: 'INSERT INTO transactions (id, card_id, date, posted_date, amount_minor, category, mcc, merchant_key, channel, region, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            params: [
              txnId,
              txn.cardId,
              txn.date,
              txn.postedDate ?? null,
              txn.amountMinor,
              txn.category,
              txn.mcc ?? null,
              txn.merchantKey ?? null,
              txn.channel,
              txn.region,
              Date.now(),
            ],
          },
        })
        await persistVaultState(vaultHandle.vaultId)
        return true
      } catch {
        return false
      }
    },
    [vaultHandle]
  )

  const getRecommendation = useCallback(
    async (amountMinor: number, category: string) => {
      if (!vaultHandle) return null
      try {
        return await getRecommendationForVault(vaultHandle.vaultId, amountMinor, category)
      } catch {
        return null
      }
    },
    [vaultHandle]
  )

  const exportVaultData = useCallback(
    async (passphrase: string): Promise<string | null> => {
      if (!vaultHandle) return null
      try {
        return await exportVault(vaultHandle.vaultId, passphrase)
      } catch {
        return null
      }
    },
    [vaultHandle]
  )

  const importVaultData = useCallback(
    async (data: string, passphrase: string): Promise<VaultHandle | null> => {
      setIsLoading(true)
      setError(null)
      try {
        await initStorage()
        const vaultId = await importVault(data, passphrase)
        const handle = await openVault(vaultId, passphrase)
        setVaultHandle(handle)
        await refreshVaultList()
        return handle
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to import vault'
        setError(msg)
        return null
      } finally {
        setIsLoading(false)
      }
    },
    [refreshVaultList]
  )

  return (
    <StorageContext.Provider
      value={{
        vaultHandle,
        savedVaults,
        isLoading,
        error,
        isInitialized,
        refreshVaultList,
        unlockVault,
        createNewVault,
        lockVault,
        getSnapshot,
        getCards,
        getEarnRules,
        addCard,
        removeCard,
        logTransaction,
        getRecommendation,
        exportVaultData,
        importVaultData,
      }}
    >
      {children}
    </StorageContext.Provider>
  )
}

export function useStorage(): StorageContextValue {
  const ctx = useContext(StorageContext)
  if (!ctx) {
    throw new Error('useStorage must be used inside a StorageProvider')
  }
  return ctx
}
