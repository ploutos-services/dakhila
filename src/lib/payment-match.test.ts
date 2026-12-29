// THE DAILY MATCH books a payment only when the payer has both the first and the last name of one parent of one enrollment
// that owes. The store is a recorder: it answers the rows below and keeps every write.
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getTableColumns, type Table } from 'drizzle-orm'
import { usePorts, type Ports } from '../ports'
import { fakePorts } from '../ports-fake'
import { incomingPayments } from '../tables'
import { matchZellePayments } from './zelle'
import { matchPaypalPayments } from './paypal-booking'

vi.mock('./tuition-owed-store', () => ({
  owedAndPaid: async (ids: string[]) => new Map(ids.map(id => [id, { owed: 100, paid: 0, counted: 1, firstPaid: null }])),
  owedAndPaidOf: async () => ({ owed: 100, paid: 0, counted: 1, firstPaid: null }),
}))
vi.mock('./ledger', () => ({ accountRow: async () => undefined, bookEntry: async () => 'entry', setEntryReference: async () => {} }))
vi.mock('./registry-id', () => ({ birthId: async () => 'entry', dropIds: async () => {} }))

const TENANT = 'tenant-a'
const FAMILIES: Record<string, { family: string; father: string; mother: string }> = {
  one: { family: 'fam-1', father: 'f1', mother: 'm1' },
  two: { family: 'fam-2', father: 'f2', mother: 'm2' },
  three: { family: 'fam-3', father: 'f3', mother: 'm3' },
}
const PEOPLE: Record<string, [string, string]> = {
  f1: ['Adam', 'Example'], m1: ['Beth', 'Sample'], f2: ['Carl', 'Example'], m2: ['Dora', 'Specimen'],
  f3: ['Carl', 'Example'], m3: ['Erin', 'Pattern'],
}
const PARENT_ADDRESS: Record<string, string> = { 'carl@example.test': 'fam-3', 'dora@example.test': 'fam-2' }

const row = (table: Table, values: Record<string, unknown>) => Object.keys(getTableColumns(table)).map(k => values[k] ?? null)

let ran: { text: string; values: unknown[] }[] = []
let payer: { senderName: string | null; senderEmail?: string } = { senderName: null }
let takenElsewhere = false
beforeEach(() => {
  ran = []
  takenElsewhere = false
  const query = async (q: string | { text: string }, values: unknown[] = []) => {
    const s = { text: (typeof q === 'string' ? q : q.text).toLowerCase(), values }
    ran.push(s)
    const from = /^select .* from "(\w+)"/s.exec(s.text)?.[1]
    // The payment is still waiting unless a test says another run has it.
    const rows = /^update "incoming_payments"/.test(s.text) ? (takenElsewhere ? [] : [['pay']]) : from === 'incoming_payments'
      ? [row(incomingPayments, { id: 'pay', tenantId: TENANT, amount: '100.00', receivedAt: '2026-11-01', receivedAtUtc: '2026-11-01 12:00:00', status: 'unmatched', ...payer })]
      : from === 'family_enrollments' && s.text.includes('inner join')
        ? Object.entries(FAMILIES).map(([id, f]) => [id, f.family, f.father, f.mother, '2026-10-01 00:00:00'])
        : from === 'persons' && s.values.some(v => typeof v === 'string' && v in PARENT_ADDRESS)
          ? s.values.flatMap(v => typeof v === 'string' && v in PARENT_ADDRESS ? [[PARENT_ADDRESS[v]]] : [])
          : from === 'persons' ? s.values.flatMap(v => typeof v === 'string' && v in PEOPLE ? [PEOPLE[v]] : []) : []
    return { rows }
  }
  const pool = { query, connect: async () => ({ query, release: () => {} }) }
  usePorts(fakePorts({ pool: pool as unknown as Ports['pool'] }))
})

/** The enrollment the run booked the payment to, or null. */
const booked = () => {
  const w = ran.filter(s => /^insert into "cash_enrollment_payments"/.test(s.text))
  expect(w.length).toBeLessThan(2)
  return w.length ? Object.keys(FAMILIES).find(id => w[0].values.includes(id)) ?? 'another' : null
}
const RUNS = {
  Zelle: () => matchZellePayments(TENANT, { schedule: 'test' }),
  PayPal: () => matchPaypalPayments(TENANT),
}

describe.each(Object.entries(RUNS))('the daily %s match', (_, run) => {
  test.each(['ADAM EXAMPLE', 'Example Adam', 'Adam Q. Example'])('%s is booked to the one family with that parent', async name => {
    payer = { senderName: name }
    expect(await run()).toEqual({ matched: 1, unmatched: 0 })
    expect(booked()).toBe('one')
  })
  test('a payment another run took meanwhile is not booked, and is in neither count', async () => {
    payer = { senderName: 'Adam Example' }
    takenElsewhere = true
    expect(await run()).toEqual({ matched: 0, unmatched: 0 })
    expect(booked()).toBeNull()
  })
  test.each([
    ['one shared name, though only one family has it', 'Zoe Specimen'],
    ['the first name of one parent and the last name of the other', 'Adam Sample'],
    ['one word', 'Specimen'],
    ['a name two families have', 'Carl Example'],
    ['no name', null],
  ])('%s is left for the office', async (_why, name) => {
    payer = { senderName: name }
    expect(await run()).toEqual({ matched: 0, unmatched: 1 })
    expect(ran.filter(s => /^(insert|update|delete)/.test(s.text))).toEqual([])
  })
})

describe('the PayPal address of the payer', () => {
  test('decides between two families with the same name', async () => {
    payer = { senderName: 'Carl Example', senderEmail: 'carl@example.test' }
    await matchPaypalPayments(TENANT)
    expect(booked()).toBe('three')
  })
  test('books nothing by itself', async () => {
    payer = { senderName: 'Somebody Else', senderEmail: 'dora@example.test' }
    expect(await matchPaypalPayments(TENANT)).toEqual({ matched: 0, unmatched: 1 })
    expect(booked()).toBeNull()
  })
})
