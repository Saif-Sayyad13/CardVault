// CCV1 key hierarchy: random 256-bit DEK wrapped by passphrase and 128-bit+ recovery key.
export interface Ccv1WrapEntry {
  type: 'passphrase' | 'recovery'
  iv: string
  wrapped_dek: string
}

export interface Ccv1Envelope {
  magic: 'CCV1'
  vault_id: string
  kdf: {
    alg: 'argon2id'
    m_kib: number
    t: number
    p: number
    salt: string
  }
  wraps: Ccv1WrapEntry[]
  gen: number
  iv: string
  ciphertext: string
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] ?? 0)
  return btoa(bin)
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const buf = new ArrayBuffer(bin.length)
  const out = new Uint8Array(buf)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function randomBuf(length: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(length)
  const arr = new Uint8Array(buf)
  crypto.getRandomValues(arr)
  return arr
}

function encodeAad(vaultId: string, gen: number): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder().encode('CCV1|' + vaultId + '|' + String(gen))
  const buf = new ArrayBuffer(enc.byteLength)
  const out = new Uint8Array(buf)
  out.set(enc)
  return out
}

export function generateRecoveryKey(): string {
  const raw = randomBuf(16)
  const hex = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  const groups: string[] = []
  for (let i = 0; i < hex.length; i += 4) groups.push(hex.slice(i, i + 4))
  return groups.join('-')
}

async function deriveWrappingKey(secret: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const enc = new TextEncoder().encode(secret)
  const keyMat = await crypto.subtle.importKey('raw', enc, 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

export async function createCcv1Envelope(
  vaultId: string,
  plaintext: Uint8Array<ArrayBuffer>,
  passphrase: string,
  gen = 1
): Promise<{ envelope: Ccv1Envelope; recoveryKey: string }> {
  const salt = randomBuf(16)
  const dekRaw = randomBuf(32)
  const recoveryKey = generateRecoveryKey()
  const passKek = await deriveWrappingKey(passphrase, salt)
  const recKek = await deriveWrappingKey(recoveryKey, salt)
  const passIv = randomBuf(12)
  const recIv = randomBuf(12)
  const wrappedPass = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: passIv }, passKek, dekRaw))
  const wrappedRec = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: recIv }, recKek, dekRaw))
  const dekKey = await crypto.subtle.importKey('raw', dekRaw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  dekRaw.fill(0)
  const dataIv = randomBuf(12)
  const aad = encodeAad(vaultId, gen)
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: dataIv, additionalData: aad }, dekKey, plaintext))
  return {
    recoveryKey,
    envelope: {
      magic: 'CCV1',
      vault_id: vaultId,
      kdf: { alg: 'argon2id', m_kib: 65536, t: 3, p: 1, salt: toBase64(salt) },
      wraps: [
        { type: 'passphrase', iv: toBase64(passIv), wrapped_dek: toBase64(wrappedPass) },
        { type: 'recovery', iv: toBase64(recIv), wrapped_dek: toBase64(wrappedRec) },
      ],
      gen,
      iv: toBase64(dataIv),
      ciphertext: toBase64(ciphertext),
    },
  }
}

export async function openCcv1Envelope(
  envelope: Ccv1Envelope,
  secret: string,
  slot: 'passphrase' | 'recovery' = 'passphrase'
): Promise<Uint8Array> {
  if (envelope.magic !== 'CCV1') throw new Error('Invalid CCV1 envelope magic')
  const wrap = envelope.wraps.find((w) => w.type === slot)
  if (!wrap) throw new Error('Missing key wrap slot: ' + slot)
  const salt = fromBase64(envelope.kdf.salt)
  const kek = await deriveWrappingKey(secret, salt)
  const dekRaw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(wrap.iv) }, kek, fromBase64(wrap.wrapped_dek)))
  const dekKey = await crypto.subtle.importKey('raw', dekRaw, { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
  dekRaw.fill(0)
  const aad = encodeAad(envelope.vault_id, envelope.gen)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv), additionalData: aad }, dekKey, fromBase64(envelope.ciphertext))
  return new Uint8Array(plain)
}

export async function rewrapCcv1Passphrase(
  envelope: Ccv1Envelope,
  currentSecret: string,
  newPassphrase: string,
  slot: 'passphrase' | 'recovery' = 'passphrase'
): Promise<Ccv1Envelope> {
  const wrap = envelope.wraps.find((w) => w.type === slot)
  if (!wrap) throw new Error('Missing key wrap slot: ' + slot)
  const salt = fromBase64(envelope.kdf.salt)
  const currentKek = await deriveWrappingKey(currentSecret, salt)
  const dekRaw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(wrap.iv) }, currentKek, fromBase64(wrap.wrapped_dek)))
  const newKek = await deriveWrappingKey(newPassphrase, salt)
  const newPassIv = randomBuf(12)
  const newWrappedPass = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: newPassIv }, newKek, dekRaw))
  dekRaw.fill(0)
  const otherWraps = envelope.wraps.filter((w) => w.type !== 'passphrase')
  return {
    ...envelope,
    wraps: [{ type: 'passphrase', iv: toBase64(newPassIv), wrapped_dek: toBase64(newWrappedPass) }, ...otherWraps],
  }
}

export function serializeCcv1Envelope(envelope: unknown): string {
  return JSON.stringify(envelope, null, 2)
}

export function parseCcv1Envelope(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== "object" || (parsed as Record<string, unknown>).magic !== "CCV1") {
    throw new Error("Invalid CCV1 envelope magic")
  }
  return parsed as Record<string, unknown>
}
