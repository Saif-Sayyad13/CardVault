// Cryptographic primitives: Argon2id key derivation and AES-256-GCM encryption.
// Uses Web Crypto API for AES-GCM (non-extractable keys) and @noble/hashes for Argon2id.
// Pure TypeScript: no DOM, storage or network imports.
import type { VaultMeta, EncryptedSnapshot } from './types'

// Argon2id parameters (OWASP 2023 recommendations)
export const ARGON2ID_PARAMS = {
  iterations: 3,
  memory: 64 * 1024, // 64 MiB
  parallelism: 4,
  hashLength: 32,
  saltLength: 16,
} as const

/** Generate cryptographically random bytes. */
export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

/** Generate a random salt for Argon2id. */
export function generateSalt(): Uint8Array {
  return randomBytes(ARGON2ID_PARAMS.saltLength)
}

/** Generate a random IV for AES-GCM (12 bytes = 96 bits, recommended for GCM). */
export function generateIv(): Uint8Array {
  return randomBytes(12)
}

/** Convert Uint8Array to base64 string. */
export function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

/** Convert base64 string to Uint8Array. */
export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i)
  }
  return bytes
}

/** Type for Argon2id key derivation function. */
type Argon2idFn = (
  passphrase: Uint8Array,
  salt: Uint8Array,
  opts: { t: number; m: number; p: number; hashLen: number }
) => Promise<Uint8Array>

let argon2idFn: Argon2idFn | null = null

async function loadArgon2id(): Promise<Argon2idFn> {
  if (argon2idFn) return argon2idFn

  try {
    // Use @noble/hashes which provides pure JS Argon2id
    const { argon2id } = await import('@noble/hashes/argon2.js')
    argon2idFn = async (passphrase: Uint8Array, salt: Uint8Array, opts: { t: number; m: number; p: number; hashLen: number }) => {
      return argon2id(passphrase, salt, {
        t: opts.t,
        m: opts.m,
        p: opts.p,
        dkLen: opts.hashLen,
      })
    }
    return argon2idFn
  } catch {
    // Fallback to PBKDF2 if @noble/hashes not available
    console.warn('Argon2id unavailable, falling back to PBKDF2 (less secure)')
    argon2idFn = async (passphrase: Uint8Array, salt: Uint8Array, opts: { t: number; m: number; p: number; hashLen: number }) => {
      const key = await crypto.subtle.importKey(
        'raw',
        passphrase as Uint8Array<ArrayBuffer>,
        { name: 'PBKDF2' },
        false,
        ['deriveBits'],
      )
      const derived = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: salt as Uint8Array<ArrayBuffer>, iterations: opts.t * 10000, hash: 'SHA-256' },
        key,
        opts.hashLen * 8,
      )
      return new Uint8Array(derived)
    }
    return argon2idFn
  }
}

/**
 * Derive a 256-bit data encryption key from passphrase using Argon2id.
 * Returns the key as CryptoKey (non-extractable) and the raw key bytes for hashing.
 */
export async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
): Promise<{ cryptoKey: CryptoKey; rawKey: Uint8Array }> {
  const encoder = new TextEncoder()
  const passphraseBytes = encoder.encode(passphrase)

  const argon2id = await loadArgon2id()
  const rawKey = await argon2id(passphraseBytes, salt, {
    t: ARGON2ID_PARAMS.iterations,
    m: ARGON2ID_PARAMS.memory,
    p: ARGON2ID_PARAMS.parallelism,
    hashLen: ARGON2ID_PARAMS.hashLength,
  })

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKey as Uint8Array<ArrayBuffer>,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt'],
  )

  return { cryptoKey, rawKey }
}

/**
 * Encrypt data with AES-256-GCM using a non-extractable key.
 * Returns ciphertext with auth tag appended (Web Crypto API format).
 */
export async function encrypt(key: CryptoKey, plaintext: Uint8Array, iv: Uint8Array): Promise<Uint8Array> {
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer> },
    key,
    plaintext as Uint8Array<ArrayBuffer>,
  )
  return new Uint8Array(ciphertext)
}

