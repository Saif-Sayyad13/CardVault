import { useState, useCallback, useEffect, type FormEvent } from 'react'
import type { VaultHandle } from '../storage/types'
import { useStorage } from './useStorage'

interface UnlockScreenProps {
  onUnlock: (handle: VaultHandle) => void
}

export function UnlockScreen({ onUnlock }: UnlockScreenProps) {
  const { unlockVault, createNewVault, savedVaults, refreshVaultList, isLoading, error } = useStorage()
  const [mode, setMode] = useState<'unlock' | 'create'>('unlock')
  const [vaultId, setVaultId] = useState('')
  const [name, setName] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')

  useEffect(() => {
    void refreshVaultList().then((list) => {
      const first = list[0]
      if (first) {
        setVaultId((prev) => prev || first.id)
      }
    })
  }, [refreshVaultList])

  useEffect(() => {
    const first = savedVaults[0]
    if (first && !vaultId) {
      setVaultId(first.id)
    }
  }, [savedVaults, vaultId])

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (mode === 'unlock') {
        if (!vaultId || !passphrase) return
        const handle = await unlockVault(vaultId, passphrase)
        if (handle) onUnlock(handle)
      } else {
        if (!name || !passphrase || passphrase !== confirmPassphrase) return
        const handle = await createNewVault(name, passphrase)
        if (handle) onUnlock(handle)
      }
    },
    [mode, vaultId, name, passphrase, confirmPassphrase, unlockVault, createNewVault, onUnlock]
  )

  const isValid =
    mode === 'unlock'
      ? vaultId.length > 0 && passphrase.length > 0
      : name.length > 0 && passphrase.length >= 8 && passphrase === confirmPassphrase

  return (
    <div className="screen unlock-screen">
      <header className="screen-header">
        <h1>CardVault</h1>
        <p className="subtitle">Your local-first credit card recommender</p>
      </header>

      <main className="screen-content">
        <div className="mode-toggle" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'unlock'}
            onClick={() => setMode('unlock')}
            className={mode === 'unlock' ? 'active' : ''}
          >
            Unlock Vault
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'create'}
            onClick={() => setMode('create')}
            className={mode === 'create' ? 'active' : ''}
          >
            Create New
          </button>
        </div>

        <form onSubmit={handleSubmit} className="vault-form" noValidate>
          {mode === 'unlock' && (
            <div className="form-field">
              <label htmlFor="vault-id">Saved Vault</label>
              {savedVaults.length > 0 ? (
                <select
                  id="vault-id"
                  value={vaultId}
                  onChange={(e) => setVaultId(e.target.value)}
                  required
                  disabled={isLoading}
                >
                  {savedVaults.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.id.slice(0, 12)})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="vault-id"
                  type="text"
                  value={vaultId}
                  onChange={(e) => setVaultId(e.target.value)}
                  placeholder="No saved vaults yet — create one first"
                  autoComplete="off"
                  required
                  disabled={isLoading}
                />
              )}
            </div>
          )}

          {mode === 'create' && (
            <div className="form-field">
              <label htmlFor="vault-name">Vault Name</label>
              <input
                id="vault-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My Cards"
                autoComplete="off"
                required
                disabled={isLoading}
              />
            </div>
          )}

          <div className="form-field">
            <label htmlFor="passphrase">Passphrase</label>
            <input
              id="passphrase"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={mode === 'unlock' ? 'Enter passphrase' : 'Min 8 characters'}
              autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'}
              required
              disabled={isLoading}
              minLength={8}
            />
          </div>

          {mode === 'create' && (
            <div className="form-field">
              <label htmlFor="confirm-passphrase">Confirm Passphrase</label>
              <input
                id="confirm-passphrase"
                type="password"
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
                placeholder="Confirm passphrase"
                autoComplete="new-password"
                required
                disabled={isLoading}
              />
            </div>
          )}

          {error && (
            <div className="error-message" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-block" disabled={isLoading || !isValid}>
            {isLoading ? 'Please wait...' : mode === 'unlock' ? 'Unlock Vault' : 'Create Vault'}
          </button>
        </form>

        <p className="hint">
          Your data never leaves this device. All encryption happens locally using Argon2id + AES-256-GCM.
        </p>
      </main>
    </div>
  )
}
