import { describe, it, expect, vi } from 'vitest'

// me.roles: the caller's derived roles and own family, by the address they signed in with.
vi.mock('./lib/access-rows', () => ({ derivedFromRows: vi.fn(async (_s: unknown, tenantId: string, email: string) => (email === 't@x.test' && tenantId === 'T1' ? ['teacher', 'family'] : [])) }))
vi.mock('./lib/roster-roles', async orig => ({ ...(await orig<typeof import('./lib/roster-roles')>()), getUserFamilyId: vi.fn(async (email: string) => (email === 't@x.test' ? '11111111-1111-4111-8111-111111111111' : null)) }))
vi.mock('./lib/teacher-classroom-address', async orig => ({ ...(await orig<typeof import('./lib/teacher-classroom-address')>()), schoolAddressOfSignedIn: vi.fn(async (_t: string, email: string) => (email === 't@x.test' ? 't.teacher@school.test' : null)) }))
vi.mock('./lib/year-context', async orig => ({ ...(await orig<typeof import('./lib/year-context')>()), academicYearOf: vi.fn(async () => 2026) }))

import { SESSION_ROUTES } from './session'

const route = SESSION_ROUTES.find(r => r.operationId === 'me.roles')!
const call = (email: string) => route.handle({ store: {} as never, tenant: { id: 'T1', slug: 's' } as never, caller: { email } as never, actor: null as never, params: {}, query: {}, body: undefined, raw: '', headers: {} } as never)

describe('me.roles', () => {
  it('a teacher who is also a parent: both roles and their family', async () => {
    expect(await call('t@x.test')).toMatchObject({ status: 200, body: { roles: ['teacher', 'family'], familyId: '11111111-1111-4111-8111-111111111111', schoolAddress: 't.teacher@school.test' } })
  })
  it('an address the roster does not hold: no role, no family', async () => {
    expect(await call('nobody@x.test')).toMatchObject({ status: 200, body: { roles: [], familyId: null, schoolAddress: null } })
  })
})
