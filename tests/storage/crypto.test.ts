// Tests for crypto.ts
import { describe, it, expect, beforeAll } from 'vitest'
import {
  randomBytes,
  generateSalt,
  generateIv,
  toBase64,
  fromBase64,
  deriveKey,
  encrypt,
  decrypt,
  sha256,
  snapshotToBytes,
  bytesToSnapshot,
  createEncryptedSnapshot,
  decryptSnapshot,
  ARGON2ID_PARAMS,
} from '../../src/storage/crypto'

describe('crypto', () => {
  describe('randomBytes', () => {
    it('generates correct length', () => {
      const bytes = randomBytes(32)
      expect(bytes).toBeInstanceOf(Uint8Array)
      expect(bytes.length).toBe(32)
    })

    it('generates different values each call', () => {
      const a = randomBytes(16)
      const b = randomBytes(16)
      expect(a).not.toEqual(b)
    })
  })

  describe('generateSalt', () => {
    it('generates correct length salt', () => {
      const salt = generateSalt()
      expect(salt.length).toBe(ARGON2ID_PARAMS.saltLength)
    })
  })

  describe('generateIv', () => {
    it('generates 12-byte IV', () => {
      const iv = generateIv()
      expect(iv.length).toBe(12)
    })
  })

  describe('base64 encoding', () => {
    it('round-trips correctly', () => {
      const original = new Uint8Array([0, 1, 2, 3, 255, 254, 253, 252])
      const encoded = toBase64(original)
      const decoded = fromBase64(encoded)
      expect(decoded).toEqual(original)
    })

    it('handles empty array', () => {
      const encoded = toBase64(new Uint8Array(0))
      const decoded = fromBase64(encoded)
      expect(decoded.length).toBe(0)
    })
  })

  describe('deriveKey', () => {
    it('derives key from passphrase and salt', async () => {
      const salt = generateSalt()
      const { cryptoKey, rawKey } = await deriveKey('test-passphrase', salt)

      expect(cryptoKey).toBeInstanceOf(CryptoKey)
      expect(cryptoKey.type).toBe('secret')
      expect(cryptoKey.extractable).toBe(false)
      expect(cryptoKey.usages).toEqual(['encrypt', 'decrypt'])
      expect(rawKey).toBeInstanceOf(Uint8Array)
      expect(rawKey.length).toBe(32)
    })

    it('produces different keys for different passphrases', async () => {
      const salt = generateSalt()
      const { rawKey: key1 } = await deriveKey('passphrase1', salt)
      const { rawKey: key2 } = await deriveKey('passphrase2', salt)
      expect(key1).not.toEqual(key2)
    })

    it('produces different keys for different salts', async () => {
      const salt1 = generateSalt()
      const salt2 = generateSalt()
      const { rawKey: key1 } = await deriveKey('same-passphrase', salt1)
      const { rawKey: key2 } = await deriveKey('same-passphrase', salt2)
      expect(key1).not.toEqual(key2)
    })
  })

  describe('encrypt/decrypt', () => {
    it('encrypts and decrypts correctly', async () => {
      const salt = generateSalt()
      const { cryptoKey } = await deriveKey('test-passphrase', salt)
      const iv = generateIv()
      const plaintext = new TextEncoder().encode('Hello, World!')

      const ciphertext = await encrypt(cryptoKey, plaintext, iv)
      const decrypted = await decrypt(cryptoKey, ciphertext, iv)

      expect(decrypted).toEqual(plaintext)
    })

    it('fails with wrong key', async () => {
      const salt1 = generateSalt()
      const salt2 = generateSalt()
      const { cryptoKey: key1 } = await deriveKey('passphrase', salt1)
      const { cryptoKey: key2 } = await deriveKey('passphrase', salt2)
      const iv = generateIv()
      const plaintext = new TextEncoder().encode('Secret')

      const ciphertext = await encrypt(key1, plaintext, iv)

      await expect(decrypt(key2, ciphertext, iv)).rejects.toThrow()
    })

    it('fails with wrong IV', async () => {
      const salt = generateSalt()
      const { cryptoKey } = await deriveKey('passphrase', salt)
      const iv1 = generateIv()
      const iv2 = generateIv()
      const plaintext = new TextEncoder().encode('Secret')

      const ciphertext = await encrypt(cryptoKey, plaintext, iv1)

      await expect(decrypt(cryptoKey, ciphertext, iv2)).rejects.toThrow()
    })

    it('fails with tampered ciphertext', async () => {
      const salt = generateSalt()
      const { cryptoKey } = await deriveKey('passphrase', salt)
      const iv = generateIv()
      const plaintext = new TextEncoder().encode('Secret')

      const ciphertext = await encrypt(cryptoKey, plaintext, iv)
      ciphertext[0] ^= 0xFF // Tamper

      await expect(decrypt(cryptoKey, ciphertext, iv)).rejects.toThrow()
    })
  })

  describe('sha256', () => {
    it('produces consistent hash', async () => {
      const data = new TextEncoder().encode('test data')
      const hash1 = await sha256(data)
      const hash2 = await sha256(data)
      expect(hash1).toEqual(hash2)
      expect(hash1.length).toBe(32)
    })

    it('produces different hashes for different data', async () => {
      const hash1 = await sha256(new TextEncoder().encode('data1'))
      const hash2 = await sha256(new TextEncoder().encode('data2'))
      expect(hash1).not.toEqual(hash2)
    })
  })

  describe('snapshot serialization', () => {
    it('round-trips snapshot correctly', () => {
      const snapshot = {
        cards: [{ id: '1', name: 'Test' }],
        numbers: [1, 2, 3],
        nested: { key: 'value' },
      }

      const bytes = snapshotToBytes(snapshot)
      const restored = bytesToSnapshot(bytes)

      expect(restored).toEqual(snapshot)
    })

    it('handles empty object', () => {
      const bytes = snapshotToBytes({})
      const restored = bytesToSnapshot(bytes)
      expect(restored).toEqual({})
    })
  })

  describe('encrypted snapshot', () => {
    it('creates and decrypts snapshot', async () => {
      const salt = generateSalt()
      const { cryptoKey } = await deriveKey('passphrase', salt)
      const snapshot = { test: 'data', number: 42, array: [1, 2, 3] }

      const encrypted = await createEncryptedSnapshot(cryptoKey, snapshot, 1)
      expect(encrypted.generation).toBe(1)
      expect(encrypted.ciphertext.length).toBeGreaterThan(0)
      expect(encrypted.iv.length).toBe(12)
      expect(encrypted.plaintextHash.length).toBe(32)

      const decrypted = await decryptSnapshot(cryptoKey, encrypted)
      expect(decrypted).toEqual(snapshot)
    })

    it('fails integrity check on tampered ciphertext', async () => {
      const salt = generateSalt()
      const { cryptoKey } = await deriveKey('passphrase', salt)
      const snapshot = { secret: 'data' }

      const encrypted = await createEncryptedSnapshot(cryptoKey, snapshot, 1)
      encrypted.ciphertext[0] ^= 0xFF

      await expect(decryptSnapshot(cryptoKey, encrypted)).rejects.toThrow()
    })

    it('fails integrity check on tampered hash', async () => {
      const salt = generateSalt()
      const { cryptoKey } = await deriveKey('passphrase', salt)
      const snapshot = { secret: 'data' }

      const encrypted = await createEncryptedSnapshot(cryptoKey, snapshot, 1)
      encrypted.plaintextHash[0] ^= 0xFF

      await expect(decryptSnapshot(cryptoKey, encrypted)).rejects.toThrow('integrity check failed')
    })
  })
})