import { useState, useEffect, useCallback } from 'react'
import { useStorage } from './useStorage'

const BACKUP_KEY_PREFIX = 'cardvault:last-backup:'
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

export function StorageHealthAndBackupPanel() {
  const { vaultHandle } = useStorage()
  const [persisted, setPersisted] = useState<'unknown' | 'granted' | 'default' | 'unsupported'>('unknown')
  const [lastBackupDate, setLastBackupDate] = useState<string | null>(null)
  const [backupOverdue, setBackupOverdue] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  const storageKey = BACKUP_KEY_PREFIX + (vaultHandle?.vaultId ?? 'default')

  const refreshHealth = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persisted === 'function') {
        const isPersisted = await navigator.storage.persisted()
        setPersisted(isPersisted ? 'granted' : 'default')
      } else {
        setPersisted('unsupported')
      }
    } catch {
      setPersisted('unsupported')
    }

    try {
      const saved = window.localStorage.getItem(storageKey)
      if (!saved) {
        setLastBackupDate(null)
        setBackupOverdue(true)
        return
      }
      setLastBackupDate(saved)
      const parsedMs = Date.parse(saved + 'T00:00:00Z')
      setBackupOverdue(Number.isFinite(parsedMs) ? Date.now() - parsedMs >= THIRTY_DAYS_MS : true)
    } catch {
      setLastBackupDate(null)
      setBackupOverdue(true)
    }
  }, [storageKey])

  useEffect(() => {
    void refreshHealth()
  }, [refreshHealth])

  const handleRequestPersist = async () => {
    setStatus(null)
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
        const granted = await navigator.storage.persist()
        setPersisted(granted ? 'granted' : 'default')
        setStatus(granted ? 'Persistent browser storage enabled.' : 'Browser kept best-effort storage; keep periodic .ccvault backups.')
      } else {
        setPersisted('unsupported')
        setStatus('Persistent storage API unavailable in this browser; keep periodic .ccvault backups.')
      }
    } catch {
      setPersisted('unsupported')
      setStatus('Could not request persistent storage.')
    }
  }

  const handleMarkBackedUp = () => {
    const today = new Date().toISOString().slice(0, 10)
    try {
      window.localStorage.setItem(storageKey, today)
    } catch {
      // Ignore storage quota errors
    }
    setLastBackupDate(today)
    setBackupOverdue(false)
    setStatus('Recorded .ccvault backup date: ' + today + '.')
  }

  return (
    <section className="section" aria-labelledby="storage-health-heading">
      <h2 id="storage-health-heading">Storage Persistence &amp; 30-Day Backup Reminder</h2>
      <p className="field-hint">
        Browser storage mode: {persisted} · Last .ccvault backup: {lastBackupDate ?? 'Never'}
      </p>
      {backupOverdue && (
        <div className="error-message" role="alert">
          Backup overdue (30+ days or no backup recorded). Export an encrypted .ccvault file.
        </div>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-secondary" onClick={handleRequestPersist}>
          Request Persistent Storage
        </button>
        <button type="button" className="btn btn-primary" onClick={handleMarkBackedUp}>
          Mark Backup Saved Today
        </button>
      </div>
      {status && <div className="success-message" role="status">{status}</div>}
    </section>
  )
}
