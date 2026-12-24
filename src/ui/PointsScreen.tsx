import { useEffect, useState, useCallback, type FormEvent } from 'react'
import type { CardRecord, EarnRule, Snapshot } from '../storage/types'
import { workerRequest, persistVaultState } from '../storage/index'
import { useStorage } from './useStorage'

interface PointsScreenProps {
  privacyMode?: boolean
}

type ValuationMode = 'conservative' | 'typical' | 'optimistic'

interface LedgerEntry {
  id: string
  programId: string
  units: number
  expiresOn: string
  note: string
}

interface RedemptionOption {
  id: string
  programId: string
  label: string
  unitsCost: number
  valueMinor: number
  feeMinor: number
  verifiedDaysAgo: number
}

const DEFAULT_REDEMPTIONS: RedemptionOption[] = [
  {
    id: 'red-partner',
    programId: 'travel',
    label: 'Airline / Hotel Partner Transfer',
    unitsCost: 1000,
    valueMinor: 150000,
    feeMinor: 9900,
    verifiedDaysAgo: 20,
  },
  {
    id: 'red-statement',
    programId: 'cashback',
    label: 'Direct Statement Credit',
    unitsCost: 1000,
    valueMinor: 100000,
    feeMinor: 0,
    verifiedDaysAgo: 12,
  },
  {
    id: 'red-voucher',
    programId: 'rewards',
    label: 'Gift Voucher Catalog',
    unitsCost: 1000,
    valueMinor: 50000,
    feeMinor: 9900,
    verifiedDaysAgo: 110,
  },
]

function daysUntilIso(targetYmd: string): number {
  const now = new Date()
  const t1 = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const parts = targetYmd.split('-').map((v) => parseInt(v, 10))
  const t2 = Date.UTC(parts[0] ?? 2027, (parts[1] ?? 1) - 1, parts[2] ?? 1)
  return Math.round((t2 - t1) / 86400000)
}

