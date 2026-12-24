import { useState, useEffect, useCallback, type FormEvent, type CSSProperties } from 'react'
import type { CardRecord, EarnRule } from '../storage/types'
import { useStorage } from './useStorage'
import { validateNoFullPan } from '../storage/guardrail'

interface CardsScreenProps {
  onBack: () => void
}

function formatCurrency(amountMinor: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amountMinor / 100)
}

function getEarnRateDisplay(rule: EarnRule): string {
  switch (rule.earn.kind) {
    case 'pct_bps':
      return String(rule.earn.bps / 100) + '%'
    case 'per_block':
      return String(rule.earn.units_per_block) + ' pts per ' + String(rule.earn.block_minor / 100)
    case 'flat_per_txn':
      return String(rule.earn.units_scaled) + ' pts/txn'
    case 'slab':
      return 'Tiered'
    case 'multiplier_on_base':
      return String(rule.earn.factor_bps / 10000) + 'x'
    case 'fixed_cashback':
      return '₹' + String(rule.earn.cashback_minor / 100)
    default:
      return 'N/A'
  }
}

function getCategoryDisplay(categories: string[] | undefined): string {
  return categories?.join(', ') || 'All'
}

function getBrandColor(network: string): string {
  const colors: Record<string, string> = {
    visa: '#1A1F71',
    mastercard: '#EB001B',
    'american express': '#006FCF',
    rupay: '#E60012',
    'diners club': '#0056A3',
    discover: '#FF6000',
    jcb: '#E31837',
    unionpay: '#E60012',
    custom: '#4B5563',
  }
  return colors[network.toLowerCase()] || '#4B5563'
}

