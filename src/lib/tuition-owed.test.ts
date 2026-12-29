// What a family owes, priced at its first payment, on an invented school's rules (Europe/Berlin; `late` begins 15 April;
// a child who leaves by 30 April is not counted).
import { describe, expect, test } from 'vitest'
import { FAKE_RULES } from '../ports-fake'
import { calculateFee, type FeeContext } from './fees'
import { countedChildren, firstPaymentMoment, paidDiffersFromOwed, tuitionOwed } from './tuition-owed'

const c: FeeContext = { fees: FAKE_RULES.fees, currency: FAKE_RULES.currency, numbers: FAKE_RULES.locale.numbers, timezone: 'Europe/Berlin', language: FAKE_RULES.locale.language }
const at = (s: string) => new Date(s)

describe('the children a fee counts', () => {
  test('one who left on the day or before is not; one who left after it, by the school\'s clock, is', () => {
    expect(countedChildren(c, 2026, [null, at('2026-04-30T12:00:00Z'), at('2026-05-02T12:00:00Z')])).toBe(2)
    expect(countedChildren(c, 2026, [at('2026-04-30T21:59:00Z')])).toBe(0)
    expect(countedChildren(c, 2026, [at('2026-04-30T22:01:00Z')])).toBe(1)   // already 1 May in Berlin
  })
})

describe('the moment of the first payment', () => {
  const paid = (paidAt: string | null, createdAt: string, amount = '10') => ({ amount, paidAt, createdAt })
  test('is the end of the day it was sent, by the school\'s clock, when it was recorded later', () => {
    expect(firstPaymentMoment([paid('2026-03-14', '2026-03-20T10:00:00Z')], c.timezone)).toEqual(at('2026-03-14T22:59:59Z'))
    expect(firstPaymentMoment([paid('2026-03-14', '2026-03-14T10:00:00Z')], c.timezone)).toEqual(at('2026-03-14T10:00:00Z'))
    expect(firstPaymentMoment([paid(null, '2026-03-14T10:00:00Z')], c.timezone)).toEqual(at('2026-03-14T10:00:00Z'))
  })
  test('is the earliest, and a refund is not a payment', () => {
    expect(firstPaymentMoment([paid(null, '2026-05-01T00:00:00Z'), paid(null, '2026-03-01T00:00:00Z'), paid(null, '2026-01-01T00:00:00Z', '-10')], c.timezone)).toEqual(at('2026-03-01T00:00:00Z'))
    expect(firstPaymentMoment([paid(null, '2026-01-01T00:00:00Z', '-10')], c.timezone)).toBeNull()
  })
})

describe('what is owed', () => {
  const early = at('2026-03-01T12:00:00Z'), late = at('2026-06-01T12:00:00Z')
  test('is the fee of the day the family first paid, else of the moment asked', () => {
    const of = (firstPaid: Date | null) => tuitionOwed(c, { status: 'pending', year: 2026, firstPaid, droppedOutAt: [null, null] }, late)
    expect(of(early)).toBe(calculateFee(c, 2, early))
    expect(of(null)).toBe(calculateFee(c, 2, late))
    expect(of(early)).toBeLessThan(of(null))
  })
  test('is nothing for a cancelled enrollment', () =>
    expect(tuitionOwed(c, { status: 'cancelled', year: 2026, firstPaid: early, droppedOutAt: [null] }, late)).toBe(0))
  test('differs from what is paid by a cent, not by a rounding', () => {
    expect(paidDiffersFromOwed(0.1 + 0.2, 0.3)).toBe(false)
    expect(paidDiffersFromOwed(99.99, 100)).toBe(true)
    expect(paidDiffersFromOwed(100.01, 100)).toBe(true)
  })
})
