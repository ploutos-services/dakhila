import { describe, it, expect, vi, beforeEach } from 'vitest'

// The run `proof`: the host's proof certificate, on a synthetic
// tenant only, may call proof.roundTrip: a mark written, read back and deleted. Nothing else may name the run, the
// proof's certificate names no other run, and no person may call the operation.
const w = vi.hoisted(() => ({ marks: new Map<string, string>(), n: 0, servedFor: null as string | null, outside: 0 }))
vi.mock('./store', () => ({
  store: () => {
    if (w.servedFor === null) w.outside++
    // A stand-in store holding marks by id; each query is its own call, as the handler makes them.
    let last: 'insert' | 'select' | 'delete' = 'select'
    let tenant = ''
    const q: Record<string, unknown> = {}
    q.values = (v: { tenantId: string }) => { tenant = v.tenantId; return q }
    q.from = () => q
    q.where = () => q
    q.returning = async () => {
      if (last === 'insert') { const id = `00000000-0000-4000-8000-00000000000${++w.n}`; w.marks.set(id, tenant); return [{ id }] }
      const ids = [...w.marks.keys()]
      ids.forEach(id => w.marks.delete(id))
      return ids.map(id => ({ id }))
    }
    q.then = (res: (v: unknown) => unknown) => res([...w.marks.keys()].map(id => ({ id })))
    return {
      insert: () => { last = 'insert'; return q },
      select: () => { last = 'select'; return q },
      delete: () => { last = 'delete'; return q },
    }
  },
}))

import { usePorts } from './ports'
import { answer } from './server'
import { ROUTES } from './routes'

const TENANTS: Record<string, unknown> = {
  synthetic: { id: 'S1', slug: 'synthetic', timezone: 'UTC', longName: 'Synthetic', synthetic: true },
  school: { id: 'R1', slug: 'school', timezone: 'UTC', longName: 'School' },
}
const parts = (s: string) => /^CN=([a-z-]+)@([a-z]+)$/.exec(s) ?? (() => { throw new Error('unreadable') })()
beforeEach(() => {
  w.marks.clear(); w.n = 0; w.servedFor = null; w.outside = 0
  usePorts({
    asTenant: async (id: string, work: () => Promise<unknown>) => {
      w.servedFor = id
      try { return await work() } finally { w.servedFor = null }
    },
    identity: {
      issuer: 'https://door.test', callerClient: 'host', hostApplication: 'host', proofApplication: 'host-proof',
      certificateHeader: 'X-Client-Identity', runHeader: 'X-Host-Run',
      viewHeaders: { viewedAs: 'x-a', viewedAsName: 'x-b', impersonator: 'x-c' }, roleClaims: { roster: [], given: [] },
      ownDeployment: () => 'test', deploymentOf: (s: string) => parts(s)[2], applicationOf: (s: string) => parts(s)[1],
    },
    tenants: { byId: async () => null, bySlug: async (slug: string) => TENANTS[slug] ?? null },
  } as never)
})

const call = (slug: string, cert: string, run = 'proof') => answer({
  method: 'POST', url: `/v1/tenants/${slug}/roster/proof`, raw: '',
  headers: { 'x-client-identity': cert, 'x-host-run': run },
})

describe('the run proof', () => {
  it("the proof's certificate writes, reads back and deletes a mark on the synthetic tenant", async () => {
    expect(await call('synthetic', 'CN=host-proof@test')).toMatchObject({ status: 200, body: { readBack: true, deleted: true } })
    expect(w.marks.size).toBe(0)
    expect(w.outside).toBe(0) // the store is taken only inside the tenant's own work
  })
  it('a tenant that is not synthetic is refused, and nothing is written', async () => {
    expect((await call('school', 'CN=host-proof@test')).status).toBe(403)
    expect(w.n).toBe(0)
  })
  it("the host's own certificate may not name the run proof", async () => {
    expect((await call('synthetic', 'CN=host@test')).status).toBe(403)
  })
  it("the proof's certificate of another deployment is refused", async () => {
    expect((await call('synthetic', 'CN=host-proof@other')).status).toBe(403)
  })
  it("the proof's certificate may not name another run", async () => {
    expect((await call('synthetic', 'CN=host-proof@test', 'link-reach')).status).toBe(403)
  })
  it('only proof.roundTrip names the run proof, and no person may call it', async () => {
    expect(ROUTES.filter(r => r.runs?.includes('proof')).map(r => r.operationId)).toEqual(['proof.roundTrip'])
    const r = ROUTES.find(x => x.operationId === 'proof.roundTrip')!
    expect(await r.reach({} as never)).toBeNull()
  })
})
