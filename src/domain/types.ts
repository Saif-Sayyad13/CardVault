// Domain snapshot and query types shared by the recommender and planners.
import type { EarnRule } from './schema'
import type { DueMode } from './dates'

export type { EarnRule, DueMode }

export type CardStatus = 'active' | 'paused' | 'closed'

export type CardRecord = {
  id: string
  nickname: string
  issuer: string
  programId: string
  status: CardStatus
  statementDay: number
  dueMode: DueMode
  dueValue: number
  annualFeeMinor: number
  limitGroupId: string
  currency: string
}

export type LimitGroup = {
  id: string
  issuer: string
  limitMinor: number
  currency: string
}

export type LoggedTxn = {
  id: string
  cardId: string
  date: string // YYYY-MM-DD txn date
  postedDate?: string | null
  amountMinor: number
  category: string
  mcc?: string | null
  merchantKey?: string | null
  channel: 'pos' | 'online' | 'contactless' | 'upi' | 'wallet' | 'recurring' | 'other'
  region: 'domestic' | 'international'
}

export type CapAdjustment = {
  cardId: string
  capKey: string // `${group}|${period}|${periodKey}`
  periodStart: string
  usedScaled: number
  usedMinor?: number
  enteredOn: string
}

export type ProgramValuation = {
  programId: string
  mode: 'conservative' | 'typical' | 'optimistic'
  milliMinorPerUnit: number // value of 1 whole point in thousandths of a paisa
}

export type RecommendationOptions = {
  asOf: string // YYYY-MM-DD; the engine never reads a clock
  valuationMode: 'conservative' | 'typical' | 'optimistic'
  utilSoftBps: number // default 3000 (30%)
  utilHardBps: number // default 8000 (80%)
  minSplitGainMinor: number // default 2000 (₹20)
  payByBufferDays: number // default 2
  /** Annual opportunity rate in bps for float value; 0 = float is tie-breaker only. */
  opportunityRateBps: number
  /** Penalty at the hard utilization threshold, in bps of the purchase amount. Default 50. */
  utilPenaltyBps: number
  /** Days since cap data was last refreshed; drives confidence. */
  capDataAgeDays: number
  /** Merchant classified as aggregator/wallet (unpredictable MCC). */
  aggregatorMerchant?: boolean
}

export type Query = {
  amountMinor: number
  currency: string
  category: string
  mcc?: string | null
  merchantKey?: string | null
  channel: 'pos' | 'online' | 'contactless' | 'upi' | 'wallet' | 'recurring' | 'other'
  region: 'domestic' | 'international'
  bookingPortal?: boolean
}

export type CapMeter = {
  group: string
  period: string
  limit: number
  used: number
  remaining: number
  unit: 'points' | 'spend'
}

export type Warning = string

export type Recommendation = {
  cardId: string
  nickname: string
  netValueMinor: number
  rewardValueMinor: number
  cashbackMinor: number
  unitsScaled: number
  feesMinor: number
  floatDays: number
  payBy: string
  utilizationBeforeBps: number
  utilizationAfterBps: number
  capsAfter: CapMeter[]
  warnings: Warning[]
  confidence: 'high' | 'medium' | 'low'
  trace: import('./evaluator').TraceStep[]
}

export type Skipped = {
  cardId: string
  nickname: string
  reason: string
}

export type SplitPart = {
  cardId: string
  amountMinor: number
}

export type SplitPlan = {
  parts: SplitPart[]
  totalValueMinor: number
  gainVersusBestSingleMinor: number
}

export type Snapshot = {
  cards: CardRecord[]
  limitGroups: LimitGroup[]
  rules: EarnRule[]
  transactions: LoggedTxn[]
  capAdjustments: CapAdjustment[]
  valuations: ProgramValuation[]
}