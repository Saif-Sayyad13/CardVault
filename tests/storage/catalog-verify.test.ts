import { describe, it, expect } from 'vitest'
import {
  verifyCatalogPackSignature,
  stripPersonalDataForRuleExport,
} from '../../src/storage/catalog-verify'

function bytesToBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes)
  let bin = ''
  for (let i = 0; i < view.length; i++) {
    bin += String.fromCharCode(view[i] ?? 0)
  }
  return btoa(bin)
}

describe('catalog-verify', () => {
  it('verifies a valid Ed25519 signature and rejects tampered payloads or signatures', async () => {
    const keyPair = (await crypto.subtle.generateKey(
      { name: 'Ed25519' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair

    const spki = await crypto.subtle.exportKey('spki', keyPair.publicKey)
    const pubB64 = bytesToBase64(spki)

    const payload = JSON.stringify({ packVersion: '2026.12.1', cards: ['synthetic-platinum'] })
    const sig = await crypto.subtle.sign(
      'Ed25519',
      keyPair.privateKey,
      new TextEncoder().encode(payload)
    )
    const sigB64 = bytesToBase64(sig)

    const ok = await verifyCatalogPackSignature(payload, sigB64, pubB64)
    expect(ok.valid).toBe(true)

    const tamperedPayload = await verifyCatalogPackSignature(payload + ' ', sigB64, pubB64)
    expect(tamperedPayload.valid).toBe(false)

    const badSigBytes = new Uint8Array(sig.slice(0))
    badSigBytes[0] = (badSigBytes[0] ?? 0) ^ 0xff
    const tamperedSig = await verifyCatalogPackSignature(
      payload,
      bytesToBase64(badSigBytes.buffer),
      pubB64
    )
    expect(tamperedSig.valid).toBe(false)
  })

  it('strips card id, nickname, and last4 when exporting shareable rule packs', () => {
    const exported = stripPersonalDataForRuleExport(
      [
        {
          id: 'card-secret-4242',
          issuer: 'SyntheticBank',
          programId: 'rewards',
          currency: 'INR',
        },
      ],
      [
        {
          priority: 100,
          valid_from: '2026-04-01',
          valid_to: null,
          match: { categories: ['groceries'] },
          earn: { kind: 'pct_bps', bps: 500, stack: 'replace_base' },
          cap: null,
          fees: null,
        },
      ]
    )

    expect(exported).not.toContain('card-secret-4242')
    expect(exported).not.toContain('4242')
    const parsed = JSON.parse(exported) as {
      exportedKind: string
      cards: Array<Record<string, unknown>>
      rules: Array<Record<string, unknown>>
    }
    expect(parsed.exportedKind).toBe('public-rule-pack')
    expect(parsed.cards[0]).toEqual({
      issuer: 'SyntheticBank',
      programId: 'rewards',
      currency: 'INR',
    })
    expect(parsed.rules).toHaveLength(1)
  })
})
