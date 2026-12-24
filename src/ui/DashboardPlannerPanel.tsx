import { useState, useCallback, type FormEvent } from 'react'
import { recommend } from '../domain/recommend'
import type { RecommendationOptions, Snapshot } from '../domain/types'
import { useStorage } from './useStorage'

const PLAN_CATEGORIES = ['groceries', 'dining', 'online_shopping', 'travel', 'utilities', 'fuel', 'other'] as const

function formatInr(amountMinor: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100)
}

function makeOpts(asOf: string): RecommendationOptions {
  return {
    asOf,
    valuationMode: 'conservative',
    utilSoftBps: 3000,
    utilHardBps: 8000,
    minSplitGainMinor: 2000,
    payByBufferDays: 2,
    opportunityRateBps: 0,
    utilPenaltyBps: 50,
    capDataAgeDays: 0,
  }
}

interface MissedRow {
  txnId: string
  date: string
  category: string
  amountMinor: number
  usedCard: string
  bestCard: string
  missedMinor: number
}

interface AllocationRow {
  category: string
  budgetMinor: number
  partsLabel: string
  expectedValueMinor: number
}

function computeMissed(snapshot: Snapshot, monthPrefix: string): { rows: MissedRow[]; totalMissedMinor: number } {
  const cardNames = new Map(snapshot.cards.map((c) => [c.id, c.nickname]))
  const rows: MissedRow[] = []
  let totalMissedMinor = 0
  for (const txn of snapshot.transactions) {
    if (txn.amountMinor <= 0 || !txn.date.startsWith(monthPrefix)) continue
    const currency = snapshot.cards.find((c) => c.id === txn.cardId)?.currency ?? 'INR'
    const res = recommend(
      snapshot,
      {
        amountMinor: txn.amountMinor,
        currency,
        category: txn.category,
        mcc: txn.mcc ?? null,
        merchantKey: txn.merchantKey ?? null,
        channel: txn.channel,
        region: txn.region,
      },
      makeOpts(txn.date)
    )
    const best = res.ranked[0]
    if (!best) continue
    const used = res.ranked.find((r) => r.cardId === txn.cardId)
    const usedNet = used ? used.netValueMinor : 0
    const missedMinor = Math.max(0, best.netValueMinor - usedNet)
    if (missedMinor > 0) {
      totalMissedMinor += missedMinor
      rows.push({
        txnId: txn.id,
        date: txn.date,
        category: txn.category,
        amountMinor: txn.amountMinor,
        usedCard: cardNames.get(txn.cardId) ?? txn.cardId,
        bestCard: best.nickname,
        missedMinor,
      })
    }
  }
  return { rows, totalMissedMinor }
}

export function DashboardPlannerPanel() {
  const { getSnapshot } = useStorage()
  const today = new Date().toISOString().slice(0, 10)
  const [monthPrefix, setMonthPrefix] = useState(today.slice(0, 7))
  const [budgets, setBudgets] = useState<Record<string, string>>({
    groceries: '8000',
    dining: '4000',
    online_shopping: '6000',
    travel: '0',
    utilities: '3000',
    fuel: '2000',
    other: '0',
  })
  const [missedRows, setMissedRows] = useState<MissedRow[] | null>(null)
  const [totalMissedMinor, setTotalMissedMinor] = useState(0)
  const [allocations, setAllocations] = useState<AllocationRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleRun = useCallback(async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    const snapshot = await getSnapshot()
    if (!snapshot) {
      setError('Unlock a vault first to compute missed value and monthly allocation.')
      return
    }
    const missed = computeMissed(snapshot, monthPrefix.trim() || today.slice(0, 7))
    setMissedRows(missed.rows)
    setTotalMissedMinor(missed.totalMissedMinor)

    const cardNames = new Map(snapshot.cards.map((c) => [c.id, c.nickname]))
    const opts = makeOpts(today)
    const nextAlloc: AllocationRow[] = []
    for (const cat of PLAN_CATEGORIES) {
      const major = Number(budgets[cat] || '0')
      if (!Number.isFinite(major) || major <= 0) continue
      const budgetMinor = Math.round(major * 100)
      const res = recommend(
        snapshot,
        {
          amountMinor: budgetMinor,
          currency: 'INR',
          category: cat,
          channel: 'online',
          region: 'domestic',
        },
        opts
      )
      if (res.split && res.split.parts.length > 0) {
        const label = res.split.parts
          .map((p) => (cardNames.get(p.cardId) ?? p.cardId) + ': ' + formatInr(p.amountMinor))
          .join(' + ')
        nextAlloc.push({
          category: cat,
          budgetMinor,
          partsLabel: label,
          expectedValueMinor: res.split.totalValueMinor,
        })
      } else if (res.ranked[0]) {
        nextAlloc.push({
          category: cat,
          budgetMinor,
          partsLabel: res.ranked[0].nickname + ': ' + formatInr(budgetMinor),
          expectedValueMinor: res.ranked[0].netValueMinor,
        })
      }
    }
    setAllocations(nextAlloc)
  }, [getSnapshot, monthPrefix, budgets, today])

  return (
    <section className="section" aria-labelledby="planner-heading">
      <h2 id="planner-heading">Missed-Value Report &amp; Month Spend Planner</h2>
      <form onSubmit={handleRun} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="missed-month">Month (YYYY-MM)</label>
          <input
            id="missed-month"
            type="text"
            value={monthPrefix}
            onChange={(e) => setMonthPrefix(e.target.value)}
            placeholder="2026-12"
          />
        </div>
        {PLAN_CATEGORIES.map((cat) => (
          <div key={cat} className="form-field">
            <label htmlFor={'budget-' + cat}>Monthly {cat.replace(/_/g, ' ')} (₹)</label>
            <input
              id={'budget-' + cat}
              type="number"
              min="0"
              step="100"
              value={budgets[cat] ?? '0'}
              onChange={(e) => setBudgets((prev) => ({ ...prev, [cat]: e.target.value }))}
            />
          </div>
        ))}
        <button type="submit" className="btn btn-secondary">
          Compute Missed Value &amp; Allocate Month
        </button>
      </form>

      {error && <div className="error-message" role="alert">{error}</div>}

      {missedRows !== null && (
        <div className="success-message" role="status">
          Missed value in {monthPrefix}: {formatInr(totalMissedMinor)} across {missedRows.length} spend(s)
        </div>
      )}

      {missedRows && missedRows.length > 0 && (
        <ul className="card-list" role="list">
          {missedRows.map((row) => (
            <li key={row.txnId} className="card-item">
              <span>{row.date} · {row.category} · Used {row.usedCard}, Best {row.bestCard}</span>
              <span>-{formatInr(row.missedMinor)}</span>
            </li>
          ))}
        </ul>
      )}

      {allocations && allocations.length > 0 && (
        <ul className="card-list" role="list">
          {allocations.map((a) => (
            <li key={a.category} className="card-item">
              <span>{a.category.replace(/_/g, ' ')}: {a.partsLabel}</span>
              <span>+{formatInr(a.expectedValueMinor)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
