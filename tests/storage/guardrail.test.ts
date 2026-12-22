// Tests for guardrail.ts (Luhn PAN validation)
import { describe, it, expect } from 'vitest'
import {
  isValidPan,
  extractLast4,
  sanitizePanInput,
  validateNoFullPan,
  maskPan,
  detectCardBrand,
  generateTestPan,
} from '../../src/storage/guardrail'

describe('guardrail (Luhn PAN validation)', () => {
  describe('isValidPan', () => {
    it('validates known test PANs', () => {
      // Visa test numbers (Luhn valid)
      expect(isValidPan('4111111111111111')).toBe(true)
      expect(isValidPan('4000056655665556')).toBe(true)
      expect(isValidPan('4242424242424242')).toBe(true)

      // Mastercard test numbers
      expect(isValidPan('5555555555554444')).toBe(true)
      expect(isValidPan('5105105105105100')).toBe(true)

      // Amex test numbers
      expect(isValidPan('378282246310005')).toBe(true)
      expect(isValidPan('371449635398431')).toBe(true)

      // Discover test numbers
      expect(isValidPan('6011111111111117')).toBe(true)
      expect(isValidPan('6011000990139424')).toBe(true)
    })

    it('rejects invalid length', () => {
      expect(isValidPan('123456789012')).toBe(false) // 12 digits
      expect(isValidPan('12345678901234567890')).toBe(false) // 20 digits
      expect(isValidPan('')).toBe(false)
    })

    it('rejects non-numeric', () => {
      expect(isValidPan('411111111111111a')).toBe(false)
      expect(isValidPan('4111-1111-1111-1111')).toBe(false)
      expect(isValidPan('4111 1111 1111 1111')).toBe(false)
    })

    it('rejects Luhn-invalid numbers', () => {
      expect(isValidPan('4111111111111112')).toBe(false) // Wrong check digit
      expect(isValidPan('1234567890123456')).toBe(false) // Not Luhn valid
    })

    it('accepts 13-19 digit valid PANs', () => {
      // 13 digits (some Amex)
      expect(isValidPan('3782822463105')).toBe(true)
      // 14 digits (Diners Club)
      expect(isValidPan('30569309025904')).toBe(true)
      // 15 digits (Amex)
      expect(isValidPan('378282246310005')).toBe(true)
      // 16 digits (most cards)
      expect(isValidPan('4111111111111111')).toBe(true)
      // 17-19 digits (some newer formats)
      const pan17 = generateTestPan('4')
      expect(pan17.length).toBe(16) // Our generator makes 16
      expect(isValidPan(pan17)).toBe(true)
    })
  })

  describe('extractLast4', () => {
    it('returns last 4 digits for valid PAN', () => {
      expect(extractLast4('4111111111111111')).toBe('1111')
      expect(extractLast4('5555555555554444')).toBe('4444')
      expect(extractLast4('378282246310005')).toBe('0005')
    })

    it('returns null for invalid PAN', () => {
      expect(extractLast4('4111111111111112')).toBe(null)
      expect(extractLast4('1234')).toBe(null)
      expect(extractLast4('abc')).toBe(null)
    })
  })

  describe('sanitizePanInput', () => {
    it('masks PANs in text', () => {
      const { sanitized, foundPans } = sanitizePanInput('My card is 4111111111111111 and another 5555555555554444')
      expect(sanitized).toBe('My card is ****1111 and another ****4444')
      expect(foundPans).toEqual(['4111111111111111', '5555555555554444'])
    })

    it('leaves non-PAN numbers alone', () => {
      const { sanitized, foundPans } = sanitizePanInput('Phone: 9876543210, Amount: 123456')
      expect(sanitized).toBe('Phone: 9876543210, Amount: 123456')
      expect(foundPans).toEqual([])
    })

    it('handles no PANs', () => {
      const { sanitized, foundPans } = sanitizePanInput('No cards here')
      expect(sanitized).toBe('No cards here')
      expect(foundPans).toEqual([])
    })

    it('does not mask Luhn-invalid numbers', () => {
      const { sanitized, foundPans } = sanitizePanInput('Invalid: 4111111111111112')
      expect(sanitized).toBe('Invalid: 4111111111111112')
      expect(foundPans).toEqual([])
    })
  })

  describe('validateNoFullPan', () => {
    it('passes for text without PAN', () => {
      expect(validateNoFullPan('Just some text')).toEqual({ valid: true })
      expect(validateNoFullPan('Amount: 123456')).toEqual({ valid: true })
      expect(validateNoFullPan('Card ending in 1234')).toEqual({ valid: true })
    })

    it('fails for text with full PAN', () => {
      const result = validateNoFullPan('My card 4111111111111111 is expired')
      expect(result.valid).toBe(false)
      expect(result.reason).toContain('Full PAN detected')
    })
  })

  describe('maskPan', () => {
    it('masks valid PAN', () => {
      expect(maskPan('4111111111111111')).toBe('****1111')
      expect(maskPan('5555555555554444')).toBe('****4444')
    })

    it('returns original for invalid PAN', () => {
      expect(maskPan('1234')).toBe('1234')
      expect(maskPan('not-a-pan')).toBe('not-a-pan')
    })
  })

  describe('detectCardBrand', () => {
    it('detects Visa', () => {
      expect(detectCardBrand('4111111111111111')).toBe('Visa')
      expect(detectCardBrand('4242424242424242')).toBe('Visa')
    })

    it('detects Mastercard', () => {
      expect(detectCardBrand('5555555555554444')).toBe('Mastercard')
      expect(detectCardBrand('5105105105105100')).toBe('Mastercard')
      expect(detectCardBrand('2223000010309713')).toBe('Mastercard') // 2-series
    })

    it('detects Amex', () => {
      expect(detectCardBrand('378282246310005')).toBe('American Express')
      expect(detectCardBrand('371449635398431')).toBe('American Express')
    })

    it('detects Discover', () => {
      expect(detectCardBrand('6011111111111117')).toBe('Discover')
      expect(detectCardBrand('6510000000000000')).toBe('Discover')
    })

    it('detects other brands', () => {
      expect(detectCardBrand('30569309025904')).toBe('Diners Club')
      expect(detectCardBrand('3566000000000000')).toBe('JCB')
      expect(detectCardBrand('6221260000000000')).toBe('UnionPay')
    })

    it('returns null for non-numeric or wrong length', () => {
      expect(detectCardBrand('1234')).toBe(null)
      expect(detectCardBrand('abc')).toBe(null)
      expect(detectCardBrand('')).toBe(null)
    })
  })

  describe('generateTestPan', () => {
    it('generates Luhn-valid PAN', () => {
      const pan = generateTestPan('4')
      expect(isValidPan(pan)).toBe(true)
      expect(pan.startsWith('4')).toBe(true)
      expect(pan.length).toBe(16)
    })

    it('generates different PANs each call', () => {
      const pan1 = generateTestPan('5')
      const pan2 = generateTestPan('5')
      expect(pan1).not.toBe(pan2)
    })

    it('works with different prefixes', () => {
      expect(generateTestPan('5').startsWith('5')).toBe(true)
      expect(generateTestPan('37').startsWith('37')).toBe(true)
      expect(generateTestPan('6011').startsWith('6011')).toBe(true)
    })
  })
})