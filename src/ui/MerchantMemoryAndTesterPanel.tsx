import { useState, useEffect, useCallback, type FormEvent } from 'react'
import { persistVaultState, validateNoFullPan, workerRequest } from '../storage/index'
import { useStorage } from './useStorage'

export interface MerchantMemoryEntry {
  merchantKey: string
  category: string
  mcc: string
  observedOn: string
}

const MEMORY_PREFIX = 'mm:'

function encodeMerchantKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 48)
}

export function MerchantMemoryAndTesterPanel() {
  const { vaultHandle, getRecommendation } = useStorage()
  const [merchantName, setMerchantName] = useState('')
  const [category, setCategory] = useState('medical')
  const [mcc, setMcc] = useState('5912')
  const [entries, setEntries] = useState<MerchantMemoryEntry[]>([])

  const [testAmount, setTestAmount] = useState('5000')
  const [testCategory, setTestCategory] = useState('fuel')
  const [testMerchant, setTestMerchant] = useState('')
  const [testResult, setTestResult] = useState<string | null>(null)

  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadEntries = useCallback(async () => {
    if (!vaultHandle) return
    try {
      const res = await workerRequest<{ type: 'result'; payload: { rows: Record<string, unknown>[] } }>({
        type: 'query',
        payload: {
          vaultId: vaultHandle.vaultId,
          sql: "SELECT cap_key, entered_on FROM cap_adjustments WHERE cap_key LIKE 'mm:%' ORDER BY id DESC",
          params: [],
        },
      })
      const parsed: MerchantMemoryEntry[] = []
      for (const row of res.payload.rows) {
        const rawKey = String(row.cap_key ?? '')
        if (!rawKey.startsWith(MEMORY_PREFIX)) continue
        const parts = rawKey.slice(MEMORY_PREFIX.length).split('|')
        const mKey = parts[0] ?? ''
        const cat = parts[1] ?? 'other'
        const code = parts[2] ?? ''
        if (mKey) {
          parsed.push({
            merchantKey: mKey,
            category: cat,
            mcc: code,
            observedOn: String(row.entered_on ?? ''),
          })
        }
      }
      setEntries(parsed)
    } catch {
      setEntries([])
    }
  }, [vaultHandle])

  useEffect(() => {
    void loadEntries()
  }, [loadEntries])

  const handleSaveMemory = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setStatus(null)
    if (!vaultHandle) {
      setError('Unlock a vault first to save merchant memory.')
      return
    }
    const trimmed = merchantName.trim()
    if (!trimmed) {
      setError('Enter a merchant name.')
      return
    }
    const panCheck = validateNoFullPan(trimmed + ' ' + mcc)
    if (!panCheck.valid) {
      setError(panCheck.reason ?? 'Full card numbers are never accepted.')
      return
    }
    const cleanMcc = mcc.trim()
    if (cleanMcc.length > 0 && !/^[0-9]{4}$/.test(cleanMcc)) {
      setError('MCC must be empty or exactly 4 digits (e.g., 5912).')
      return
    }
    const mKey = encodeMerchantKey(trimmed)
    const today = new Date().toISOString().slice(0, 10)
    const capKey = MEMORY_PREFIX + mKey + '|' + category + '|' + cleanMcc
    try {
      await workerRequest({
        type: 'exec',
        payload: {
          vaultId: vaultHandle.vaultId,
          sql: 'INSERT INTO cap_adjustments (card_id, cap_key, period_start, used_scaled, used_minor, entered_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          params: ['memory', capKey, today, 0, null, today, Date.now()],
        },
      })
      await persistVaultState(vaultHandle.vaultId)
      setMerchantName('')
      setStatus('Saved merchant correction: ' + mKey + ' -> ' + category + (cleanMcc ? ' (MCC ' + cleanMcc + ')' : '') + '.')
      await loadEntries()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save merchant memory.')
    }
  }

  const handleMerchantLookup = (value: string) => {
    setTestMerchant(value)
    const key = encodeMerchantKey(value)
    const match = entries.find((item) => item.merchantKey === key)
    if (match) {
      setTestCategory(match.category)
    }
  }

  const handleRunRuleTest = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setTestResult(null)
    const major = Number(testAmount)
    if (!Number.isFinite(major) || major <= 0) {
      setError('Enter a positive test amount in INR.')
      return
    }
    const amountMinor = Math.round(major * 100)
    const rec = await getRecommendation(amountMinor, testCategory)
    const best = rec?.ranked[0]
    if (!best) {
      setTestResult('No eligible active card matched this test spend.')
      return
    }
    const netRupees = (best.netValueMinor / 100).toFixed(2)
    const feeRupees = (best.feesMinor / 100).toFixed(2)
    setTestResult(
      'Top match: ' + best.nickname + ' | Net ₹' + netRupees + ' | Fees ₹' + feeRupees + ' | Float ' + String(best.floatDays) + 'd | Confidence: ' + best.confidence
    )
  }

  return (
    <section className="section" aria-labelledby="merchant-tester-heading">
      <h2 id="merchant-tester-heading">Merchant Memory &amp; Live Rule Tester</h2>

      <form onSubmit={handleSaveMemory} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="mm-merchant">Merchant Name</label>
          <input
            id="mm-merchant"
            type="text"
            value={merchantName}
            onChange={(e) => setMerchantName(e.target.value)}
            placeholder="e.g., Apollo Pharmacy"
            autoComplete="off"
          />
        </div>
        <div className="form-field">
          <label htmlFor="mm-category">Posted Category</label>
          <select id="mm-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="medical">Medical</option>
            <option value="groceries">Groceries</option>
            <option value="dining">Dining</option>
            <option value="online_shopping">Online Shopping</option>
            <option value="travel">Travel</option>
            <option value="utilities">Utilities</option>
            <option value="fuel">Fuel</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="mm-mcc">4-Digit MCC (optional)</label>
          <input
            id="mm-mcc"
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={mcc}
            onChange={(e) => setMcc(e.target.value)}
            placeholder="5912"
          />
        </div>
        <button type="submit" className="btn btn-secondary">Save Merchant Memory</button>
      </form>

      {entries.length > 0 && (
        <ul className="card-list" role="list">
          {entries.map((item) => (
            <li key={item.merchantKey + '-' + item.observedOn} className="card-item">
              <span>{item.merchantKey} -&gt; {item.category}{item.mcc ? ' (MCC ' + item.mcc + ')' : ''}</span>
              <span>{item.observedOn}</span>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={handleRunRuleTest} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="rt-merchant">Test Merchant (auto-fills remembered category)</label>
          <input
            id="rt-merchant"
            type="text"
            value={testMerchant}
            onChange={(e) => handleMerchantLookup(e.target.value)}
            placeholder="Type saved merchant name"
            autoComplete="off"
          />
        </div>
        <div className="form-field">
          <label htmlFor="rt-amount">Test Amount (₹)</label>
          <input
            id="rt-amount"
            type="number"
            min="1"
            step="1"
            value={testAmount}
            onChange={(e) => setTestAmount(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="rt-category">Test Category</label>
          <select id="rt-category" value={testCategory} onChange={(e) => setTestCategory(e.target.value)}>
            <option value="fuel">Fuel</option>
            <option value="groceries">Groceries</option>
            <option value="dining">Dining</option>
            <option value="online_shopping">Online Shopping</option>
            <option value="travel">Travel</option>
            <option value="utilities">Utilities</option>
            <option value="medical">Medical</option>
            <option value="other">Other</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary">Run Live Rule Test</button>
      </form>

      {error && <div className="error-message" role="alert">{error}</div>}
      {status && <div className="success-message" role="status">{status}</div>}
      {testResult && <p className="field-hint" role="status">{testResult}</p>}
    </section>
  )
}
