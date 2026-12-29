// A TEXT THAT MAY NOT GO, AND ONE THAT FAILED: a refusal answers 422 with its words; a failure is thrown, so the server
// logs it and answers 500, and is never answered as done.
import { beforeEach, expect, test, vi } from 'vitest'
import type { Call } from './routes'

const h = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('./lib/sms-texts', async real => ({ ...await real<typeof import('./lib/sms-texts')>(), sendText: h.send }))
vi.mock('./lib/roster-public-url', async real => ({ ...await real<typeof import('./lib/roster-public-url')>(), requireTenant: async () => ({ id: 't' }) }))

const { TextRefused } = await import('./lib/sms-texts')
const { TEXT_ROUTES } = await import('./texts')
const send = () => TEXT_ROUTES.find(r => r.operationId === 'text.send')!
  .handle({ tenant: { id: 't' }, body: { personId: 'p', body: 'hello' }, caller: { userId: 'u' }, actor: null } as unknown as Call)

beforeEach(() => { h.send.mockReset() })

test('sent', async () => {
  await expect(send()).resolves.toEqual({ status: 200, body: { ok: true, message: 'Sent.' } })
})
test('refused: 422, in the refusal\'s words', async () => {
  h.send.mockRejectedValue(new TextRefused('The text is empty'))
  await expect(send()).resolves.toMatchObject({ status: 422, body: { error: 'The text is empty' } })
})
test('a failure is not an answer', async () => {
  h.send.mockRejectedValue(new Error('the carrier did not answer'))
  await expect(send()).rejects.toThrow('the carrier did not answer')
})
