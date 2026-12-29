import { describe, it, expect, vi, beforeEach } from 'vitest'

// The roster's /api/health looks at what it needs to serve: the store and the door's discovery.
const h = vi.hoisted(() => ({ door: true, store: 'up' as 'up' | 'down' }))
vi.mock('./token', async orig => ({ ...(await orig<typeof import('./token')>()), doorReachable: async () => h.door }))
vi.mock('./store', () => ({
  store: () => ({ execute: async () => { if (h.store === 'down') throw new Error('connect ECONNREFUSED'); return { rows: [] } } }),
}))

import { health, stopsCleanly } from './server'

beforeEach(() => { h.door = true; h.store = 'up' })

describe('/api/health', () => {
  it('200 when the store answers and the door was read', async () => {
    expect(await health()).toEqual({ status: 200, body: { status: 'ok', door: 'discovery read', store: 'read' } })
  })
  it('503 naming the store when it does not answer, its fault in the log alone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.store = 'down'
    const a = await health()
    expect(a.status).toBe(503)
    expect(a.body).toEqual({ status: 'error', door: 'discovery read', store: 'not reached' })
  })
  it('503 when the door was never read', async () => {
    h.door = false
    expect((await health()).status).toBe(503)
  })
})

// A stop finishes what is in flight: close is asked, idle connections end, and the exit waits for close.
describe('stopsCleanly', () => {
  it('on SIGTERM: close, then exit 0 once the requests in flight are done', () => {
    let onClosed: (() => void) | undefined
    const calls: string[] = []
    const exits: number[] = []
    stopsCleanly({ close: ((cb?: () => void) => { calls.push('close'); onClosed = cb; return undefined as never }) as never,
      closeIdleConnections: () => { calls.push('idle') } }, c => exits.push(c))
    process.emit('SIGTERM')
    expect(calls).toEqual(['close', 'idle'])
    expect(exits).toEqual([])
    onClosed?.()
    expect(exits).toEqual([0])
  })
})