export function CardsScreen({ onBack }: CardsScreenProps) {
  const { vaultHandle, getCards, getEarnRules, addCard, removeCard, isLoading } = useStorage()
  const [cards, setCards] = useState<CardRecord[]>([])
  const [rules, setRules] = useState<EarnRule[]>([])
  const [showAddForm, setShowAddForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  const [formData, setFormData] = useState<{
    nickname: string
    issuer: string
    programId: string
    last4: string
    annualFee: string
    statementDay: string
    dueMode: CardRecord['dueMode']
    dueValue: string
    limitGroupId: string
    currency: string
  }>({
    nickname: '',
    issuer: 'Visa',
    programId: 'cashback',
    last4: '',
    annualFee: '0',
    statementDay: '0',
    dueMode: 'days_after_statement' as CardRecord['dueMode'],
    dueValue: '0',
    limitGroupId: 'default',
    currency: 'INR',
  })

  const refreshData = useCallback(async () => {
    const [cardList, ruleList] = await Promise.all([getCards(), getEarnRules()])
    setCards(cardList)
    setRules(ruleList)
  }, [getCards, getEarnRules])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  const handleAddCard = async (e: FormEvent) => {
    e.preventDefault()
    if (!vaultHandle) return

    setError(null)
    setSuccess(null)

    const trimmedNickname = formData.nickname.trim()
    if (!trimmedNickname) {
      setError('Card nickname is required')
      return
    }

    const strippedDigits = formData.last4.replace(/\s+/g, '')
    const panGuard = validateNoFullPan(trimmedNickname + ' ' + strippedDigits)
    if (!panGuard.valid) {
      setError('Full card numbers are never accepted. Enter at most the last 4 digits.')
      return
    }

    if (strippedDigits.length > 0 && !/^[0-9]{4}$/.test(strippedDigits)) {
      setError('Last 4 digits must be empty or exactly 4 digits (0-9).')
      return
    }

    const annualFeeMajor = Number(formData.annualFee || '0')
    const annualFeeMinor =
      Number.isFinite(annualFeeMajor) && annualFeeMajor >= 0 ? Math.round(annualFeeMajor * 100) : 0

    const newCard: Omit<CardRecord, 'id'> = {
      nickname: trimmedNickname,
      issuer: formData.issuer,
      programId: formData.programId,
      status: 'active',
      statementDay: formData.statementDay.trim() === '' ? 0 : Math.min(31, Math.max(0, parseInt(formData.statementDay, 10) || 0)),
      dueMode: formData.dueMode as CardRecord['dueMode'],
      dueValue: formData.dueValue.trim() === '' ? 0 : Math.min(60, Math.max(0, parseInt(formData.dueValue, 10) || 0)),
      annualFeeMinor,
      limitGroupId: formData.limitGroupId.trim() || 'default',
      currency: formData.currency,
    }

    const addOpts = strippedDigits.length === 4 ? { last4: strippedDigits } : undefined
    const result = await addCard(newCard, addOpts)
    if (result) {
      setSuccess('Card added successfully')
      setShowAddForm(false)
      setFormData({
        nickname: '',
        issuer: 'Visa',
        programId: 'cashback',
        last4: '',
        annualFee: '0',
        statementDay: '0',
        dueMode: 'days_after_statement' as CardRecord['dueMode'],
        dueValue: '0',
        limitGroupId: 'default',
        currency: 'INR',
      })
      await refreshData()
    } else {
      setError('Failed to add card')
    }
  }

  const handleRemoveCard = async (cardId: string) => {
    const result = await removeCard(cardId)
    if (result) {
      setSuccess('Card removed')
      await refreshData()
    } else {
      setError('Failed to remove card')
    }
  }

  return (
    <div className="screen cards-screen">
      <header className="screen-header">
        <button className="btn btn-ghost btn-icon" onClick={onBack} aria-label="Back">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </button>
        <h1>Cards</h1>
        <div className="header-right">
          {!showAddForm && (
            <button className="btn btn-primary" onClick={() => setShowAddForm(true)} disabled={isLoading}>
              Add Card
            </button>
          )}
        </div>
      </header>

      <main className="screen-content">
        {error && (
          <div className="error-message" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="success-message" role="status">
            {success}
          </div>
        )}

        {!showAddForm ? (
          <>
            {cards.length === 0 ? (
              <div className="empty-state">
                <p>No cards yet</p>
                <button className="btn btn-primary" onClick={() => setShowAddForm(true)}>
                  Add Your First Card
                </button>
              </div>
            ) : (
              <ul className="card-list" role="list">
                {cards.map((card) => {
                  const cardRules = rules.filter((r) => r.card_id === card.id)
                  const displayLast4 = card.id.slice(-4)
                  return (
                    <li key={card.id} className="card-item detailed">
                      <div className="card-info">
                        <div
                          className="card-brand"
                          style={{ '--brand-color': getBrandColor(card.issuer) } as CSSProperties}
                        >
                          {card.issuer.toUpperCase()}
                        </div>
                        <div className="card-details">
                          <span className="card-name">{card.nickname}</span>
                          <span className="card-meta">
                            •••• {displayLast4} · Fee {formatCurrency(card.annualFeeMinor)}
                          </span>
                          {cardRules.length > 0 && (
                            <ul className="rule-pills">
                              {cardRules.map((r) => (
                                <li key={r.id}>
                                  {getEarnRateDisplay(r)} on {getCategoryDisplay(r.match.categories)}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleRemoveCard(card.id)}
                        disabled={isLoading}
                      >
                        Remove
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        ) : (
          <form onSubmit={handleAddCard} className="card-form" noValidate>
            <div className="form-field">
              <label htmlFor="card-nickname">Card Nickname</label>
              <input
                id="card-nickname"
                type="text"
                value={formData.nickname}
                onChange={(e) => setFormData({ ...formData, nickname: e.target.value })}
                placeholder="e.g., SBI Cashback"
                required
                autoComplete="off"
              />
            </div>

            <div className="form-field">
              <label htmlFor="card-last4">Last 4 Digits (optional)</label>
              <input
                id="card-last4"
                type="text"
                value={formData.last4}
                onChange={(e) => setFormData({ ...formData, last4: e.target.value })}
                placeholder="4242"
                autoComplete="off"
                inputMode="numeric"
                maxLength={19}
              />
              <p className="field-hint">Never enter a full card number. Optional 4 digits only.</p>
            </div>

            <div className="form-field">
              <label htmlFor="card-issuer">Issuer / Network</label>
              <select
                id="card-issuer"
                value={formData.issuer}
                onChange={(e) => setFormData({ ...formData, issuer: e.target.value })}
              >
                <option value="Visa">Visa</option>
                <option value="Mastercard">Mastercard</option>
                <option value="American Express">American Express</option>
                <option value="RuPay">RuPay</option>
                <option value="Diners Club">Diners Club</option>
                <option value="Custom">Custom / Other</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="card-annual-fee">Annual Fee (₹)</label>
              <input
                id="card-annual-fee"
                type="number"
                step="1"
                min="0"
                value={formData.annualFee}
                onChange={(e) => setFormData({ ...formData, annualFee: e.target.value })}
                placeholder="0"
                inputMode="numeric"
              />
            </div>

            <div className="form-field">
              <label htmlFor="card-statement-day">Statement Day (0-31, 0 = unset)</label>
              <input
                id="card-statement-day"
                type="number"
                min="0"
                max="31"
                value={formData.statementDay}
                onChange={(e) => setFormData({ ...formData, statementDay: e.target.value })}
                placeholder="0"
                inputMode="numeric"
              />
            </div>

            <div className="form-field">
              <label htmlFor="card-due-mode">Due Date Mode</label>
              <select
                id="card-due-mode"
                value={formData.dueMode}
                onChange={(e) => setFormData({ ...formData, dueMode: e.target.value as CardRecord['dueMode'] })}
              >
                <option value="days_after_statement">Days after statement</option>
                <option value="fixed_day">Fixed day of month</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="card-due-value">Due Value (0-60)</label>
              <input
                id="card-due-value"
                type="number"
                min="0"
                max="60"
                value={formData.dueValue}
                onChange={(e) => setFormData({ ...formData, dueValue: e.target.value })}
                placeholder="0"
                inputMode="numeric"
              />
            </div>

            <div className="form-field">
              <label htmlFor="card-limit-group">Limit Group</label>
              <input
                id="card-limit-group"
                type="text"
                value={formData.limitGroupId}
                onChange={(e) => setFormData({ ...formData, limitGroupId: e.target.value })}
                placeholder="default"
              />
            </div>

            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setShowAddForm(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={isLoading}>
                {isLoading ? 'Adding...' : 'Add Card'}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  )
}