export function PointsScreen({ privacyMode = false }: PointsScreenProps) {
  const { vaultHandle, getCards, getEarnRules, getSnapshot } = useStorage()
  const [mode, setMode] = useState<ValuationMode>('typical')
  const [cards, setCards] = useState<CardRecord[]>([])
  const [rules, setRules] = useState<EarnRule[]>([])
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [adjProgram, setAdjProgram] = useState('cashback')
  const [adjUnits, setAdjUnits] = useState('')
  const [adjExpiry, setAdjExpiry] = useState('2027-12-31')
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!vaultHandle) return
    const [c, r, s] = await Promise.all([getCards(), getEarnRules(), getSnapshot()])
    setCards(c)
    setRules(r)
    setSnapshot(s)

    const persisted: LedgerEntry[] = (s?.capAdjustments ?? [])
      .filter((adj) => adj.capKey.startsWith('pts:'))
      .map((adj, idx) => {
        const programId = adj.capKey.slice(4) || 'cashback'
        return {
          id: 'persisted-' + String(idx) + '-' + adj.periodStart,
          programId,
          units: Math.round(adj.usedScaled / 100),
          expiresOn: adj.periodStart,
          note: 'Saved ledger entry (' + adj.enteredOn + ')',
        }
      })
      .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))

    setLedger(persisted)
  }, [vaultHandle, getCards, getEarnRules, getSnapshot])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const modeFactor = mode === 'conservative' ? 0.8 : mode === 'optimistic' ? 1.25 : 1.0

  const rankedRedemptions = [...DEFAULT_REDEMPTIONS].sort((a, b) => {
    const netA = (a.valueMinor * modeFactor - a.feeMinor) / a.unitsCost
    const netB = (b.valueMinor * modeFactor - b.feeMinor) / b.unitsCost
    return netB - netA
  })

  const leaderboard = cards
    .map((card) => {
      const cardRules = rules.filter((r) => r.card_id === card.id)
      let bestBps = 0
      for (const r of cardRules) {
        if (r.earn.kind === 'pct_bps' && r.earn.bps > bestBps) {
          bestBps = r.earn.bps
        }
      }
      const perHundredMinor = Math.round(bestBps * modeFactor)
      return {
        cardId: card.id,
        nickname: card.nickname,
        programId: card.programId,
        perHundredMinor,
      }
    })
    .sort((a, b) => b.perHundredMinor - a.perHundredMinor)

  const handleAddAdjustment = async (e: FormEvent) => {
    e.preventDefault()
    if (!vaultHandle) return
    const parsed = parseInt(adjUnits, 10)
    if (!Number.isFinite(parsed) || parsed === 0) return
    const anchorCardId = cards[0]?.id
    if (!anchorCardId) {
      setStatusMsg('Add at least one card first so ledger entries anchor to your vault.')
      return
    }
    const now = new Date()
    const today =
      String(now.getFullYear()) +
      '-' +
      String(now.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(now.getDate()).padStart(2, '0')

    await workerRequest({
      type: 'exec',
      payload: {
        vaultId: vaultHandle.vaultId,
        sql: 'INSERT INTO cap_adjustments (card_id, cap_key, period_start, used_scaled, used_minor, entered_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: [
          anchorCardId,
          'pts:' + (adjProgram.trim() || 'cashback'),
          adjExpiry,
          parsed * 100,
          null,
          today,
          Date.now(),
        ],
      },
    })
    await persistVaultState(vaultHandle.vaultId)
    setAdjUnits('')
    setStatusMsg('Persisted FEFO ledger row to encrypted vault.')
    await refresh()
  }

  return (
    <div className="screen points-screen">
      <header className="screen-header">
        <h1>Points</h1>
      </header>

      <main className="screen-content">
        <div className="mode-toggle" role="group" aria-label="Valuation mode">
          {(['conservative', 'typical', 'optimistic'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={mode === m ? 'active' : ''}
              onClick={() => setMode(m)}
            >
              {m.charAt(0).toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>

        <section className="section">
          <h2>Redemption Advisor</h2>
          <ul className="card-list">
            {rankedRedemptions.map((opt) => {
              const netPerUnitMinor = (opt.valueMinor * modeFactor - opt.feeMinor) / opt.unitsCost
              const isStale = opt.verifiedDaysAgo > 90
              return (
                <li key={opt.id} className="card-item">
                  <div className="card-info">
                    <span className="card-name">{opt.label}</span>
                    <span className="card-details">
                      {privacyMode
                        ? '₹•• / pt'
                        : '₹' + (netPerUnitMinor / 100).toFixed(2) + ' / pt'}
                      {isStale ? ' · Stale (>90d)' : ' · Verified'}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>

        {leaderboard.length > 0 && (
          <section className="section">
            <h2>Earn-Rate Leaderboard (per ₹100)</h2>
            <ul className="card-list">
              {leaderboard.map((row) => (
                <li key={row.cardId} className="card-item">
                  <span>
                    {row.nickname} ({row.programId})
                  </span>
                  <span>
                    {privacyMode ? '₹••' : '₹' + (row.perHundredMinor / 100).toFixed(2)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="section">
          <h2>FEFO Points Ledger</h2>
          <p className="hint">
            Active cards: {cards.length} · Valuations loaded: {snapshot?.valuations.length ?? 0}
          </p>
          {statusMsg && (
            <p className="success-message" role="status">
              {statusMsg}
            </p>
          )}
          {ledger.length === 0 ? (
            <p className="hint">No persisted points rows yet. Append one below.</p>
          ) : (
            <ul className="card-list">
              {ledger.map((row) => {
                const daysLeft = daysUntilIso(row.expiresOn)
                return (
                  <li key={row.id} className="card-item">
                    <span>
                      {row.programId}: {privacyMode ? '••••' : String(row.units)} pts (exp{' '}
                      {row.expiresOn}
                      {daysLeft <= 60 ? ' · Expiring soon' : ''})
                    </span>
                    <span>{row.note}</span>
                  </li>
                )
              })}
            </ul>
          )}

          <form onSubmit={(e) => void handleAddAdjustment(e)} className="recommend-form">
            <div className="form-field">
              <label htmlFor="adj-program">Program</label>
              <input
                id="adj-program"
                type="text"
                value={adjProgram}
                onChange={(e) => setAdjProgram(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="adj-units">Adjustment Units (+/-)</label>
              <input
                id="adj-units"
                type="number"
                value={adjUnits}
                onChange={(e) => setAdjUnits(e.target.value)}
                placeholder="e.g. 500 or -200"
              />
            </div>
            <div className="form-field">
              <label htmlFor="adj-expiry">Expiry Date (YYYY-MM-DD)</label>
              <input
                id="adj-expiry"
                type="date"
                value={adjExpiry}
                onChange={(e) => setAdjExpiry(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-secondary">
              Append Reconciliation Row
            </button>
          </form>
        </section>
      </main>
    </div>
  )
}
