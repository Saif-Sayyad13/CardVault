import { useState, useCallback, useEffect, type FormEvent } from 'react'
import type { Recommendation, Skipped, SplitPlan } from '../domain/types'
import { useStorage } from './useStorage'

interface RecommendScreenProps {
  onBack: () => void
  privacyMode?: boolean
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

function formatCurrency(amountMinor: number, privacyMode = false, currency = 'INR'): string {
  if (privacyMode) return '₹••••'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100)
}

function localTodayIso(): string {
  const now = new Date()
  const y = String(now.getFullYear())
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return y + '-' + m + '-' + d
}

export function RecommendScreen({ onBack, privacyMode = false }: RecommendScreenProps) {
  const { vaultHandle, getRecommendation, getEarnRules, logTransaction, isLoading } = useStorage()
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(() => {
    try {
      return sessionStorage.getItem('cardvault_last_category') || 'groceries'
    } catch {
      return 'groceries'
    }
  })
  const [channel, setChannel] = useState<'pos' | 'online'>('pos')
  const [merchant, setMerchant] = useState('')
  const [amountMinorQueried, setAmountMinorQueried] = useState(0)
  const [ranked, setRanked] = useState<Recommendation[]>([])
  const [splitPlan, setSplitPlan] = useState<SplitPlan | null>(null)
  const [skipped, setSkipped] = useState<Skipped[]>([])
  const [showTrace, setShowTrace] = useState(false)
  const [loggedMsg, setLoggedMsg] = useState<string | null>(null)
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

  const selectCategory = (cat: string) => {
    setCategory(cat)
    try {
      sessionStorage.setItem('cardvault_last_category', cat)
    } catch {
      // ignore storage errors
    }
  }

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (!vaultHandle || !amount || !category) return

      setError(null)
      setLoggedMsg(null)
      const parsed = parseFloat(amount)
      const amountMinor = Math.round(parsed * 100)
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        setError('Enter a valid positive amount')
        return
      }
      const result = await getRecommendation(amountMinor, category)
      if (!result || result.ranked.length === 0) {
        setError('No active cards eligible for this purchase. Add an active card first.')
        return
      }
      setAmountMinorQueried(amountMinor)
      setRanked(result.ranked as unknown as Recommendation[])
      setSplitPlan(result.split ?? null)
      setSkipped(result.skipped)
      setShowTrace(false)
    },
    [vaultHandle, amount, category, getRecommendation]
  )

  const handleLogSpend = async (pick: Recommendation) => {
    setError(null)
    const ok = await logTransaction({
      cardId: pick.cardId,
      date: localTodayIso(),
      amountMinor: amountMinorQueried,
      category,
      merchantKey: merchant.trim() ? merchant.trim() : null,
      channel,
      region: 'domestic',
    })
    if (ok) {
      setLoggedMsg('Logged spend on ' + pick.nickname + ' (' + localTodayIso() + ').')
    } else {
      setError('Could not log transaction (check merchant text for restricted digit sequences).')
    }
  }

  const handleNewRecommendation = () => {
    setRanked([])
    setSplitPlan(null)
    setSkipped([])
    setLoggedMsg(null)
    setAmount('')
    setMerchant('')
  }

  const topPick = ranked[0] ?? null
  const isValid = amount.length > 0 && category.length > 0 && parseFloat(amount) > 0

  return (
    <div className="screen recommend-screen">
      <header className="screen-header">
        <button className="btn btn-ghost btn-icon" onClick={onBack} aria-label="Back">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </button>
        <h1>Which Card</h1>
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
              <div className="chip-row" role="group" aria-label="Quick category chips">
                {categories.slice(0, 7).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={category === cat ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
                    onClick={() => selectCategory(cat)}
                  >
                    {cat.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
              <select
                id="category"
                value={category}
                onChange={(e) => selectCategory(e.target.value)}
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

            <div className="mode-toggle" role="group" aria-label="Channel">
              <button
                type="button"
                className={channel === 'pos' ? 'active' : ''}
                onClick={() => setChannel('pos')}
              >
                Offline
              </button>
              <button
                type="button"
                className={channel === 'online' ? 'active' : ''}
                onClick={() => setChannel('online')}
              >
                Online
              </button>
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
            {splitPlan && splitPlan.parts.length > 1 && (
              <div className="split-banner" role="status">
                <strong>Split-spend opportunity:</strong> Save an extra{' '}
                {formatCurrency(splitPlan.gainVersusBestSingleMinor, privacyMode)} across{' '}
                {splitPlan.parts.length} cards.
              </div>
            )}

            <article className="recommended-card">
              <div className="recommend-badge">Recommended</div>
              <div className="card-main">
                <div className="card-header">
                  <span className="card-name">{topPick.nickname || topPick.cardId}</span>
                  <span className="card-network">
                    •••• {privacyMode ? '••••' : topPick.cardId.slice(-4)} · Pay by {topPick.payBy}
                  </span>
                </div>
                <div className="card-earn">
                  <span className="earn-rate">
                    {amountMinorQueried > 0 && topPick.rewardValueMinor > 0
                      ? ((topPick.rewardValueMinor / amountMinorQueried) * 100).toFixed(1) + '%'
                      : '0%'}
                  </span>
                  <span className="earn-amount">
                    +{formatCurrency(topPick.rewardValueMinor, privacyMode)}
                  </span>
                </div>
              </div>

              <p className="reasoning">
                {topPick.warnings.length > 0
                  ? topPick.warnings.join('; ')
                  : 'Best net value (' +
                    formatCurrency(topPick.netValueMinor, privacyMode) +
                    ') · Float: ' +
                    String(topPick.floatDays) +
                    'd · Confidence: ' +
                    topPick.confidence}
              </p>

              <div className="util-meter">
                <span>
                  Utilization: {(topPick.utilizationBeforeBps / 100).toFixed(1)}% →{' '}
                  {(topPick.utilizationAfterBps / 100).toFixed(1)}%
                  {topPick.utilizationAfterBps >= 8000
                    ? ' (Hard 80% threshold)'
                    : topPick.utilizationAfterBps >= 3000
                      ? ' (Soft 30% threshold)'
                      : ''}
                </span>
              </div>

              {topPick.capsAfter.length > 0 && (
                <ul className="cap-meters">
                  {topPick.capsAfter.map((cap) => (
                    <li key={cap.group + '-' + cap.period}>
                      {cap.group} ({cap.period}): {cap.used} / {cap.limit} {cap.unit}
                    </li>
                  ))}
                </ul>
              )}

              <div className="actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleLogSpend(topPick)}
                  disabled={isLoading}
                >
                  Log this spend
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowTrace((prev) => !prev)}
                >
                  {showTrace ? 'Hide rule trace' : 'Show rule trace'}
                </button>
              </div>

              {loggedMsg && (
                <p className="success-message" role="status">
                  {loggedMsg}
                </p>
              )}
              {error && (
                <p className="error-message" role="alert">
                  {error}
                </p>
              )}

              {showTrace && (
                <pre className="rule-trace">{JSON.stringify(topPick.trace, null, 2)}</pre>
              )}
            </article>

            {skipped.length > 0 && (
              <section className="section">
                <h2>Skipped Cards</h2>
                <ul className="skipped-list">
                  {skipped.map((s) => (
                    <li key={s.cardId}>
                      {s.nickname}: {s.reason}
                    </li>
                  ))}
                </ul>
              </section>
            )}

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
