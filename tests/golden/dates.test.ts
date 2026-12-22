import { describe, it, expect } from 'vitest'
import {
  assertValidDate,
  daysInMonth,
  clampDayToMonth,
  statementDateFor,
  dueDateFor,
  cycleForPurchase,
  floatDays,
  payByDate,
  addDays,
  daysBetween,
  weekdayOf,
  isValidDate,
} from '../../src/domain/dates'

describe('validation', () => {
  it('accepts real dates, rejects impossible ones', () => {
    expect(isValidDate('2026-02-28')).toBe(true)
    expect(isValidDate('2024-02-29')).toBe(true) // leap
    expect(isValidDate('2026-02-29')).toBe(false) // non-leap
    expect(isValidDate('2026-13-01')).toBe(false)
    expect(isValidDate('2026-04-31')).toBe(false)
    expect(isValidDate('not-a-date')).toBe(false)
    expect(() => assertValidDate('2026-00-10')).toThrow()
  })

  it('daysInMonth handles leap years', () => {
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(daysInMonth(2000, 2)).toBe(29) // divisible by 400
    expect(daysInMonth(1900, 2)).toBe(28) // divisible by 100 not 400
  })
})

describe('statement day clamping (reference table)', () => {
  const table: Array<[number, number, number, string]> = [
    [31, 2026, 1, '2026-01-31'], // full month
    [31, 2026, 2, '2026-02-28'], // short month
    [31, 2024, 2, '2024-02-29'], // leap February
    [30, 2026, 2, '2026-02-28'],
    [29, 2026, 2, '2026-02-28'],
    [29, 2024, 2, '2024-02-29'],
    [31, 2026, 4, '2026-04-30'], // April has 30
    [1, 2026, 6, '2026-06-01'],
  ]
  for (const [day, year, month, expected] of table) {
    it(`day ${day} in ${year}-${month} -> ${expected}`, () => {
      expect(statementDateFor(day, year, month)).toBe(expected)
      expect(clampDayToMonth(day, year, month)).toBe(Number(expected.slice(8, 10)))
    })
  }

  it('rejects statement days outside 1..31', () => {
    expect(() => clampDayToMonth(0, 2026, 1)).toThrow()
    expect(() => clampDayToMonth(32, 2026, 1)).toThrow()
  })
})

describe('due dates', () => {
  it('offset_days mode adds days', () => {
    expect(dueDateFor('offset_days', 15, '2026-01-31')).toBe('2026-02-15')
    expect(dueDateFor('offset_days', 0, '2026-03-10')).toBe('2026-03-10')
  })

  it('fixed_day mode takes first occurrence after statement', () => {
    // Statement 2026-01-25, fixed day 5 -> 2026-02-05
    expect(dueDateFor('fixed_day', 5, '2026-01-25')).toBe('2026-02-05')
    // Statement 2026-01-03, fixed day 5 -> same month 2026-01-05
    expect(dueDateFor('fixed_day', 5, '2026-01-03')).toBe('2026-01-05')
    // Fixed day 31 with a 30-day statement month rolls over correctly
    expect(dueDateFor('fixed_day', 31, '2026-04-30')).toBe('2026-05-31')
  })
})

describe('cycles', () => {
  it('purchase on statement day belongs to the cycle ending that day', () => {
    const c = cycleForPurchase(5, 'offset_days', 20, '2026-03-05')
    expect(c.end).toBe('2026-03-05')
    expect(c.start).toBe('2026-02-06')
    expect(c.dueOn).toBe('2026-03-25')
  })

  it('purchase the day after statement starts the new cycle', () => {
    const c = cycleForPurchase(5, 'offset_days', 20, '2026-03-06')
    expect(c.start).toBe('2026-03-06')
    expect(c.end).toBe('2026-04-05')
    expect(c.dueOn).toBe('2026-04-25')
  })

  it('statement day 31 across February produces consistent cycles', () => {
    // Feb 2026 statement lands on 2026-02-28; next is 2026-03-31.
    const c1 = cycleForPurchase(31, 'offset_days', 15, '2026-02-15')
    expect(c1.start).toBe('2026-02-01') // day after the Jan-31 statement
    expect(c1.end).toBe('2026-02-28')
    expect(c1.dueOn).toBe('2026-03-15')
    const c2 = cycleForPurchase(31, 'offset_days', 15, '2026-03-01')
    expect(c2.start).toBe('2026-03-01')
    expect(c2.end).toBe('2026-03-31')
  })

  it('leap year: day-31 statements in Feb 2024 land on the 29th', () => {
    const c = cycleForPurchase(31, 'offset_days', 10, '2024-02-15')
    expect(c.end).toBe('2024-02-29')
  })
})

describe('float and pay-by', () => {
  it('longest float is the day after the statement date', () => {
    // Statement day 5, +20 due. Buy on the 6th -> cycle Jan 6..Feb 5, due Feb 25.
    const f = floatDays(5, 'offset_days', 20, '2026-01-06')
    expect(f).toBe(50) // Jan 6 -> Feb 25 = 25 + 25 days
    // Buying on the statement-adjacent day before gives less float:
    expect(floatDays(5, 'offset_days', 20, '2026-01-05')).toBe(20)
  })

  it('pay-by subtracts buffer and never precedes sanity', () => {
    expect(payByDate('2026-03-25', 2)).toBe('2026-03-23')
  })
})

describe('arithmetic helpers', () => {
  it('addDays and daysBetween are inverse', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(daysBetween('2026-01-01', '2026-12-31')).toBe(364)
  })

  it('weekdayOf matches known dates', () => {
    expect(weekdayOf('2026-12-22')).toBe(2) // Tuesday
    expect(weekdayOf('2026-01-01')).toBe(4) // Thursday
  })
})