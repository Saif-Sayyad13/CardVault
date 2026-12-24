import { useState, type FormEvent } from 'react'
import type { EarnRule } from '../domain/schema'
import { threeWayMergeRules, replayDevaluationImpactMinor, type ThreeWayMergeResult } from '../storage/catalog-merge'
import { useStorage } from './useStorage'

function formatInr(amountMinor: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100)
}

export function CatalogMergePanel() {
  const { getSnapshot } = useStorage()
  const [baseJson, setBaseJson] = useState('[]')
  const [incomingJson, setIncomingJson] = useState('[]')
  const [mergeResult, setMergeResult] = useState<ThreeWayMergeResult | null>(null)
  const [replayDelta, setReplayDelta] = useState<{
    beforeTotalMinor: number
    afterTotalMinor: number
    deltaMinor: number
  } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handlePreview = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setMergeResult(null)
    setReplayDelta(null)
    try {
      const snapshot = await getSnapshot()
      if (!snapshot) {
        setError('Unlock a vault first to preview catalog diffs against your logged spends.')
        return
      }
      const parsedBase = JSON.parse(baseJson) as unknown
      const parsedIncoming = JSON.parse(incomingJson) as unknown
      if (!Array.isArray(parsedBase) || !Array.isArray(parsedIncoming)) {
        setError('Base and incoming rule packs must be JSON arrays of EarnRule objects.')
        return
      }
      const baseRules = parsedBase as EarnRule[]
      const incomingRules = parsedIncoming as EarnRule[]
      const merged = threeWayMergeRules(baseRules, incomingRules, snapshot.rules)
      setMergeResult(merged)

      const today = new Date().toISOString().slice(0, 10)
      const delta = replayDevaluationImpactMinor(snapshot, merged.merged, {
        asOf: today,
        valuationMode: 'conservative',
        utilSoftBps: 3000,
        utilHardBps: 8000,
        minSplitGainMinor: 2000,
        payByBufferDays: 2,
        opportunityRateBps: 0,
        utilPenaltyBps: 50,
        capDataAgeDays: 0,
      })
      setReplayDelta(delta)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse or merge catalog rules.')
    }
  }

  return (
    <section className="section" aria-labelledby="catalog-merge-heading">
      <h2 id="catalog-merge-heading">Catalog 3-Way Merge &amp; Devaluation Replay</h2>
      <form onSubmit={handlePreview} className="vault-form" noValidate>
        <div className="form-field">
          <label htmlFor="merge-base-json">Previous Template Rules JSON</label>
          <textarea
            id="merge-base-json"
            rows={3}
            value={baseJson}
            onChange={(e) => setBaseJson(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="merge-incoming-json">Incoming Catalog Rules JSON</label>
          <textarea
            id="merge-incoming-json"
            rows={3}
            value={incomingJson}
            onChange={(e) => setIncomingJson(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-secondary">
          Preview Merge &amp; Spend Impact
        </button>
      </form>

      {error && <div className="error-message" role="alert">{error}</div>}

      {mergeResult && (
        <div className="success-message" role="status">
          Merged rules: {mergeResult.merged.length} · Kept local overrides: {mergeResult.keptLocalIds.length} · Conflicts: {mergeResult.conflicts.length}
        </div>
      )}

      {replayDelta && (
        <p className="field-hint">
          Replay on logged spends — Before: {formatInr(replayDelta.beforeTotalMinor)} · After: {formatInr(replayDelta.afterTotalMinor)} · Delta: {formatInr(replayDelta.deltaMinor)}
        </p>
      )}
    </section>
  )
}
