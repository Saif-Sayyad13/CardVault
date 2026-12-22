// Storage layer types. Pure TypeScript: no DOM, storage or network imports.
// Imports domain types which are pure (enforced by boundary checker).
import type { Snapshot, CardRecord, EarnRule, LoggedTxn, LimitGroup, CapAdjustment, ProgramValuation, DueMode } from '../domain/types'
import type { EarnRule as SchemaEarnRule } from '../domain/schema'

/** Database schema version for migrations. */
export const SCHEMA_VERSION = 1

/** Opaque identifier for a vault. */
export type VaultId = string & { readonly __brand: unique symbol }

/** A vault's metadata stored in IndexedDB. */
export type VaultMeta = {
  id: VaultId
  name: string
  createdAt: number
  updatedAt: number
  schemaVersion: number
  /** Argon2id parameters used for key derivation. */
  kdfParams: {
    algorithm: 'argon2id'
    iterations: number
    memory: number
    parallelism: number
    salt: Uint8Array
  }
  /** AES-GCM IV for the current generation snapshot. */
  currentGenerationIv: Uint8Array
  /** Generation number of the active snapshot. */
  currentGeneration: number
}

/** An encrypted snapshot stored in IndexedDB. */
export type EncryptedSnapshot = {
  vaultId: VaultId
  generation: number
  createdAt: number
  iv: Uint8Array
  ciphertext: Uint8Array
  /** SHA-256 hash of plaintext for integrity verification. */
  plaintextHash: Uint8Array
}

/** Result of opening a vault. */
export type VaultHandle = {
  vaultId: VaultId
  name: string
  db: SqliteDatabase
  close: () => Promise<void>
}

/** Minimal interface for the SQLite database in the worker. */
export type SqliteDatabase = {
  exec: (sql: string) => void
  prepare: (sql: string) => SqliteStatement
  close: () => void
}

/** Minimal interface for a prepared statement. */
export type SqliteStatement = {
  bind: (params: readonly (string | number | null | Uint8Array)[]) => SqliteStatement
  step: () => boolean
  get: () => readonly (string | number | null)[]
  getAsObject: () => Record<string, string | number | null>
  reset: () => void
  free: () => void
}

/** Message types for worker communication. */
export type WorkerRequest =
  | { type: 'init'; payload: { vaultId: VaultId; passphrase: string; kdfSalt: Uint8Array } }
  | { type: 'open'; payload: { vaultId: VaultId; passphrase: string } }
  | { type: 'close'; payload: { vaultId: VaultId } }
  | { type: 'snapshot'; payload: { vaultId: VaultId } }
  | { type: 'restore'; payload: { vaultId: VaultId; generation: number } }
  | { type: 'exec'; payload: { vaultId: VaultId; sql: string; params?: readonly (string | number | null)[] } }
  | { type: 'query'; payload: { vaultId: VaultId; sql: string; params?: readonly (string | number | null)[] } }
  | { type: 'getSnapshot'; payload: { vaultId: VaultId } }
  | { type: 'setSnapshot'; payload: { vaultId: VaultId; snapshot: Snapshot } }

export type WorkerResponse =
  | { type: 'ok'; payload?: unknown }
  | { type: 'error'; payload: { message: string } }
  | { type: 'result'; payload: { rows: Record<string, unknown>[] } }
  | { type: 'snapshot'; payload: Snapshot }

/** Vault lock state for Web Locks API. */
export type LockState = 'held' | 'waiting' | 'released'

/** Catalog card definition for the catalog loader. */
export type CatalogCard = {
  id: string
  name: string
  issuer: string
  programId: string
  annualFeeMinor: number
  defaultStatementDay: number
  defaultDueMode: DueMode
  defaultDueValue: number
  defaultLimitGroupId: string
  currency: string
  rules: Omit<SchemaEarnRule, 'card_id' | 'id' | 'origin' | 'engine_min' | 'last_verified'>[]
}

/** Catalog pack for import/export. */
export type CatalogPack = {
  version: 1
  cards: CatalogCard[]
  limitGroups: Omit<LimitGroup, 'id'>[]
  programs: { id: string; name: string }[]
}

/** Full vault export (encrypted). */
export type VaultExport = {
  version: 1
  vaultId: VaultId
  name: string
  exportedAt: number
  schemaVersion: number
  kdfParams: VaultMeta['kdfParams']
  currentGeneration: number
  snapshots: EncryptedSnapshot[]
}

// Re-export domain types for convenience
export type { Snapshot, CardRecord, EarnRule, LoggedTxn, LimitGroup, CapAdjustment, ProgramValuation, DueMode }
export type { SchemaEarnRule as DomainEarnRule }
