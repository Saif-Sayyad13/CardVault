// Synthetic snapshot fixture for recommender tests. Invented bank "Acme".
import type { Snapshot, CardRecord, LimitGroup, ProgramValuation } from '../../src/domain/types'
import { ALL_RULES } from './cards'

export const CARDS: CardRecord[] = [
  {
    id: 'acme-platinum',
    nickname: 'Acme Platinum',
    issuer: 'Acme Bank',
    programId: 'acme-points',
    status: 'active',
    statementDay: 5,
    dueMode: 'offset_days',
    dueValue: 20,
    annualFeeMinor: 0,
    limitGroupId: 'acme-bank',
    currency: 'INR',
  },
  {
    id: 'acme-simple',
    nickname: 'Acme Simple',
    issuer: 'Acme Bank',
    programId: 'acme-cash',
    status: 'active',
    statementDay: 12,
    dueMode: 'offset_days',
    dueValue: 18,
    annualFeeMinor: 0,
    limitGroupId: 'acme-bank',
    currency: 'INR',
  },
  {
    id: 'acme-travel',
    nickname: 'Acme Travel',
    issuer: 'Acme Bank',
    programId: 'acme-points',
    status: 'active',
    statementDay: 22,
    dueMode: 'offset_days',
    dueValue: 15,
    annualFeeMinor: 0,
    limitGroupId: 'acme-bank',
    currency: 'INR',
  },
]

export const LIMIT_GROUPS: LimitGroup[] = [
  { id: 'acme-bank', issuer: 'Acme Bank', limitMinor: 20_000_000, currency: 'INR' }, // ₹2,00,000
]

// 1 point = ₹0.50 conservative = 50,000 thousandths of a paisa.
// valueMinor = scaledUnits * milli / 100,000  (100 scaled per point, 1000 milli per paisa)
export const VALUATIONS: ProgramValuation[] = [
  { programId: 'acme-points', mode: 'conservative', milliMinorPerUnit: 50_000 },
  { programId: 'acme-points', mode: 'typical', milliMinorPerUnit: 75_000 },
  { programId: 'acme-points', mode: 'optimistic', milliMinorPerUnit: 100_000 },
  { programId: 'acme-cash', mode: 'conservative', milliMinorPerUnit: 100_000 }, // cashback: 1 scaled = ₹0.01? not used
]

export function emptySnapshot(): Snapshot {
  return {
    cards: CARDS.map((c) => ({ ...c })),
    limitGroups: LIMIT_GROUPS.map((g) => ({ ...g })),
    rules: ALL_RULES.map((r) => ({ ...r })),
    transactions: [],
    capAdjustments: [],
    valuations: VALUATIONS.map((v) => ({ ...v })),
  }
}