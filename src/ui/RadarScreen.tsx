import { RadarBillsAndCapPanel } from './RadarBillsAndCapPanel'
import { useEffect, useState, useCallback } from 'react'
import type { CardRecord, Snapshot } from '../storage/types'
import { useStorage } from './useStorage'

interface RadarScreenProps {
  privacyMode?: boolean
}

interface DueItem {
  cardId: string
  nickname: string
  statementDate: string
  dueDate: string
  payByDate: string
  daysUntilDue: number
  amountDueMinor: number
  payFromLabel: string
  reconciled: boolean
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatYmd(year: number, monthIndex: number, day: number): string {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const clamped = Math.min(Math.max(1, day), lastDay)
  const dt = new Date(Date.UTC(year, monthIndex, clamped))
  return (
    String(dt.getUTCFullYear()) +
    '-' +
    pad2(dt.getUTCMonth() + 1) +
    '-' +
    pad2(dt.getUTCDate())
  )
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const parts = ymd.split('-').map((v) => parseInt(v, 10))
  const y = parts[0] ?? 2026
  const m = (parts[1] ?? 1) - 1
  const d = parts[2] ?? 1
  const dt = new Date(Date.UTC(y, m, d + deltaDays))
  return (
    String(dt.getUTCFullYear()) +
    '-' +
    pad2(dt.getUTCMonth() + 1) +
    '-' +
    pad2(dt.getUTCDate())
  )
}

function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const a = fromYmd.split('-').map((v) => parseInt(v, 10))
  const b = toYmd.split('-').map((v) => parseInt(v, 10))
  const t1 = Date.UTC(a[0] ?? 2026, (a[1] ?? 1) - 1, a[2] ?? 1)
  const t2 = Date.UTC(b[0] ?? 2026, (b[1] ?? 1) - 1, b[2] ?? 1)
  return Math.round((t2 - t1) / 86400000)
}

function computeNextDue(
  card: CardRecord,
  todayYmd: string
): { statementDate: string; dueDate: string; payByDate: string } {
  const parts = todayYmd.split('-').map((v) => parseInt(v, 10))
  const y = parts[0] ?? 2026
  const m = (parts[1] ?? 1) - 1
  const stmt = formatYmd(y, m, card.statementDay)
  const due =
    String(card.dueMode) === 'days_after_statement'
      ? addDaysYmd(stmt, card.dueValue)
      : formatYmd(y, m + 1, card.dueValue)
  if (daysBetweenYmd(todayYmd, due) >= 0) {
    return { statementDate: stmt, dueDate: due, payByDate: addDaysYmd(due, -2) }
  }
  const nextStmt = formatYmd(y, m + 1, card.statementDay)
  const nextDue =
    String(card.dueMode) === 'days_after_statement'
      ? addDaysYmd(nextStmt, card.dueValue)
      : formatYmd(y, m + 2, card.dueValue)
  return { statementDate: nextStmt, dueDate: nextDue, payByDate: addDaysYmd(nextDue, -2) }
}

export function buildPrivacySafeIcs(items: DueItem[], includeAmounts = false): string {
  const crlf = String.fromCharCode(13, 10)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CardVault//Local Radar//EN',
    'CALSCALE:GREGORIAN',
  ]
  for (const item of items) {
    const compactDate = item.payByDate.replace(/-/g, '')
    const summary = includeAmounts
      ? item.nickname + ' pay-by (INR ' + String(Math.round(item.amountDueMinor / 100)) + ')'
      : item.nickname + ' pay-by'
    lines.push('BEGIN:VEVENT')
    lines.push('UID:' + item.cardId + '-' + compactDate + '@cardvault.local')
    lines.push('DTSTART;VALUE=DATE:' + compactDate)
    lines.push('SUMMARY:' + summary)
    lines.push('BEGIN:VALARM')
    lines.push('ACTION:DISPLAY')
    lines.push('DESCRIPTION:' + summary + ' in 5 days')
    lines.push('TRIGGER:-P5D')
    lines.push('END:VALARM')
    lines.push('BEGIN:VALARM')
    lines.push('ACTION:DISPLAY')
    lines.push('DESCRIPTION:' + summary + ' in 2 days')
    lines.push('TRIGGER:-P2D')
    lines.push('END:VALARM')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.join(crlf) + crlf
}

