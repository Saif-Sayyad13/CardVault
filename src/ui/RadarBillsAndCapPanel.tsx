import { useState, useEffect, useCallback, type FormEvent } from 'react'
import type { CardRecord, LoggedTxn } from '../domain/types'
import { persistVaultState, validateNoFullPan, workerRequest } from '../storage/index'
import { useStorage } from './useStorage'

function formatInr(amountMinor: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100)
}

interface RecurringDraft {
  id: string
  label: string
  category: string
  amountMinor: number
  dayOfMonth: number
  channel: LoggedTxn['channel']
  bestCard: string
  netValueMinor: number
}

export function RadarBillsAndCapPanel() {
  const { vaultHandle, getCards, getRecommendation, logTransaction } = useStorage()
  const [cards, setCards] = useState<CardRecord[]>([])
  const [billLabel, setBillLabel] = useState('')
  const [billCategory, setBillCategory] = useState('utilities')
  const [billAmount, setBillAmount] = useState('1500')
  const [billDay, setBillDay] = useState('5')
  const [billChannel, setBillChannel] = useState<LoggedTxn['channel']>('recurring')
  const [bills, setBills] = useState<RecurringDraft[]>([])

  const [refundCardId, setRefundCardId] = useState('')
  const [refundAmount, setRefundAmount] = useState('')
  const [refundCategory, setRefundCategory] = useState('online_shopping')
  const [refundMerchant, setRefundMerchant] = useState('')

  const [capCardId, setCapCardId] = useState('')
  const [capGroup, setCapGroup] = useState('default')
  const [capPeriod, setCapPeriod] = useState('statement_cycle')
  const [capUsedPoints, setCapUsedPoints] = useState('0')

  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadCards = useCallback(async () => {
    const list = await getCards()
    setCards(list)
    const first = list[0]
    if (first) {
      setRefundCardId((prev) => prev || first.id)
      setCapCardId((prev) => prev || first.id)
    }
  }, [getCards])

  useEffect(() => {
    void loadCards()
  }, [loadCards])

  const handleEvaluateBill = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setStatus(null)
    const label = billLabel.trim()
    if (!label) {
      setError('Enter a recurring bill label.')
      return
    }
    const panCheck = validateNoFullPan(label)
    if (!panCheck.valid) {
      setError(panCheck.reason ?? 'Full card numbers are never accepted.')
      return
    }
    const major = Number(billAmount)
    if (!Number.isFinite(major) || major <= 0) {
      setError('Enter a positive recurring bill amount.')
      return
    }
    const amountMinor = Math.round(major * 100)
    const day = Math.min(31, Math.max(1, parseInt(billDay, 10) || 1))
    const rec = await getRecommendation(amountMinor, billCategory)
    const top = rec?.ranked[0]
    setBills((prev) => [
      ...prev,
      {
        id: 'bill-' + String(Date.now()),
        label,
        category: billCategory,
        amountMinor,
        dayOfMonth: day,
        channel: billChannel,
        bestCard: top ? top.nickname : 'No active card',
        netValueMinor: top ? top.netValueMinor : 0,
      },
    ])
    setBillLabel('')
    setStatus('Ranked recurring bill against active cards.')
  }

  const handleLogRefund = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setStatus(null)
    if (!refundCardId) {
      setError('Select a card for the refund entry.')
      return
    }
    const major = Number(refundAmount)
    if (!Number.isFinite(major) || major <= 0) {
      setError('Enter a positive refund amount (stored as a negative minor-unit row).')
      return
    }
    const cleanMerchant = refundMerchant.trim()
    if (cleanMerchant) {
      const check = validateNoFullPan(cleanMerchant)
      if (!check.valid) {
        setError(check.reason ?? 'Full card numbers are never accepted.')
        return
      }
    }
    const today = new Date().toISOString().slice(0, 10)
    const ok = await logTransaction({
      cardId: refundCardId,
      date: today,
      amountMinor: -Math.round(major * 100),
      category: refundCategory,
      merchantKey: cleanMerchant || null,
      channel: 'online',
      region: 'domestic',
    })
    if (!ok) {
      setError('Failed to log refund row.')
      return
    }
    setRefundAmount('')
    setRefundMerchant('')
    setStatus('Logged refund as negative transaction row (-' + formatInr(Math.round(major * 100)) + ').')
  }

  const handleSaveCapCheckIn = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setStatus(null)
    if (!vaultHandle || !capCardId) {
      setError('Unlock a vault and select a card first.')
      return
    }
    const usedWhole = Number(capUsedPoints || '0')
    if (!Number.isFinite(usedWhole) || usedWhole < 0) {
      setError('Cap used must be zero or a positive number.')
      return
    }
    const today = new Date().toISOString().slice(0, 10)
    const periodStart = today.slice(0, 8) + '01'
    const capKey = (capGroup.trim() || 'default') + '|' + capPeriod + '|' + periodStart.slice(0, 7)
    const usedScaled = Math.round(usedWhole * 100)
    try {
      await workerRequest({
        type: 'exec',
        payload: {
          vaultId: vaultHandle.vaultId,
          sql: 'INSERT INTO cap_adjustments (card_id, cap_key, period_start, used_scaled, used_minor, entered_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          params: [capCardId, capKey, periodStart, usedScaled, null, today, Date.now()],
        },
      })
      await persistVaultState(vaultHandle.vaultId)
      setStatus('Saved cap check-in baseline (' + String(usedWhole) + ' pts) for ' + today + '.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save cap check-in.')
    }
  }

  return (
    <section className="section" aria-labelledby="radar-tools-heading">
      <h2 id="radar-tools-heading">Recurring Bills, Refunds &amp; Cap Check-In</h2>

      <form onSubmit={handleEvaluateBill} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="bill-label">Recurring Bill</label>
          <input
            id="bill-label"
            type="text"
            value={billLabel}
            onChange={(e) => setBillLabel(e.target.value)}
            placeholder="e.g., Electricity or Broadband"
          />
        </div>
        <div className="form-field">
          <label htmlFor="bill-category">Bill Category</label>
          <select id="bill-category" value={billCategory} onChange={(e) => setBillCategory(e.target.value)}>
            <option value="utilities">Utilities</option>
            <option value="groceries">Groceries</option>
            <option value="dining">Dining</option>
            <option value="online_shopping">Online Shopping</option>
            <option value="travel">Travel</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="bill-amount">Bill Amount (₹)</label>
          <input
            id="bill-amount"
            type="number"
            step="0.01"
            min="1"
            value={billAmount}
            onChange={(e) => setBillAmount(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="bill-day">Due Day of Month (1-31)</label>
          <input
            id="bill-day"
            type="number"
            min="1"
            max="31"
            value={billDay}
            onChange={(e) => setBillDay(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="bill-channel">Payment Channel</label>
          <select
            id="bill-channel"
            value={billChannel}
            onChange={(e) => setBillChannel(e.target.value as LoggedTxn['channel'])}
          >
            <option value="recurring">Recurring</option>
            <option value="online">Online</option>
            <option value="upi">UPI</option>
            <option value="pos">POS</option>
          </select>
        </div>
        <button type="submit" className="btn btn-secondary">Rank Recurring Bill</button>
      </form>

      {bills.length > 0 && (
        <ul className="card-list" role="list">
          {bills.map((b) => (
            <li key={b.id} className="card-item">
              <span>
                {b.label} (Day {b.dayOfMonth}) · {formatInr(b.amountMinor)} -&gt; {b.bestCard}
              </span>
              <span>Net {formatInr(b.netValueMinor)}</span>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={handleLogRefund} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="refund-card">Refund Card</label>
          <select id="refund-card" value={refundCardId} onChange={(e) => setRefundCardId(e.target.value)}>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>{c.nickname}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="refund-amount">Refund Amount (₹)</label>
          <input
            id="refund-amount"
            type="number"
            step="0.01"
            min="0.01"
            value={refundAmount}
            onChange={(e) => setRefundAmount(e.target.value)}
            placeholder="250.00"
          />
        </div>
        <div className="form-field">
          <label htmlFor="refund-category">Refund Category</label>
          <select id="refund-category" value={refundCategory} onChange={(e) => setRefundCategory(e.target.value)}>
            <option value="online_shopping">Online Shopping</option>
            <option value="groceries">Groceries</option>
            <option value="dining">Dining</option>
            <option value="travel">Travel</option>
            <option value="utilities">Utilities</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="refund-merchant">Merchant (optional)</label>
          <input
            id="refund-merchant"
            type="text"
            value={refundMerchant}
            onChange={(e) => setRefundMerchant(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-secondary">Log Negative Refund</button>
      </form>

      <form onSubmit={handleSaveCapCheckIn} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="cap-card">Cap Check-In Card</label>
          <select id="cap-card" value={capCardId} onChange={(e) => setCapCardId(e.target.value)}>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>{c.nickname}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="cap-group">Cap Group</label>
          <input
            id="cap-group"
            type="text"
            value={capGroup}
            onChange={(e) => setCapGroup(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="cap-period">Cap Period</label>
          <select id="cap-period" value={capPeriod} onChange={(e) => setCapPeriod(e.target.value)}>
            <option value="statement_cycle">Statement Cycle</option>
            <option value="calendar_month">Calendar Month</option>
            <option value="quarter">Quarter</option>
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="cap-used-pts">Cap Used So Far (whole points)</label>
          <input
            id="cap-used-pts"
            type="number"
            step="0.01"
            min="0"
            value={capUsedPoints}
            onChange={(e) => setCapUsedPoints(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary">Save Cap Baseline</button>
      </form>

      {error && <div className="error-message" role="alert">{error}</div>}
      {status && <div className="success-message" role="status">{status}</div>}
    </section>
  )
}
