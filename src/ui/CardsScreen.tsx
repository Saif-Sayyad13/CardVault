import { useState, useEffect, useCallback, type FormEvent } from 'react'
import type { CardRecord, EarnRule, DueMode } from '../storage/types'
import { useStorage } from './useStorage'
import { isValidPan, detectCardBrand } from '../storage/guardrail'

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
      return `${rule.earn.bps / 100}%`
    case 'per_block':
      return `${rule.earn.units_per_block} pts per ${rule.earn.block_minor / 100}`
    case 'flat_per_txn':
      return `${rule.earn.units_scaled} pts/txn`
    case 'slab':
      return 'Tiered'
    case 'multiplier_on_base':
      return `${rule.earn.factor_bps / 10000}x`
    case 'fixed_cashback':
      return `₹${rule.earn.cashback_minor / 100}`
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
    amex: '#006FCF',
    rupay: '#E60012',
    diners: '#0056A3',
    discover: '#FF6000',
    jcb: '#E31837',
    unionpay: '#E60012',
    unknown: '#666',
  }
  return colors[network.toLowerCase()] || '#666'
}

export function CardsScreen({ onBack }: CardsScreenProps) {
  const { vaultHandle, getCards, getEarnRules, addCard, removeCard, isLoading } = useStorage()
  const [cards, setCards] = useState<CardRecord[]>([])
  const [rules, setRules] = useState<EarnRule[]>([])
  const [showAddForm, setShowAddForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  // Form state for adding a card
  const [formData, setFormData] = useState({
    nickname: '',
    issuer: 'Custom',
    programId: 'custom',
    pan: '',
    annualFee: '',
    statementDay: 1,
    dueMode: 'day_after_statement' as const,
    dueValue: 15,
    limitGroupId: 'default',
    currency: 'INR',
  })

  // Load cards and rules on mount
  useEffect(() => {
    const loadData = async () => {
      const [cardList, ruleList] = await Promise.all([getCards(), getEarnRules()])
      setCards(cardList)
      setRules(ruleList)
    }
    loadData()
  }, [getCards, getEarnRules])

  const refreshData = useCallback(async () => {
    const [cardList, ruleList] = await Promise.all([getCards(), getEarnRules()])
    setCards(cardList)
    setRules(ruleList)
  }, [getCards, getEarnRules])

  const handleAddCard = async (e: FormEvent) => {
    e.preventDefault()
    if (!vaultHandle) return

    setError(null)
    setSuccess(null)

    if (!isValidPan(formData.pan)) {
      setError('Invalid card number (failed Luhn check)')
      return
    }

    const detectedBrand = detectCardBrand(formData.pan)

    const newCard: Omit<CardRecord, 'id'> = {
      nickname: formData.nickname,
      issuer: detectedBrand || formData.issuer,
      programId: formData.programId,
      status: 'active',
      statementDay: formData.statementDay,
      dueMode: formData.dueMode as DueMode,
      dueValue: formData.dueValue,
      annualFeeMinor: formData.annualFee ? Math.round(parseFloat(formData.annualFee) * 100) : 0,
      limitGroupId: formData.limitGroupId,
      currency: formData.currency,
    }

    const result = await addCard(newCard)
    if (result) {
      setSuccess('Card added successfully')
      setShowAddForm(false)
      setFormData({
        nickname: '',
        issuer: 'Custom',
        programId: 'custom',
        pan: '',
        annualFee: '',
        statementDay: 1,
        dueMode: 'day_after_statement',
        dueValue: 15,
        limitGroupId: 'default',
        currency: 'INR',
      })
      await refreshData()
    } else {
      setError('Failed to add card')
    }
  }

  const handleRemoveCard = async (cardId: string) => {
    if (!confirm('Remove this card?')) return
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
          <button className="btn btn-primary" onClick={() => setShowAddForm(true)} disabled={isLoading}>
            Add Card
          </button>
        </div>
      </header>

      <main className="screen-content">
        {error && <div className="error-message" role="alert">{error}</div>}
        {success && <div className="success-message" role="status">{success}</div>}

        {!showAddForm && (
          <>
            {cards.length === 0 ? (
              <div className="empty-state">
                <svg className="empty-icon" width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="M2 8h20M10 12h10M10 16h6" />
                </svg>
                <p>No cards yet</p>
                <button className="btn btn-primary" onClick={() => setShowAddForm(true)}>
                  Add Your First Card
                </button>
              </div>
            ) : (
              <ul className="card-list" role="list">
                {cards.map((card) => {
                  const cardRules = rules.filter((r) => r.card_id === card.id)
                  return (
                    <li key={card.id} className="card-item detailed">
                      <div className="card-info">
                        <div className="card-brand" style={{ '--brand-color': getBrandColor(card.issuer) } as React.CSSProperties}>
                          {card.issuer.toUpperCase()}
                        </div>
                        <div className="card-details">
                          <span className="card-name">{card.nickname}</span>
                          <span className="card-meta">•••• {card.id.slice(-4)}</span>
                        </div>
                      </div>
                      <div className="card-earn-rules">
                        {cardRules.map((rule, i) => (
                          <span key={i} className="earn-badge">
                            {getEarnRateDisplay(rule)} on {getCategoryDisplay(rule.match.categories)}
                            {rule.cap && ` (cap: ${rule.cap.period} ${formatCurrency(rule.cap.limit_minor || rule.cap.limit_scaled || 0)})`}
                          </span>
                        ))}
                        {cardRules.length === 0 && (
                          <span className="earn-badge" style={{ background: 'var(--code-bg)', color: 'var(--muted)' }}>
                            No earn rules
                          </span>
                        )}
                      </div>
                      <div className="card-actions">
                        <button
                          className="btn btn-ghost btn-sm btn-danger"
                          onClick={() => handleRemoveCard(card.id)}
                          disabled={isLoading}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}

        {showAddForm && (
          <form onSubmit={handleAddCard} className="add-card-form" noValidate>
            <h2>Add New Card</h2>

            <div className="form-field">
              <label htmlFor="card-nickname">Card Nickname</label>
              <input
                id="card-nickname"
                type="text"
                value={formData.nickname}
                onChange={(e) => setFormData({ ...formData, nickname: e.target.value })}
                placeholder="e.g., HDFC Millennia"
                required
                autoComplete="off"
              />
            </div>

            <div className="form-field">
              <label htmlFor="card-pan">Card Number (PAN)</label>
              <input
                id="card-pan"
                type="text"
                value={formData.pan}
                onChange={(e) => setFormData({ ...formData, pan: e.target.value })}
                placeholder="4242 4242 4242 4242"
                required
                autoComplete="cc-number"
                inputMode="numeric"
                maxLength={19}
              />
              <p className="field-hint">Only last 4 digits stored. Full PAN validated via Luhn then discarded.</p>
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
                <option value="Discover">Discover</option>
                <option value="JCB">JCB</option>
                <option value="UnionPay">UnionPay</option>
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
              <label htmlFor="card-statement-day">Statement Day</label>
              <input
                id="card-statement-day"
                type="number"
                min="1"
                max="28"
                value={formData.statementDay}
                onChange={(e) => setFormData({ ...formData, statementDay: parseInt(e.target.value, 10) })}
                inputMode="numeric"
              />
            </div>

            <div className="form-field">
              <label htmlFor="card-due-mode">Due Date Mode</label>
              <select
                id="card-due-mode"
                value={formData.dueMode}
                onChange={(e) => setFormData({ ...formData, dueMode: e.target.value as any })}
              >
                <option value="day_after_statement">Days after statement</option>
                <option value="fixed_day">Fixed day of month</option>
                <option value="percent_of_limit">Percent of limit</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="card-due-value">Due Value</label>
              <input
                id="card-due-value"
                type="number"
                min="1"
                max="31"
                value={formData.dueValue}
                onChange={(e) => setFormData({ ...formData, dueValue: parseInt(e.target.value, 10) })}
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