export function RadarScreen({ privacyMode = false }: RadarScreenProps) {
  const { vaultHandle, getSnapshot, getCards } = useStorage()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [cards, setCards] = useState<CardRecord[]>([])
  const [horizonDays, setHorizonDays] = useState<7 | 14 | 30>(14)
  const [includeAmounts, setIncludeAmounts] = useState(false)
  const [reconciledIds, setReconciledIds] = useState<Record<string, boolean>>({})
  const [billedInput, setBilledInput] = useState<Record<string, string>>({})
  const [icsStatus, setIcsStatus] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!vaultHandle) return
    const [s, c] = await Promise.all([getSnapshot(), getCards()])
    setSnapshot(s)
    setCards(c)
  }, [vaultHandle, getSnapshot, getCards])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const now = new Date()
  const todayYmd = formatYmd(now.getFullYear(), now.getMonth(), now.getDate())

  const items: DueItem[] = cards
    .map((card) => {
      const { statementDate, dueDate, payByDate } = computeNextDue(card, todayYmd)
      const spentMinor = (snapshot?.transactions ?? [])
        .filter((t) => t.cardId === card.id)
        .reduce((sum, t) => sum + t.amountMinor, 0)
      return {
        cardId: card.id,
        nickname: card.nickname,
        statementDate,
        dueDate,
        payByDate,
        daysUntilDue: daysBetweenYmd(todayYmd, dueDate),
        amountDueMinor: spentMinor,
        payFromLabel: card.issuer + ' Bank',
        reconciled: Boolean(reconciledIds[card.id]),
      }
    })
    .sort((a, b) => a.payByDate.localeCompare(b.payByDate))

  const inHorizon = items.filter((i) => i.daysUntilDue <= horizonDays)
  const cashNeededMinor = inHorizon.reduce((sum, i) => sum + i.amountDueMinor, 0)

  const handleDownloadIcs = () => {
    const ics = buildPrivacySafeIcs(items, includeAmounts)
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'cardvault-due-radar.ics'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    setIcsStatus(
      'Exported .ics with -5d and -2d VALARM alerts for ' + String(items.length) + ' card(s).'
    )
  }

  return (
    <div className="screen radar-screen">
      <header className="screen-header">
        <h1>Radar</h1>
        <button type="button" className="btn btn-primary btn-sm" onClick={handleDownloadIcs}>
          Export .ics
        </button>
      </header>

      <main className="screen-content">
        <div className="mode-toggle" role="group" aria-label="Cash horizon">
          {([7, 14, 30] as const).map((days) => (
            <button
              key={days}
              type="button"
              className={horizonDays === days ? 'active' : ''}
              onClick={() => setHorizonDays(days)}
            >
              {days}d Cash Needed
            </button>
          ))}
        </div>

        <label className="hint">
          <input
            type="checkbox"
            checked={includeAmounts}
            onChange={(e) => setIncludeAmounts(e.target.checked)}
          />{' '}
          Include amounts in .ics export (off by default for privacy)
        </label>

        <article className="stat-card">
          <span className="stat-value">
            {privacyMode ? '₹••••' : '₹' + String(Math.round(cashNeededMinor / 100))}
          </span>
          <span className="stat-label">Planned due in next {horizonDays} days</span>
        </article>

        {icsStatus && (
          <p className="success-message" role="status">
            {icsStatus}
          </p>
        )}

        <section className="section">
          <h2>Statement, Pay-By Agenda &amp; Reconciliation</h2>
          {items.length === 0 ? (
            <p>No active cards scheduled yet.</p>
          ) : (
            <ul className="card-list">
              {items.map((item) => {
                const billedStr = billedInput[item.cardId] ?? ''
                const billedMinor =
                  billedStr.trim().length > 0 ? Math.round(parseFloat(billedStr) * 100) : null
                const gapMinor =
                  billedMinor !== null && Number.isFinite(billedMinor)
                    ? Math.abs(billedMinor - item.amountDueMinor)
                    : 0
                return (
                  <li key={item.cardId} className="card-item detailed">
                    <div className="card-info">
                      <span className="card-name">{item.nickname}</span>
                      <span className="card-details">
                        Stmt {item.statementDate} · Pay-by {item.payByDate} · Due {item.dueDate} (
                        {item.payFromLabel})
                      </span>
                      <input
                        type="number"
                        placeholder="Billed ₹ to reconcile"
                        value={billedStr}
                        onChange={(e) =>
                          setBilledInput((prev) => ({ ...prev, [item.cardId]: e.target.value }))
                        }
                      />
                      {gapMinor > 10000 && (
                        <span className="error-message">
                          Possible missing entries (gap ₹{Math.round(gapMinor / 100)})
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setReconciledIds((prev) => ({
                          ...prev,
                          [item.cardId]: !prev[item.cardId],
                        }))
                      }
                    >
                      {item.reconciled ? 'Reconciled' : 'Mark reconciled'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
              <RadarBillsAndCapPanel />
      </main>
    </div>
  )
}
