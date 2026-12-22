import { describe, it, expect } from 'vitest'
import {
  toMinor,
  toMajorString,
  currencyExponent,
  bpsOf,
  formatMoney,
  addMinor,
  pointsToScaled,
  scaledToPoints,
} from '../../src/domain/money'

describe('money minor-unit conversion', () => {
  it('converts INR decimals exactly (2 decimals)', () => {
    expect(toMinor('150.00', 'INR')).toBe(15000)
    expect(toMinor('0.01', 'INR')).toBe(1)
    expect(toMinor('1250.5', 'INR')).toBe(125050)
    expect(toMinor('-3.25', 'INR')).toBe(-325)
  })

  it('handles zero-decimal currencies (JPY)', () => {
    expect(currencyExponent('JPY')).toBe(0)
    expect(toMinor('1000', 'JPY')).toBe(1000)
    expect(() => toMinor('1000.5', 'JPY')).toThrow()
  })

  it('handles three-decimal currencies (BHD)', () => {
    expect(currencyExponent('BHD')).toBe(3)
    expect(toMinor('1.234', 'BHD')).toBe(1234)
    expect(() => toMinor('1.2345', 'BHD')).toThrow()
  })

  it('rejects malformed input', () => {
    expect(() => toMinor('abc', 'INR')).toThrow()
    expect(() => toMinor('', 'INR')).toThrow()
    expect(() => toMinor('1.2.3', 'INR')).toThrow()
  })

  it('round-trips major strings exactly', () => {
    for (const [minor, cur] of [
      [0, 'INR'],
      [1, 'INR'],
      [15000, 'INR'],
      [-325, 'INR'],
      [1234, 'BHD'],
      [1000, 'JPY'],
    ] as const) {
      expect(toMinor(toMajorString(minor, cur), cur)).toBe(minor)
    }
  })
})

describe('integer arithmetic safety', () => {
  it('adds without float drift over 100,000 operations', () => {
    let sum = 0
    for (let i = 0; i < 100_000; i++) {
      sum = addMinor(sum, 33) // 0.33 in INR
    }
    expect(sum).toBe(3_300_000) // exactly 33,000.00
  })

  it('rejects non-integers', () => {
    expect(() => addMinor(1.5, 2)).toThrow()
    expect(() => addMinor(Number.MAX_SAFE_INTEGER, 1)).toThrow()
  })

  it('floors basis-point fees (never in user favor)', () => {
    expect(bpsOf(10_000, 100)).toBe(100) // 1% of 100.00 = 1.00
    expect(bpsOf(999, 100)).toBe(9) // 0.0999 -> floors to 9 paise
    expect(bpsOf(10_000, 1800)).toBe(1800) // 18% tax
  })
})

describe('points scaling', () => {
  it('scales by 100', () => {
    expect(pointsToScaled(2000)).toBe(200_000)
    expect(scaledToPoints(200_000)).toBe(2000)
    expect(scaledToPoints(150)).toBe(1.5)
  })
})

describe('formatMoney', () => {
  it('uses Indian digit grouping for en-IN', () => {
    const s = formatMoney(12_500_000, 'INR') // 1,25,000.00
    expect(s).toContain('1,25,000')
  })

  it('renders zero-decimal currencies without fraction', () => {
    expect(formatMoney(1000, 'JPY', 'en-US')).toBe('¥1,000')
  })
})