import { useState, useCallback, useEffect, type FormEvent } from 'react'
import type { Recommendation } from '../domain/types'
import { useStorage } from './useStorage'

interface RecommendScreenProps {
  onBack: () => void
}

const DEFAULT_CATEGORIES = [
  'groceries',
  'dining',
  'online_shopping',
  'travel',
  'utilities',
  'fuel',
  'other',
]

function formatCurrency(amountMinor: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100)
}

export function RecommendScreen({ onBack }: RecommendScreenProps) {
  const { vaultHandle, getRecommendation, getEarnRules, isLoading } = useStorage()
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('')
  const [merchant, setMerchant] = useState('')
  const [amountMinorQueried, setAmountMinorQueried] = useState(0)
  const [topPick, setTopPick] = useState<Recommendation | null>(null)
  const [categories, setCategories] = useState<string[]>(DEFAULT_CATEGORIES)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const loadCategories = async () => {
      const rules = await getEarnRules()
      const cats = new Set<string>(DEFAULT_CATEGORIES)
      rules.forEach((rule) => {
        rule.match.categories?.forEach((c) => {
          if (c !== 'any') cats.add(c)
        })
      })
      setCategories(Array.from(cats).sort())
    }
    void loadCategories()
  }, [getEarnRules])

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (!vaultHandle || !amount || !category) return

      setError(null)
      const amountMinor = Math.round(parseFloat(amount) * 100)
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        setError('Enter a valid positive amount')
        return
      }
      const result = await getRecommendation(amountMinor, category)
      const best = result?.ranked[0] ?? null
      if (!best) {
        setError('No active cards eligible for this purchase. Add an active card first.')
        return
      }
      setAmountMinorQueried(amountMinor)
      setTopPick(best as Recommendation)
    },
    [vaultHandle, amount, category, getRecommendation]
  )

  const handleNewRecommendation = () => {
    setTopPick(null)
    setAmount('')
    setMerchant('')
  }

  const isValid = amount.length > 0 && category.length > 0 && parseFloat(amount) > 0

  return (
    <div className="screen recommend-screen">
      <header className="screen-header">
        <button className="btn btn-ghost btn-icon" onClick={onBack} aria-label="Back">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </button>
        <h1>Recommendation</h1>
      </header>

      <main className="screen-content">
        {!topPick ? (
          <form onSubmit={handleSubmit} className="recommend-form" noValidate>
            <div className="form-field">
              <label htmlFor="amount">Purchase Amount</label>
              <div className="input-with-prefix">
                <span className="currency-symbol">₹</span>
                <input
                  id="amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  required
                  disabled={isLoading}
                  inputMode="decimal"
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="category">Category</label>
              <select
                id="category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
                disabled={isLoading}
              >
                <option value="">Select category</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat.charAt(0).toUpperCase() + cat.slice(1).replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="merchant">Merchant (optional)</label>
              <input
                id="merchant"
                type="text"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="e.g., Amazon, Swiggy, Local Store"
                disabled={isLoading}
              />
            </div>

            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-block btn-lg"
              disabled={isLoading || !isValid}
            >
              {isLoading ? 'Analyzing...' : 'Get Best Card'}
            </button>
          </form>
        ) : (
          <div className="recommendation-result">
            <article className="recommended-card">
              <div className="recommend-badge">Recommended</div>
              <div className="card-main">
                <div className="card-header">
                  <span className="card-name">{topPick.nickname || topPick.cardId}</span>
                  <span className="card-network">
                    •••• {topPick.cardId.slice(-4)} · Pay by {topPick.payBy}
                  </span>
                </div>
                <div className="card-earn">
                  <span className="earn-rate">
                    {amountMinorQueried > 0 && topPick.rewardValueMinor > 0
                      ? ((topPick.rewardValueMinor / amountMinorQueried) * 100).toFixed(1) + '%'
                      : '0%'}
                  </span>
                  <span className="earn-amount">+{formatCurrency(topPick.rewardValueMinor)}</span>
                </div>
              </div>
              <p className="reasoning">
                {topPick.warnings.length > 0
                  ? topPick.warnings.join('; ')
                  : 'Best net value (' +
                    formatCurrency(topPick.netValueMinor) +
                    ') · Confidence: ' +
                    topPick.confidence}
              </p>
            </article>

            <div className="actions">
              <button className="btn btn-secondary btn-block" onClick={handleNewRecommendation}>
                New Recommendation
              </button>
              <button className="btn btn-primary btn-block" onClick={onBack}>
                Back to Dashboard
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
