// Money: integers in minor units (paise for INR). No floats anywhere.
// Points are integers scaled by 100 (so 1 point = 100 scaled units).

export type CurrencyCode = string

/** Exponent (decimal places) per currency; ISO 4217 minor units. */
const CURRENCY_EXPONENTS: Record<string, number> = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  JPY: 0,
  BHD: 3, // Bahraini dinar: 3 decimals
  KWD: 3,
}

export function currencyExponent(currency: CurrencyCode): number {
  return CURRENCY_EXPONENTS[currency] ?? 2
}

/** Scale a major-unit decimal string ("1250.50") to minor units exactly. */
export function toMinor(decimal: string, currency: CurrencyCode): number {
  const exp = currencyExponent(currency)
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(decimal.trim())
  if (m === null) throw new Error(`Invalid decimal amount: ${decimal}`)
  const sign = m[1] === '-' ? -1 : 1
  const whole = m[2] as string
  const fracRaw = m[3] ?? ''
  if (fracRaw.length > exp) throw new Error(`Too many decimals for ${currency}`)
  const frac = fracRaw.padEnd(exp, '0')
  return sign * (Number(whole) * 10 ** exp + (frac === '' ? 0 : Number(frac)))
}

/** Format minor units as a major-unit decimal string, exact. */
export function toMajorString(minor: number, currency: CurrencyCode): string {
  const exp = currencyExponent(currency)
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  if (exp === 0) return `${sign}${abs}`
  const whole = Math.floor(abs / 10 ** exp)
  const frac = String(abs % 10 ** exp).padStart(exp, '0')
  return `${sign}${whole}.${frac}`
}

/**
 * Display formatting with correct locale digit grouping (Indian lakh grouping
 * for en-IN). Pure string layer; no DOM.
 */
export function formatMoney(minor: number, currency: CurrencyCode, locale = 'en-IN'): string {
  const value = Number(toMajorString(minor, currency))
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: currencyExponent(currency),
    }).format(value)
  } catch {
    return `${currency} ${toMajorString(minor, currency)}`
  }
}

/** Basis points of an amount in minor units, floored (fees never round down in user's favor). */
export function bpsOf(minor: number, bps: number): number {
  return Math.floor((minor * bps) / 10_000)
}

/** Points scaled helpers: 1 whole point = 100 scaled. */
export const POINT_SCALE = 100

export function pointsToScaled(points: number): number {
  return points * POINT_SCALE
}

export function scaledToPoints(scaled: number): number {
  return scaled / POINT_SCALE
}

/** Safe integer addition that rejects non-integers and overflow beyond 2^53. */
export function addMinor(a: number, b: number): number {
  assertMinor(a)
  assertMinor(b)
  const sum = a + b
  if (!Number.isSafeInteger(sum)) throw new Error('Minor-unit overflow')
  return sum
}

export function assertMinor(v: number): void {
  if (!Number.isSafeInteger(v)) throw new Error(`Not a safe integer minor amount: ${v}`)
}