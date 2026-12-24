// Offline Ed25519 verification for public catalog packs via Web Crypto API.
// Pure module: no DOM, storage, or network calls.

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const buffer = new ArrayBuffer(bin.length)
  const view = new Uint8Array(buffer)
  for (let i = 0; i < bin.length; i++) {
    view[i] = bin.charCodeAt(i)
  }
  return view
}

export async function verifyCatalogPackSignature(
  payloadUtf8: string,
  signatureBase64: string,
  publicKeySpkiBase64: string
): Promise<{ valid: boolean; reason?: string }> {
  try {
    const keyBytes = base64ToBytes(publicKeySpkiBase64)
    const sigBytes = base64ToBytes(signatureBase64)
    const dataBytes = new TextEncoder().encode(payloadUtf8)
    const cryptoKey = await crypto.subtle.importKey(
      'spki',
      keyBytes,
      { name: 'Ed25519' },
      false,
      ['verify']
    )
    const ok = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes, dataBytes)
    return ok ? { valid: true } : { valid: false, reason: 'Ed25519 signature mismatch' }
  } catch (e) {
    return {
      valid: false,
      reason: e instanceof Error ? e.message : 'Unable to verify catalog signature',
    }
  }
}

export function stripPersonalDataForRuleExport(
  cards: Array<{ id: string; issuer: string; programId: string; currency: string }>,
  rules: Array<Record<string, unknown>>
): string {
  const sanitized = {
    schemaVersion: 1,
    exportedKind: 'public-rule-pack',
    cards: cards.map((c) => ({
      issuer: c.issuer,
      programId: c.programId,
      currency: c.currency,
    })),
    rules: rules.map((r) => ({
      priority: r.priority,
      valid_from: r.valid_from,
      valid_to: r.valid_to ?? null,
      match: r.match,
      earn: r.earn,
      cap: r.cap ?? null,
      fees: r.fees ?? null,
    })),
  }
  return JSON.stringify(sanitized, null, 2)
}
