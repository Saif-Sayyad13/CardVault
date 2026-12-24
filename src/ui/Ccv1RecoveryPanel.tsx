import { useState, type FormEvent } from 'react'
import {
  createCcv1Envelope,
  openCcv1Envelope,
  rewrapCcv1Passphrase,
  type Ccv1Envelope,
} from '../storage/ccv1-envelope'

export function Ccv1RecoveryPanel() {
  const [vaultId, setVaultId] = useState('vault-ccv1')
  const [passphrase, setPassphrase] = useState('')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [envelopeJson, setEnvelopeJson] = useState('')
  const [unlockSecret, setUnlockSecret] = useState('')
  const [unlockSlot, setUnlockSlot] = useState<'passphrase' | 'recovery'>('recovery')
  const [newPassphrase, setNewPassphrase] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setStatus(null)
    if (passphrase.length < 8) {
      setError('Passphrase must be at least 8 characters.')
      return
    }
    try {
      const raw = new TextEncoder().encode('CCV1-KEY-CHECK:' + vaultId)
      const buf = new ArrayBuffer(raw.byteLength)
      const bytes = new Uint8Array(buf)
      bytes.set(raw)
      const created = await createCcv1Envelope(vaultId.trim() || 'vault-ccv1', bytes, passphrase, 1)
      setRecoveryKey(created.recoveryKey)
      setEnvelopeJson(JSON.stringify(created.envelope, null, 2))
      setStatus('Generated CCV1 envelope with passphrase + 128-bit recovery wrap.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create CCV1 envelope')
    }
  }

  const handleVerifyUnlock = async () => {
    setError(null)
    setStatus(null)
    try {
      const parsed = JSON.parse(envelopeJson) as Ccv1Envelope
      const plain = await openCcv1Envelope(parsed, unlockSecret.trim(), unlockSlot)
      const text = new TextDecoder().decode(plain)
      setStatus('Unlocked via ' + unlockSlot + ' slot: ' + text)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unlock failed')
    }
  }

  const handleRewrap = async () => {
    setError(null)
    setStatus(null)
    if (newPassphrase.length < 8) {
      setError('New passphrase must be at least 8 characters.')
      return
    }
    try {
      const parsed = JSON.parse(envelopeJson) as Ccv1Envelope
      const updated = await rewrapCcv1Passphrase(parsed, unlockSecret.trim(), newPassphrase, unlockSlot)
      setEnvelopeJson(JSON.stringify(updated, null, 2))
      setStatus('Re-wrapped passphrase slot without re-encrypting ciphertext.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-wrap failed')
    }
  }

  return (
    <section className="section" aria-labelledby="ccv1-heading">
      <h2 id="ccv1-heading">CCV1 Recovery Key &amp; Passphrase Re-Wrap</h2>
      <form onSubmit={handleGenerate} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="ccv1-vault-id">Envelope Vault ID</label>
          <input
            id="ccv1-vault-id"
            type="text"
            value={vaultId}
            onChange={(e) => setVaultId(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="form-field">
          <label htmlFor="ccv1-passphrase">Passphrase (min 8 chars)</label>
          <input
            id="ccv1-passphrase"
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            autoComplete="new-password"
          />
        </div>
        <button type="submit" className="btn btn-secondary">
          Generate CCV1 Recovery Key
        </button>
      </form>

      {recoveryKey && (
        <div className="form-field">
          <label htmlFor="ccv1-recovery-out">Save This Recovery Key Once</label>
          <input id="ccv1-recovery-out" type="text" readOnly value={recoveryKey} />
        </div>
      )}

      {envelopeJson && (
        <div className="vault-form">
          <div className="form-field">
            <label htmlFor="ccv1-envelope-json">CCV1 Envelope JSON</label>
            <textarea
              id="ccv1-envelope-json"
              rows={4}
              value={envelopeJson}
              onChange={(e) => setEnvelopeJson(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="ccv1-slot">Unlock / Re-Wrap Slot</label>
            <select
              id="ccv1-slot"
              value={unlockSlot}
              onChange={(e) => setUnlockSlot(e.target.value as 'passphrase' | 'recovery')}
            >
              <option value="recovery">Recovery Key</option>
              <option value="passphrase">Passphrase</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="ccv1-secret">Current Secret (Recovery Key or Passphrase)</label>
            <input
              id="ccv1-secret"
              type="password"
              value={unlockSecret}
              onChange={(e) => setUnlockSecret(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="form-field">
            <label htmlFor="ccv1-new-pass">New Passphrase (for instant DEK re-wrap)</label>
            <input
              id="ccv1-new-pass"
              type="password"
              value={newPassphrase}
              onChange={(e) => setNewPassphrase(e.target.value)}
              autoComplete="new-password"
            />
          </div>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={handleVerifyUnlock}>
              Verify Slot Unlock
            </button>
            <button type="button" className="btn btn-primary" onClick={handleRewrap}>
              Re-Wrap Passphrase
            </button>
          </div>
        </div>
      )}

      {error && <div className="error-message" role="alert">{error}</div>}
      {status && <div className="success-message" role="status">{status}</div>}
    </section>
  )
}
