/** UI-specific types for the application screens. */
import type { VaultHandle } from '../storage/types'
export type { VaultHandle }

export type Screen = 'unlock' | 'dashboard' | 'recommend' | 'cards'

export interface VaultState {
  isUnlocked: boolean
  vaultHandle: VaultHandle | null
  vaultName: string | null
}

export interface PurchaseInput {
  amountMinor: number
  category: string
  merchant?: string
}

export interface RecommendationResult {
  cardId: string
  cardName: string
  last4: string
  network: string
  earnRate: string
  earnAmount: number
  reasoning: string
}

export interface DisplayCard {
  id: string
  name: string
  network: string
  last4: string
  earnRules: Array<{
    kind: string
    ratePct: number
    categories: string[]
    cap?: { period: string; maxMinor: number } | null
  }>
  annualFeeMinor?: number
}