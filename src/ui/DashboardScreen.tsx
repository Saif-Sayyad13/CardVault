import { DashboardPlannerPanel } from './DashboardPlannerPanel'
import { useEffect, useState, useCallback, useMemo } from 'react'
import type { CardRecord, Snapshot } from '../storage/types'
import * as MatrixModule from '../domain/matrix'
import { useStorage } from './useStorage'

interface DashboardScreenProps {
  onNavigate: (screen: 'recommend' | 'cards' | 'radar' | 'points' | 'wallet') => void
  onLock: () => void
  vaultName: string | null
  privacyMode?: boolean
}

const MATRIX_CATEGORIES = ['groceries', 'dining', 'online_shopping', 'travel', 'utilities']
const MATRIX_TICKETS_MINOR = [100000, 500000, 2000000]

type MatrixFn = (
  s: Snapshot,
  categories: string[],
  opts: Record<string, unknown>
) => unknown

function localTodayIso(): string {
  const now = new Date()
  const y = String(now.getFullYear())
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return y + '-' + m + '-' + d
}

function formatMinor(minor: number, privacyMode: boolean): string {
  if (privacyMode) return '₹•••'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(minor / 100))
}

export function DashboardScreen({
  onNavigate,
  onLock,
  vaultName,
  privacyMode = false,
}: DashboardScreenProps) {
  const { vaultHandle, getSnapshot, getCards, lockVault, isLoading } = useStorage()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [cards, setCards] = useState<CardRecord[]>([])
  const [ticketMinor, setTicketMinor] = useState<number>(100000)

  const loadData = useCallback(async () => {
    if (!vaultHandle) return
    const [snap, cardList] = await Promise.all([getSnapshot(), getCards()])
    setSnapshot(snap)
    setCards(cardList)
  }, [vaultHandle, getSnapshot, getCards])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const matrixRows = useMemo(() => {
    if (!snapshot || cards.length === 0) return null
    const candidate = Object.values(MatrixModule).find((v) => typeof v === 'function')
    if (!candidate) return null
    try {
      const fn = candidate as unknown as MatrixFn
      return fn(snapshot, MATRIX_CATEGORIES, {
        asOf: localTodayIso(),
        valuationMode: 'typical',
        utilSoftBps: 3000,
        utilHardBps: 8000,
        minSplitGainMinor: 2000,
        payByBufferDays: 2,
        opportunityRateBps: 0,
        utilPenaltyBps: 50,
        capDataAgeDays: 0,
      })
    } catch {
      return null
    }
  }, [snapshot, cards.length])

  const getCellValue = (category: string, cardId: string): number => {
    if (Array.isArray(matrixRows)) {
      for (const entry of matrixRows as Array<Record<string, unknown>>) {
        if (entry.category !== category) continue
        if (entry.ticketMinor !== undefined && entry.ticketMinor !== ticketMinor) continue
        if (Array.isArray(entry.top)) {
          const match = (entry.top as Array<Record<string, unknown>>).find(
            (r) => r.cardId === cardId
          )
          if (match && typeof match.netValueMinor === 'number') {
            return match.netValueMinor
          }
        }
      }
    }
    const rules = (snapshot?.rules ?? []).filter((r) => r.card_id === cardId)
    let bestBps = 0
    for (const rule of rules) {
      const cats = rule.match.categories ?? []
      if (!cats.includes('any') && !cats.includes(category)) continue
      if (rule.earn.kind === 'pct_bps' && rule.earn.bps > bestBps) {
        bestBps = rule.earn.bps
      }
    }
    return Math.floor((ticketMinor * bestBps) / 10000)
  }

  const handleLock = async () => {
    await lockVault()
    onLock()
  }

  const totalCards = cards.length
  const totalTransactions = snapshot?.transactions.length ?? 0
  const highUtilGroups = (snapshot?.limitGroups ?? []).filter((g) => {
    const spent = (snapshot?.transactions ?? [])
      .filter((t) => {
        const card = cards.find((c) => c.id === t.cardId)
        return card?.limitGroupId === g.id
      })
      .reduce((acc, t) => acc + t.amountMinor, 0)
    return g.limitMinor > 0 && spent * 10000 >= g.limitMinor * 3000
  })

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

        {highUtilGroups.length > 0 && (
          <section className="section" aria-label="Attention feed">
            <h2>Attention</h2>
            <ul className="card-list">
              {highUtilGroups.map((g) => (
                <li key={g.id} className="card-item">
                  <span>
                    {g.issuer} shared limit ({g.id}) is at or above the 30% soft utilization guide.
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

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
                  .filter((t) => {
                    const c = cards.find((item) => item.id === t.cardId)
                    return c?.limitGroupId === card.limitGroupId
                  })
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
                        {card.issuer} •••• {privacyMode ? '••••' : card.id.slice(-4)} · Shared util{' '}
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
                    className={
                      ticketMinor === amt ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'
                    }
                    onClick={() => setTicketMinor(amt)}
                  >
                    {formatMinor(amt, false)}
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
                    {cards.map((c) => (
                      <td key={c.id}>{formatMinor(getCellValue(cat, c.id), privacyMode)}</td>
                    ))}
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
              <DashboardPlannerPanel />
      </main>
    </div>
  )
}
