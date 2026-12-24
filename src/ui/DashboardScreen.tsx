import { useEffect, useState, useCallback } from 'react'
import type { CardRecord, EarnRule, Snapshot } from '../storage/types'
import { useStorage } from './useStorage'

interface DashboardScreenProps {
  onNavigate: (screen: 'recommend' | 'cards' | 'radar' | 'points' | 'wallet') => void
  onLock: () => void
  vaultName: string | null
  privacyMode?: boolean
}

const MATRIX_CATEGORIES = ['groceries', 'dining', 'online_shopping', 'travel', 'utilities']
const MATRIX_TICKETS_MINOR = [100000, 500000, 2000000]

function estimateRewardMinor(cardRules: EarnRule[], category: string, amountMinor: number): number {
  let bestBps = 0
  for (const rule of cardRules) {
    const cats = rule.match.categories ?? []
    if (!cats.includes('any') && !cats.includes(category)) continue
    if (rule.earn.kind === 'pct_bps' && rule.earn.bps > bestBps) {
      bestBps = rule.earn.bps
    }
  }
  return Math.floor((amountMinor * bestBps) / 10000)
}

function formatMinor(minor: number, privacyMode: boolean): string {
  if (privacyMode) return '₹•••'
  return '₹' + String(Math.round(minor / 100))
}

export function DashboardScreen({
  onNavigate,
  onLock,
  vaultName,
  privacyMode = false,
}: DashboardScreenProps) {
  const { vaultHandle, getSnapshot, getCards, getEarnRules, lockVault, isLoading } = useStorage()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [cards, setCards] = useState<CardRecord[]>([])
  const [rules, setRules] = useState<EarnRule[]>([])
  const [ticketMinor, setTicketMinor] = useState<number>(100000)

  const loadData = useCallback(async () => {
    if (!vaultHandle) return
    const [snap, cardList, ruleList] = await Promise.all([
      getSnapshot(),
      getCards(),
      getEarnRules(),
    ])
    setSnapshot(snap)
    setCards(cardList)
    setRules(ruleList)
  }, [vaultHandle, getSnapshot, getCards, getEarnRules])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleLock = async () => {
    await lockVault()
    onLock()
  }

  const totalCards = cards.length
  const totalTransactions = snapshot?.transactions.length ?? 0

  return (
    <div className="screen dashboard-screen">
      <header className="screen-header">
        <div className="header-left">
          <h1>{vaultName || 'CardVault'}</h1>
        </div>
        <div className="header-right">
          <button className="btn btn-ghost" onClick={handleLock} disabled={isLoading}>
            Lock
          </button>
        </div>
      </header>

      <main className="screen-content">
        <section className="stats-grid" aria-label="Overview">
          <article className="stat-card">
            <span className="stat-value">{totalCards}</span>
            <span className="stat-label">Cards</span>
          </article>
          <article className="stat-card">
            <span className="stat-value">{totalTransactions}</span>
            <span className="stat-label">Transactions</span>
          </article>
        </section>

        <section className="section" aria-labelledby="cards-heading">
          <div className="section-header">
            <h2 id="cards-heading">Your Cards</h2>
            <button className="btn btn-secondary btn-sm" onClick={() => onNavigate('cards')}>
              Manage
            </button>
          </div>

          {cards.length === 0 ? (
            <div className="empty-state">
              <p>No cards added yet</p>
              <button className="btn btn-primary" onClick={() => onNavigate('cards')}>
                Add Your First Card
              </button>
            </div>
          ) : (
            <ul className="card-list" role="list">
              {cards.slice(0, 5).map((card) => {
                const group = snapshot?.limitGroups.find((g) => g.id === card.limitGroupId)
                const spentMinor = (snapshot?.transactions ?? [])
                  .filter((t) => t.cardId === card.id)
                  .reduce((sum, t) => sum + t.amountMinor, 0)
                const utilPct =
                  group && group.limitMinor > 0
                    ? Math.min(100, Math.round((spentMinor * 100) / group.limitMinor))
                    : 0
                return (
                  <li key={card.id} className="card-item">
                    <div className="card-info">
                      <span className="card-name">{card.nickname}</span>
                      <span className="card-details">
                        {card.issuer} •••• {privacyMode ? '••••' : card.id.slice(-4)} · Util{' '}
                        {privacyMode ? '••%' : String(utilPct) + '%'}
                      </span>
                    </div>
                    <span className="card-meta">{card.currency}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {cards.length > 0 && (
          <section className="section" aria-labelledby="matrix-heading">
            <div className="section-header">
              <h2 id="matrix-heading">Category-by-Card Matrix</h2>
              <div className="ticket-toggle" role="group" aria-label="Ticket size">
                {MATRIX_TICKETS_MINOR.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={ticketMinor === amt ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
                    onClick={() => setTicketMinor(amt)}
                  >
                    ₹{amt / 100}
                  </button>
                ))}
              </div>
            </div>
            <table className="matrix-table">
              <thead>
                <tr>
                  <th>Category</th>
                  {cards.map((c) => (
                    <th key={c.id}>{c.nickname}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX_CATEGORIES.map((cat) => (
                  <tr key={cat}>
                    <td>{cat.replace(/_/g, ' ')}</td>
                    {cards.map((c) => {
                      const cRules = rules.filter((r) => r.card_id === c.id)
                      const est = estimateRewardMinor(cRules, cat, ticketMinor)
                      return <td key={c.id}>{formatMinor(est, privacyMode)}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <div className="actions">
          <button
            className="btn btn-primary btn-block btn-lg"
            onClick={() => onNavigate('recommend')}
          >
            Get Recommendation
          </button>
          <button className="btn btn-secondary btn-block" onClick={() => onNavigate('cards')}>
            Manage Cards
          </button>
        </div>
      </main>
    </div>
  )
}
