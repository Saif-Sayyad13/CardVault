import { StorageHealthAndBackupPanel } from './StorageHealthAndBackupPanel'
import { MerchantMemoryAndTesterPanel } from './MerchantMemoryAndTesterPanel'
import { CatalogMergePanel } from './CatalogMergePanel'
import { Ccv1RecoveryPanel } from './Ccv1RecoveryPanel'
import { useState, type FormEvent } from 'react'
import { sanitizePanInput } from '../storage/guardrail'
import { stripPersonalDataForRuleExport } from '../storage/catalog-verify'
import { useStorage } from './useStorage'

interface WalletScreenProps {
  privacyMode: boolean
  onTogglePrivacy: () => void
  onOpenCards: () => void
  onLock: () => void
}

export function WalletScreen({
  privacyMode,
  onTogglePrivacy,
  onOpenCards,
  onLock,
}: WalletScreenProps) {
  const {
    savedVaults,
    addCard,
    getCards,
    getEarnRules,
    exportVaultData,
    importVaultData,
    lockVault,
  } = useStorage()
  const [wizardNickname, setWizardNickname] = useState('')
  const [wizardIssuer, setWizardIssuer] = useState('HDFC')
  const [wizardLast4, setWizardLast4] = useState('')
  const [wizardCategory, setWizardCategory] = useState('dining')
  const [wizardBonusPct, setWizardBonusPct] = useState('5')
  const [wizardBasePct, setWizardBasePct] = useState('1')
  const [wizardMsg, setWizardMsg] = useState<string | null>(null)

  const [alertText, setAlertText] = useState('')
  const [parsedAlert, setParsedAlert] = useState<string | null>(null)

  const [rulePackPreview, setRulePackPreview] = useState<string | null>(null)

  const [backupPassphrase, setBackupPassphrase] = useState('')
  const [backupStatus, setBackupStatus] = useState<string | null>(null)

  const handleWizardSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setWizardMsg(null)
    if (!wizardNickname.trim()) return
    const bonusBps = Math.round(parseFloat(wizardBonusPct || '5') * 100)
    const baseBps = Math.round(parseFloat(wizardBasePct || '1') * 100)
    const opts = {
      ...(wizardLast4.trim().length === 4 ? { last4: wizardLast4.trim() } : {}),
      bonusCategory: wizardCategory,
      bonusBps,
      baseBps,
    }
    const ok = await addCard(
      {
        nickname: wizardNickname.trim(),
        issuer: wizardIssuer,
        programId: 'rewards',
        status: 'active',
        statementDay: 5,
        dueMode: 'days_after_statement' as import('../storage/types').CardRecord['dueMode'],
        dueValue: 18,
        annualFeeMinor: 0,
        limitGroupId: 'default',
        currency: 'INR',
      },
      opts
    )
    if (ok) {
      setWizardMsg('Added custom card rule: ' + wizardBonusPct + '% on ' + wizardCategory + '.')
      setWizardNickname('')
      setWizardLast4('')
    }
  }

  const handleParseAlert = () => {
    const { sanitized, foundPans } = sanitizePanInput(alertText)
    const amtMatch = sanitized.match(/(?:INR|Rs\.?|₹)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i)
    const amt = amtMatch?.[1] ?? 'unknown'
    setParsedAlert(
      'Parsed local alert — Amount: ₹' +
        amt +
        (foundPans.length > 0 ? ' (redacted full PAN automatically)' : '')
    )
  }

  const handlePreviewRulePack = async () => {
    const [cards, rules] = await Promise.all([getCards(), getEarnRules()])
    const json = stripPersonalDataForRuleExport(
      cards,
      rules as unknown as Array<Record<string, unknown>>
    )
    setRulePackPreview(json)
  }

  const handleExportBackup = async () => {
    setBackupStatus(null)
    const payload = await exportVaultData(backupPassphrase || 'backup')
    if (!payload) {
      setBackupStatus('Unable to export backup.')
      return
    }
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'cardvault-backup.ccvault'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    setBackupStatus('Downloaded encrypted .ccvault backup.')
  }

  const handleImportFile = async (file: File | undefined) => {
    if (!file || !backupPassphrase) {
      setBackupStatus('Enter the backup passphrase before importing a .ccvault file.')
      return
    }
    const text = await file.text()
    const imported = await importVaultData(text, backupPassphrase)
    setBackupStatus(imported ? 'Imported vault: ' + imported.name : 'Import failed.')
  }

  return (
    <div className="screen wallet-screen">
      <header className="screen-header">
        <h1>Wallet &amp; Settings</h1>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            void lockVault().then(() => onLock())
          }}
        >
          Lock Now
        </button>
      </header>

      <main className="screen-content">
        <section className="section">
          <h2>Privacy &amp; Auto-Lock</h2>
          <div className="actions">
            <button type="button" className="btn btn-secondary" onClick={onTogglePrivacy}>
              {privacyMode ? 'Privacy Mode: ON (Unmask)' : 'Privacy Mode: OFF (Mask)'}
            </button>
            <button type="button" className="btn btn-primary" onClick={onOpenCards}>
              Open Card Manager
            </button>
          </div>
          <p className="hint">
            Locks automatically after 5 minutes idle or 30 seconds in a hidden tab. Saved vaults:{' '}
            {savedVaults.length}.
          </p>
        </section>

        <section className="section">
          <h2>6-Question Custom Card Wizard</h2>
          <form onSubmit={(e) => void handleWizardSubmit(e)} className="recommend-form">
            <input
              type="text"
              placeholder="1. Card nickname"
              value={wizardNickname}
              onChange={(e) => setWizardNickname(e.target.value)}
            />
            <input
              type="text"
              placeholder="2. Issuer (e.g. HDFC, Axis)"
              value={wizardIssuer}
              onChange={(e) => setWizardIssuer(e.target.value)}
            />
            <input
              type="text"
              placeholder="3. Optional last 4 digits"
              value={wizardLast4}
              onChange={(e) => setWizardLast4(e.target.value)}
              maxLength={4}
            />
            <select value={wizardCategory} onChange={(e) => setWizardCategory(e.target.value)}>
              <option value="dining">4. Top bonus: Dining</option>
              <option value="groceries">4. Top bonus: Groceries</option>
              <option value="online_shopping">4. Top bonus: Online Shopping</option>
              <option value="travel">4. Top bonus: Travel</option>
            </select>
            <input
              type="number"
              placeholder="5. Bonus earn rate (%)"
              value={wizardBonusPct}
              onChange={(e) => setWizardBonusPct(e.target.value)}
            />
            <input
              type="number"
              placeholder="6. Base earn rate (%)"
              value={wizardBasePct}
              onChange={(e) => setWizardBasePct(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              Save Custom Card Rule
            </button>
          </form>
          {wizardMsg && (
            <p className="success-message" role="status">
              {wizardMsg}
            </p>
          )}
        </section>

        <section className="section">
          <h2>Shareable Rule-Pack Export (No Personal Data)</h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handlePreviewRulePack()}
          >
            Preview Sanitized Rule Pack
          </button>
          {rulePackPreview && <pre className="rule-trace">{rulePackPreview}</pre>}
        </section>

        <section className="section">
          <h2>Local Alert Paste Parser</h2>
          <textarea
            rows={3}
            placeholder="Paste bank SMS or email alert text (parsed locally, PANs scrubbed)"
            value={alertText}
            onChange={(e) => setAlertText(e.target.value)}
          />
          <button type="button" className="btn btn-secondary" onClick={handleParseAlert}>
            Parse Alert Locally
          </button>
          {parsedAlert && <p className="hint">{parsedAlert}</p>}
        </section>

        <section className="section">
          <h2>Encrypted .ccvault Backup</h2>
          <input
            type="password"
            placeholder="Vault passphrase for backup / import"
            value={backupPassphrase}
            onChange={(e) => setBackupPassphrase(e.target.value)}
          />
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleExportBackup()}
            >
              Export .ccvault
            </button>
            <label className="btn btn-secondary">
              Import .ccvault
              <input
                type="file"
                accept=".ccvault,application/json"
                hidden
                onChange={(e) => void handleImportFile(e.target.files?.[0])}
              />
            </label>
          </div>
          {backupStatus && (
            <p className="hint" role="status">
              {backupStatus}
            </p>
          )}
        </section>
              <Ccv1RecoveryPanel />
              <CatalogMergePanel />
              <MerchantMemoryAndTesterPanel />
              <StorageHealthAndBackupPanel />
      </main>
    </div>
  )
}
