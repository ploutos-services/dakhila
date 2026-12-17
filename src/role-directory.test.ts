import { describe, it, expect } from 'vitest'

// role.directory and role.personHolding: the host reads a tenant's role mailboxes and asks
// whether an address is a person's through these, by the run role-mailboxes, instead of reading the roster's tables.
// The store is a stand-in that answers the rows given; what the query selects is the store's own concern.
import { HOST_READ_ROUTES } from './host-reads'

const route = (id: string) => HOST_READ_ROUTES.find(r => r.operationId === id)!
const store = (rows: unknown[]) => {
  const q: Record<string, unknown> = {}
  for (const k of ['from', 'where', 'orderBy']) q[k] = () => q
  q.limit = async () => rows
  q.then = (res: (v: unknown) => unknown) => res(rows)
  return { select: () => q } as never
}
const call = (id: string, rows: unknown[], body?: unknown) => route(id).handle({
  store: store(rows), tenant: { id: 'T1', slug: 's' } as never, caller: null as never, actor: { verb: 'role-mailboxes' } as never,
  params: {}, query: {}, body, raw: '', headers: {},
} as never)

describe('the role directory', () => {
  it('both operations admit the run role-mailboxes and no other run', () => {
    expect(route('role.directory').runs).toEqual(['role-mailboxes'])
    expect(route('role.personHolding').runs).toEqual(['role-mailboxes'])
  })
  it('role.directory answers each role and its mailbox', async () => {
    const rows = [{ slug: 'principal', email: 'principal@school.test' }, { slug: 'treasurer', email: null }]
    expect(await call('role.directory', rows)).toMatchObject({ status: 200, body: rows })
  })
  it('role.personHolding names the person and which address they hold it as', async () => {
    expect(await call('role.personHolding', [{ id: 'P1', email: ' Spa@School.test' }], { address: 'spa@school.test ' }))
      .toMatchObject({ status: 200, body: { person: { id: 'P1', as: 'email' } } })
    expect(await call('role.personHolding', [{ id: 'P2', email: 'parent@home.test' }], { address: 'kid@school.test' }))
      .toMatchObject({ status: 200, body: { person: { id: 'P2', as: 'classroom email' } } })
  })
  it('role.personHolding answers null for an address no live person holds, or none at all', async () => {
    expect(await call('role.personHolding', [], { address: 'role@school.test' })).toMatchObject({ status: 200, body: { person: null } })
    expect(await call('role.personHolding', [{ id: 'P1', email: 'x' }], { address: '  ' })).toMatchObject({ status: 200, body: { person: null } })
  })
})

// cash.enrollmentPayments: the host's ledger asks for the payments booked to its transactions.
describe("cash's ledger", () => {
  const ledger = (payments: unknown[], total: string | null, body: unknown) => {
    let n = 0
    const q: Record<string, unknown> = {}
    for (const k of ['from', 'leftJoin', 'where', 'orderBy']) q[k] = () => q
    q.then = (res: (v: unknown) => unknown) => res(n++ === 0 && (body as { transactionIds: string[] }).transactionIds.length ? payments : [{ total }])
    return route('cash.enrollmentPayments').handle({
      store: { select: () => q } as never, tenant: { id: 'T1', slug: 's' } as never, caller: null as never,
      actor: { verb: 'cash-ledger' } as never, params: {}, query: {}, body, raw: '', headers: {},
    } as never)
  }
  const TX = '11111111-1111-4111-8111-111111111111'
  it('admits the run cash-ledger alone', () => {
    expect(route('cash.enrollmentPayments').runs).toEqual(['cash-ledger'])
  })
  it('answers the payments of the transactions asked, and the fee total', async () => {
    const p = { transactionId: TX, processingFee: '3.20', method: 'paypal', year: 2026, familyId: null, legacyFamilyId: 17 }
    expect(await ledger([p], '9.60', { transactionIds: [TX] })).toMatchObject({ status: 200, body: { payments: [p], feeTotal: '9.60' } })
  })
  it('asks for no payment when no transaction is asked, and still answers the total', async () => {
    expect(await ledger([{ never: true }], null, { transactionIds: [] })).toMatchObject({ status: 200, body: { payments: [], feeTotal: null } })
  })
  it('refuses a transaction id that is not an id', async () => {
    await expect(ledger([], null, { transactionIds: ['x'] })).rejects.toThrow(/list of ids/)
  })
})

// person.addressesHeld: the host's roster link asks which addresses a tenant's persons hold.
describe('the roster link', () => {
  const held = (rows: { a: string }[], body: unknown) => {
    let asked = false
    const q: Record<string, unknown> = {}
    for (const k of ['from', 'where']) q[k] = () => q
    q.then = (res: (v: unknown) => unknown) => { asked = true; return res(rows) }
    const out = route('person.addressesHeld').handle({
      store: { selectDistinct: () => q } as never, tenant: { id: 'T1', slug: 's' } as never, caller: null as never,
      actor: { verb: 'link-reach' } as never, params: {}, query: {}, body, raw: '', headers: {},
    } as never)
    return out.then(a => ({ a, asked }))
  }
  it('admits the run link-reach alone', () => {
    expect(route('person.addressesHeld').runs).toEqual(['link-reach'])
  })
  it('answers the held addresses, sorted', async () => {
    const { a } = await held([{ a: 'z@x.test' }, { a: 'b@x.test' }], { addresses: ['B@x.test ', 'z@x.test', 'none@x.test'] })
    expect(a).toMatchObject({ status: 200, body: { held: ['b@x.test', 'z@x.test'] } })
  })
  it('asks the store nothing for no address', async () => {
    const { a, asked } = await held([{ a: 'x' }], { addresses: ['  '] })
    expect(a).toMatchObject({ status: 200, body: { held: [] } })
    expect(asked).toBe(false)
  })
})
