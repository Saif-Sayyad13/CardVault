// Dates: all math on YYYY-MM-DD strings, using UTC day numbers internally so
// time zones and DST never touch the results. Pure module.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function assertValidDate(iso: string): void {
  const m = DATE_RE.exec(iso)
  if (m === null) throw new Error(`Invalid date string: ${iso}`)
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12) throw new Error(`Month out of range: ${iso}`)
  if (d < 1 || d > daysInMonth(y, mo)) throw new Error(`Day out of range: ${iso}`)
}

export function isValidDate(iso: string): boolean {
  try {
    assertValidDate(iso)
    return true
  } catch {
    return false
  }
}

/** Day number (days since epoch) for a YYYY-MM-DD date. */
export function toDayNumber(iso: string): number {
  assertValidDate(iso)
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d) / 86_400_000
}

export function fromDayNumber(day: number): string {
  const dt = new Date(day * 86_400_000)
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addDays(iso: string, days: number): string {
  return fromDayNumber(toDayNumber(iso) + days)
}

export function daysBetween(fromIso: string, toIso: string): number {
  return toDayNumber(toIso) - toDayNumber(fromIso)
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  const table = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month === 2 && isLeapYear(year)) return 29
  const d = table[month - 1]
  if (d === undefined) throw new Error(`Bad month: ${month}`)
  return d
}

/**
 * Clamp a statement day (1..31) to the given month's length.
 * Day 31 in February becomes 28 (or 29 in leap years).
 */
export function clampDayToMonth(day: number, year: number, month: number): number {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error(`Statement day out of range: ${day}`)
  }
  return Math.min(day, daysInMonth(year, month))
}

/** The statement date in a given month for a card's statement_day. */
export function statementDateFor(statementDay: number, year: number, month: number): string {
  const clamped = clampDayToMonth(statementDay, year, month)
  return `${year}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`
}

export type DueMode = 'offset_days' | 'fixed_day'

/**
 * Due date for a statement date.
 * - offset_days: statement date + offset days.
 * - fixed_day: first occurrence of that day-of-month strictly after the
 *   statement date, clamped to month length the same way as statements.
 */
export function dueDateFor(mode: DueMode, value: number, statementIso: string): string {
  const stDay = toDayNumber(statementIso)
  if (mode === 'offset_days') {
    return fromDayNumber(stDay + value)
  }
  // fixed_day
  const [yStr, mStr] = statementIso.split('-') as [string, string]
  const year = Number(yStr)
  const month = Number(mStr)
  const target = clampDayToMonth(value, year, month)
  const candidateSameMonth = Number(statementIso.slice(8, 10)) < target
    ? statementDateFor(value, year, month)
    : null
  if (candidateSameMonth !== null && toDayNumber(candidateSameMonth) > stDay) {
    return candidateSameMonth
  }
  // Roll to next month.
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  const next = statementDateFor(value, nextYear, nextMonth)
  if (toDayNumber(next) <= stDay) throw new Error('fixed_day due date must be after statement')
  return next
}

export type Cycle = {
  start: string // day after previous statement date
  end: string // statement date
  dueOn: string
}

/**
 * Find the billing cycle a purchase belongs to: the first cycle whose
 * statement date is on or after the purchase date.
 * Searches from `searchFrom` (typically 3 months back) forward up to 4 cycles.
 */
export function cycleForPurchase(
  statementDay: number,
  dueMode: DueMode,
  dueValue: number,
  purchaseIso: string,
  searchFrom?: string,
): Cycle {
  const purchaseDay = toDayNumber(purchaseIso)
  const from = searchFrom ?? fromDayNumber(purchaseDay - 95)
  const fromDate = new Date(from)
  let year = fromDate.getUTCFullYear()
  let month = fromDate.getUTCMonth() + 1
  let previousStatement: string | null = null
  for (let i = 0; i < 6; i++) {
    const stmt = statementDateFor(statementDay, year, month)
    if (previousStatement !== null && toDayNumber(stmt) >= purchaseDay) {
      return {
        start: addDays(previousStatement, 1),
        end: stmt,
        dueOn: dueDateFor(dueMode, dueValue, stmt),
      }
    }
    previousStatement = stmt
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
  throw new Error('Could not find cycle for purchase ' + purchaseIso)
}

/** Float days = due date of the purchase's cycle minus the purchase date. */
export function floatDays(
  statementDay: number,
  dueMode: DueMode,
  dueValue: number,
  purchaseIso: string,
): number {
  return daysBetween(purchaseIso, cycleForPurchase(statementDay, dueMode, dueValue, purchaseIso).dueOn)
}

/** Pay-by date = due date minus buffer days (never before the purchase date). */
export function payByDate(dueIso: string, bufferDays: number): string {
  return addDays(dueIso, -bufferDays)
}

/** ISO weekday 0=Sunday..6=Saturday, for date-window/weekday matching. */
export function weekdayOf(iso: string): number {
  return new Date(toDayNumber(iso) * 86_400_000).getUTCDay()
}