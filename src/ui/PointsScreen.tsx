import { useEffect, useState, useCallback, type FormEvent } from 'react'
import type { CardRecord, Snapshot } from '../storage/types'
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

export function PointsScreen({ privacyMode = false }: PointsScreenProps) {
  const { vaultHandle, getCards, getSnapshot } = useStorage()
  const [mode, setMode] = useState<ValuationMode>('typical')
  const [cards, setCards] = useState<CardRecord[]>([])
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [ledger, setLedger] = useState<LedgerEntry[]>([
    {
      id: 'led-init',
      programId: 'cashback',
      units: 2500,
      expiresOn: '2027-12-31',
      note: 'Opening FEFO balance',
    },
  ])
  const [adjProgram, setAdjProgram] = useState('cashback')
  const [adjUnits, setAdjUnits] = useState('')

  const refresh = useCallback(async () => {
    if (!vaultHandle) return
    const [c, s] = await Promise.all([getCards(), getSnapshot()])
    setCards(c)
    setSnapshot(s)
  }, [vaultHandle, getCards, getSnapshot])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const modeFactor = mode === 'conservative' ? 0.8 : mode === 'optimistic' ? 1.25 : 1.0

  const rankedRedemptions = [...DEFAULT_REDEMPTIONS].sort((a, b) => {
    const netA = (a.valueMinor * modeFactor - a.feeMinor) / a.unitsCost
    const netB = (b.valueMinor * modeFactor - b.feeMinor) / b.unitsCost
    return netB - netA
  })

  const handleAddAdjustment = (e: FormEvent) => {
    e.preventDefault()
    const parsed = parseInt(adjUnits, 10)
    if (!Number.isFinite(parsed) || parsed === 0) return
    setLedger((prev) =>
      [
        ...prev,
        {
          id: 'adj-' + String(Date.now()),
          programId: adjProgram,
          units: parsed,
          expiresOn: '2027-12-31',
          note: 'Reconciliation adjustment',
        },
      ].sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))
    )
    setAdjUnits('')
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

        <section className="section">
          <h2>FEFO Points Ledger</h2>
          <p className="hint">
            Active cards: {cards.length} · Valuations loaded: {snapshot?.valuations.length ?? 0}
          </p>
          <ul className="card-list">
            {ledger.map((row) => (
              <li key={row.id} className="card-item">
                <span>
                  {row.programId}: {privacyMode ? '••••' : String(row.units)} pts (exp {row.expiresOn})
                </span>
                <span>{row.note}</span>
              </li>
            ))}
          </ul>

          <form onSubmit={handleAddAdjustment} className="recommend-form">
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
            <button type="submit" className="btn btn-secondary">
              Append Reconciliation Row
            </button>
          </form>
        </section>
      </main>
    </div>
  )
}
