/** UI-specific types for the application screens and 5-tab shell. */
import type { VaultHandle } from '../storage/types'
export type { VaultHandle }

export type TabId = 'which-card' | 'dashboard' | 'radar' | 'points' | 'wallet'

export type Screen = 'unlock' | 'dashboard' | 'recommend' | 'cards' | 'radar' | 'points' | 'wallet'

export interface VaultState {
  isUnlocked: boolean
  vaultHandle: VaultHandle | null
  vaultName: string | null
}
