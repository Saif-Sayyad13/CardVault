// Luhn algorithm guardrail: reject 13-19 digit PANs, allow only last4 storage.
// Pure TypeScript: no DOM, storage or network imports.

/** Check if a string is a valid PAN using Luhn algorithm (13-19 digits). */
export function isValidPan(pan: string): boolean {
  // Must be 13-19 digits only
  if (!/^[0-9]{13,19}$/.test(pan)) return false

  let sum = 0
  let double = false

  // Process from right to left
  for (let i = pan.length - 1; i >= 0; i--) {
    let digit = pan.charCodeAt(i) - 48 // '0' = 48

    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }

    sum += digit
    double = !double
  }

  return sum % 10 === 0
}

/** Extract last 4 digits from a PAN (only valid if PAN is Luhn-valid). */
export function extractLast4(pan: string): string | null {
  if (!isValidPan(pan)) return null
  return pan.slice(-4)
}

/** Sanitize input: remove any Luhn-valid PANs, replacing with masked version. */
export function sanitizePanInput(input: string): { sanitized: string; foundPans: string[] } {
  const foundPans: string[] = []
  let sanitized = input

  // Find all 13-19 digit sequences
  const candidates = input.match(/\b[0-9]{13,19}\b/g) ?? []

  for (const candidate of candidates) {
    if (isValidPan(candidate)) {
      foundPans.push(candidate)
      const last4 = candidate.slice(-4)
      sanitized = sanitized.replace(candidate, `****${last4}`)
    }
  }

  return { sanitized, foundPans }
}

/** Validate that a stored value doesn't contain a full PAN. */
export function validateNoFullPan(value: string): { valid: boolean; reason?: string } {
  const candidates = value.match(/\b[0-9]{13,19}\b/g) ?? []
  for (const candidate of candidates) {
    if (isValidPan(candidate)) {
      return { valid: false, reason: `Full PAN detected: ${candidate.slice(0, -4)}****` }
    }
  }
  return { valid: true }
}

/** Mask a PAN for display (show only last 4). */
export function maskPan(pan: string): string {
  if (!isValidPan(pan)) return pan
  return `****${pan.slice(-4)}`
}

/** Card brand detection from PAN prefix (for display only, not validation). */
export function detectCardBrand(pan: string): string | null {
  if (!/^[0-9]{13,19}$/.test(pan)) return null

  // Visa: starts with 4
  if (pan[0] === '4') return 'Visa'

  // Mastercard: 51-55, 2221-2720
  const firstTwo = Number(pan.slice(0, 2))
  const firstFour = Number(pan.slice(0, 4))
  if ((firstTwo >= 51 && firstTwo <= 55) || (firstFour >= 2221 && firstFour <= 2720)) {
    return 'Mastercard'
  }

  // Amex: 34, 37
  if (pan.startsWith('34') || pan.startsWith('37')) return 'American Express'

  // Discover: 6011, 644-649, 65
  if (pan.startsWith('6011') || (firstFour >= 6440 && firstFour <= 6499) || firstTwo === 65) {
    return 'Discover'
  }

  // Diners Club: 300-305, 36, 38-39
  const firstThree = Number(pan.slice(0, 3))
  if ((firstThree >= 300 && firstThree <= 305) || firstTwo === 36 || (firstTwo >= 38 && firstTwo <= 39)) {
    return 'Diners Club'
  }

  // JCB: 3528-3589
  if (firstFour >= 3528 && firstFour <= 3589) return 'JCB'

  // UnionPay: 62
  if (pan.startsWith('62')) return 'UnionPay'

  return 'Unknown'
}

/** Generate a fake PAN for testing (Luhn-valid but not real). */
export function generateTestPan(prefix: string = '4'): string {
  // Generate 15 digits (plus check digit = 16)
  let pan = prefix
  while (pan.length < 15) {
    pan += Math.floor(Math.random() * 10).toString()
  }

  // Calculate Luhn check digit
  let sum = 0
  let double = true // Will be toggled first iteration
  for (let i = pan.length - 1; i >= 0; i--) {
    let digit = pan.charCodeAt(i) - 48
    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    double = !double
  }
  const checkDigit = (10 - (sum % 10)) % 10
  return pan + checkDigit
}