/**
 * Decrypt data with AES-256-GCM.
 */
export async function decrypt(key: CryptoKey, ciphertext: Uint8Array, iv: Uint8Array): Promise<Uint8Array> {
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer> },
    key,
    ciphertext as Uint8Array<ArrayBuffer>,
  )
  return new Uint8Array(plaintext)
}

/**
 * Compute SHA-256 hash of data for integrity verification.
 */
export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const hash = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>)
  return new Uint8Array(hash)
}

/**
 * Serialize a Snapshot to JSON bytes.
 */
export function snapshotToBytes(snapshot: unknown): Uint8Array {
  const json = JSON.stringify(snapshot)
  const encoder = new TextEncoder()
  return encoder.encode(json)
}

/**
 * Parse JSON bytes to Snapshot.
 */
export function bytesToSnapshot<T>(bytes: Uint8Array): T {
  const decoder = new TextDecoder()
  const json = decoder.decode(bytes)
  return JSON.parse(json)
}

/**
 * Create an encrypted snapshot from a plaintext snapshot.
 */
export async function createEncryptedSnapshot(
  key: CryptoKey,
  snapshot: unknown,
  generation: number,
  vaultId: import('./types').VaultId,
): Promise<EncryptedSnapshot> {
  const plaintext = snapshotToBytes(snapshot)
  const iv = generateIv()
  const ciphertext = await encrypt(key, plaintext, iv)
  const plaintextHash = await sha256(plaintext)
  return {
    vaultId,
    generation,
    createdAt: Date.now(),
    iv,
    ciphertext,
    plaintextHash,
  }
}

/**
 * Decrypt and verify an encrypted snapshot.
 */
export async function decryptSnapshot(
  key: CryptoKey,
  encrypted: EncryptedSnapshot,
): Promise<unknown> {
  const plaintext = await decrypt(key, encrypted.ciphertext, encrypted.iv)
  const hash = await sha256(plaintext)

  // Verify integrity
  if (hash.length !== encrypted.plaintextHash.length) {
    throw new Error('Snapshot integrity check failed: hash length mismatch')
  }
  for (let i = 0; i < hash.length; i++) {
    if (hash[i] !== encrypted.plaintextHash[i]) {
      throw new Error('Snapshot integrity check failed: hash mismatch')
    }
  }

  return bytesToSnapshot(plaintext)
}

/**
 * Export vault metadata and snapshots to a portable format.
 */
export function serializeVaultMeta(meta: VaultMeta): string {
  return JSON.stringify({
    ...meta,
    kdfParams: {
      ...meta.kdfParams,
      salt: toBase64(meta.kdfParams.salt),
    },
    currentGenerationIv: toBase64(meta.currentGenerationIv),
  })
}

/**
 * Parse vault metadata from portable format.
 */
export function parseVaultMeta(json: string): VaultMeta {
  const obj = JSON.parse(json)
  return {
    ...obj,
    kdfParams: {
      ...obj.kdfParams,
      salt: fromBase64(obj.kdfParams.salt),
    },
    currentGenerationIv: fromBase64(obj.currentGenerationIv),
  }
}

/**
 * Serialize encrypted snapshot to portable format.
 */
export function serializeEncryptedSnapshot(snap: EncryptedSnapshot): string {
  return JSON.stringify({
    ...snap,
    iv: toBase64(snap.iv),
    ciphertext: toBase64(snap.ciphertext),
    plaintextHash: toBase64(snap.plaintextHash),
  })
}

/**
 * Parse encrypted snapshot from portable format.
 */
export function parseEncryptedSnapshot(json: string): EncryptedSnapshot {
  const obj = JSON.parse(json)
  return {
    ...obj,
    iv: fromBase64(obj.iv),
    ciphertext: fromBase64(obj.ciphertext),
    plaintextHash: fromBase64(obj.plaintextHash),
  }
}