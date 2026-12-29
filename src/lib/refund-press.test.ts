import { expect, test } from 'vitest'
import { refundPressRefusal } from './refund-press'

test('a press names a payment this site refunds and carries its own id', () => {
  for (const kind of ['enrollment', 'event', 'donation']) expect(refundPressRefusal(kind, 'press-0001')).toBeNull()
  expect(refundPressRefusal('ledger', 'press-0001')).toMatch(/Not a payment/)
  for (const id of [undefined, '', 'short', 'a'.repeat(101), 'press 0001', 'press-0001\n']) expect(refundPressRefusal('event', id)).toMatch(/no request id/)
})
