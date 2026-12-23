import { useEffect, useState, useCallback } from 'react'
import type { CardRecord, Snapshot } from '../storage/types'
import { useStorage } from './useStorage'
import { maskPan } from '../storage/guardrail'

interface DashboardScreenProps {
  onNavigate: (screen: 'recommend' | 'cards') => void
  onLock: () => void
  vaultName: string | null
}

export function DashboardScreen({ onNavigate, onLock, vaultName }: DashboardScreenProps) {
  const { vaultHandle, getSnapshot, getCards, lockVault, isLoading } = useStorage()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [cards, setCards] = useState<CardRecord[]>([])

  const loadData = useCallback(async () => {
    if (!vaultHandle) return
    const [snap, cardList] = await Promise.all([getSnapshot(), getCards()])
    setSnapshot(snap)
    setCards(cardList)
  }, [vaultHandle, getSnapshot, getCards])

  useEffect(() => {
    loadData()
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
              {cards.slice(0, 5).map((card) => (
                <li key={card.id} className="card-item">
                  <div className="card-info">
                    <span className="card-name">{card.nickname}</span>
                    <span className="card-details">
                      {card.issuer} •••• {maskPan(card.id.slice(-4))}
                    </span>
                  </div>
                  <span className="card-meta">{card.currency}</span>
                </li>
              ))}
              {cards.length > 5 && (
                <li className="card-item more">
                  <button className="btn btn-link" onClick={() => onNavigate('cards')}>
                    +{cards.length - 5} more cards
                  </button>
                </li>
              )}
            </ul>
          )}
        </section>

        <div className="actions">
          <button className="btn btn-primary btn-block btn-lg" onClick={() => onNavigate('recommend')}>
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