// EVERY BOOKING, TWICE AT ONCE, on a real PostgreSQL: one books, the other writes nothing. The two are held at the start
// of their transactions until both have come that far, so both have looked before either writes.
// Runs where ROSTER_TEST_DATABASE_URL names a PostgreSQL; it works in a schema of its own and drops it.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Pool, type PoolClient } from 'pg'
import { SQL } from 'drizzle-orm'
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core'
import { usePorts, type Ports } from '../ports'
import { fakePorts } from '../ports-fake'
import {
  cashEnrollmentPayments, eventPayments, events, familyEnrollments, incomingPayments, paypalRefunds, persons, rosterDonations, rosterFamilies, smsMessages,
} from '../tables'
import { matchZellePayments, checkZelleForFamily, importZelleDeposits } from './zelle'
import { importPaypalTransactions, matchPaypalPayments } from './paypal-booking'
import { fillMissingCaptures } from './paypal-captures'
import { matchPaymentToDonation, matchPaymentToEnrollment, matchPaymentToEvent, movePaymentToEvent, recordZelleEventPayment } from './bursar'
import { bookFamilyMoney } from './family-money'
import { recordManualPaypalEnrollmentPayment, recordZelleEnrollmentPayment } from './family-enrollment-writes'
import { captureDonation, captureEnrollmentOrder, captureEventOrder } from './paypal-doors'
import { refundPayment, settlePendingRefunds } from './paypal-refunds'
import { paymentRefusal } from './event-payments'
import { retakePayment, takePayment, UNMATCHED } from './take-payment'
import { createFamilyAct, updateFamilyAct } from './roster-family-acts'
import { DUPLICATE_PHONE_MESSAGE } from './db-errors'
import { addSpouseAct } from './roster-person-acts'
import { autoReply } from './sms-texts'
import type { Tenant } from './tenant'

const h = vi.hoisted(() => ({ owed: 100, paid: 0 }))
vi.mock('./tuition-owed-store', () => ({
  owedAndPaid: async (ids: string[]) => new Map(ids.map(id => [id, { ...h, counted: 1, firstPaid: null }])),
  owedAndPaidOf: async () => ({ owed: 100, paid: 0, counted: 1, firstPaid: null }),
}))
vi.mock('./enrollment-ops', () => ({ maybeMarkEnrollmentPaid: async () => {} }))
vi.mock('./record-history', async real => ({ ...await real<typeof import('./record-history')>(), fieldHistory: async () => [] }))
vi.mock('./donation-receipt', () => ({ donationReceipt: async () => ({ subject: 's', text: 't', html: 'h', legalName: 'l' }) }))
vi.mock('./email-template', () => ({ platformEmail: () => ({ html: 'h', cidLogo: null }) }))
vi.mock('./message-catalog', () => ({ catalogValue: async () => 'v' }))
vi.mock('./role-mailbox', () => ({ roleMailbox: async () => 'bursar@example.test' }))
vi.mock('./fee-context', () => ({ feeContext: async () => ({ fees: { cardRates: { card: { basisPoints: 300, fixedCents: 30 } } } }) }))
vi.mock('./paypal-checkout', () => ({
  orderTotal: () => ({ total: '100.00' }),
  settleApprovedOrder: async () => ({ kind: 'captured', amount: '100.00', charged: '100.00', processingFee: '3.00', captureId: 'CAP', surcharge: null }),
}))

const URL_NAMED = process.env.ROSTER_TEST_DATABASE_URL
const SCHEMA = `races_${randomUUID().slice(0, 8)}`
const TENANT = randomUUID(), USER = randomUUID(), OTHER = randomUUID()
const ACTOR = { schedule: 'test' }
const TABLES: PgTable[] = [cashEnrollmentPayments, eventPayments, events, familyEnrollments, incomingPayments, paypalRefunds, persons, rosterDonations, rosterFamilies, smsMessages]

/** A table as the code declares it, with its CHECKs and keys and without its references: the host's tables are not here. */
function ddl(table: PgTable): string {
  const { name, columns, checks, indexes } = getTableConfig(table)
  const dialect = new PgDialect()
  const value = (d: unknown) => d instanceof SQL ? dialect.sqlToQuery(d).sql : `'${typeof d === 'object' ? JSON.stringify(d) : String(d)}'`
  const bare = (q: SQL) => dialect.sqlToQuery(q).sql.replaceAll(`"${name}".`, '')
  const keys = indexes.filter(i => i.config.unique && i.config.name!.endsWith('_once')).map(i =>
    `create unique index "${i.config.name}" on "${name}" (${i.config.columns.map(c => `"${(c as { name: string }).name}"`).join(', ')}) where ${bare(i.config.where!)}`)
  const held = checks.map(c => `alter table "${name}" add constraint "${c.name}" check (${bare(c.value)})`)
  return [`create table "${name}" (${columns.map(c =>
    `"${c.name}" ${c.getSQLType()}${c.primary ? ' primary key' : c.notNull ? ' not null' : ''}${c.default !== undefined ? ` default ${value(c.default)}` : ''}`).join(', ')})`, ...held, ...keys].join('; ')
}

let pool: Pool
let waiting: (() => void)[] = []
let together = false
/** Hold a transaction's start until a second one starts too, or a moment passes. */
const atTheSameTime = () => new Promise<void>(go => {
  if (!together) return go()
  waiting.push(go)
  if (waiting.length === 2) { waiting.forEach(f => f()); waiting = [] } else setTimeout(go, 400)
})
const sql = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows
let mails = 0
let texts = 0
let textFails = false
let refundStatus = 'COMPLETED'
let refundsAsked: string[][] = []
let family: string, enrollment: string, event: string

beforeAll(async () => {
  if (!URL_NAMED) return
  pool = new Pool({ connectionString: URL_NAMED, max: 8, options: `-c search_path=${SCHEMA}` })
  await sql(`create schema ${SCHEMA}`)
  for (const t of TABLES) await sql(ddl(t))
  await sql('create table ledger (id uuid primary key, amount numeric, reference_id text)')
  await sql('create table registry (id uuid primary key)')
  await sql('create unique index paypal_refunds_refund_id on paypal_refunds (refund_id)')
  await sql('create table history (id uuid, field text)')
  await sql(`create unique index persons_tenant_phone_unique on persons (tenant_id, right(regexp_replace(phone, '\\D', '', 'g'), 10))`)
})
afterAll(async () => {
  if (!URL_NAMED) return
  await sql(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

const add = async (table: string, row: Record<string, unknown>) => {
  const id = randomUUID()
  const all: Record<string, unknown> = { id, tenant_id: TENANT, ...row }
  const keys = Object.keys(all)
  await sql(`insert into ${table} (${keys.map(k => `"${k}"`)}) values (${keys.map((_, i) => `$${i + 1}`)})`, Object.values(all))
  return id
}
const payment = (over: Record<string, unknown> = {}) => add('incoming_payments', {
  source: 'zelle', amount: '100.00', sender_name: 'Adam Example', reference_id: 'REF', received_at: '2026-11-01',
  received_at_utc: '2026-11-01T12:00:00Z', status: 'unmatched', ...over,
})
const donation = (over: Record<string, unknown> = {}) => add('roster_donations', {
  donor_name: 'Dana Donor', donor_email: 'dana@example.test', amount_intended: '100.00', status: 'pending', created_at: '2026-11-01T12:00:00Z', ...over,
})
const count = async (table: string) => Number((await sql(`select count(*) from ${table}`))[0].count)

beforeEach(async () => {
  if (!URL_NAMED) return
  for (const t of ['ledger', 'registry', 'history', ...TABLES.map(t => getTableConfig(t).name)]) await sql(`delete from ${t}`)
  mails = texts = 0
  textFails = false
  Object.assign(h, { owed: 100, paid: 0 })
  refundStatus = 'COMPLETED'
  refundsAsked = []
  waiting = []
  together = false
  const father = await add('persons', { first_name: 'Adam', last_name: 'Example', created_at: '2026-01-01T00:00:00Z' })
  family = await add('roster_families', { father_id: father })
  enrollment = await add('family_enrollments', { family_id: family, year: 2026, status: 'pending' })
  event = await add('events', { title: 'Picnic', date: '2026-12-01', pay_until: '2026-12-01' })

  // The pool itself but for its `connect`: drizzle runs a transaction on one connection only of what it knows for a Pool.
  const connect = (then?: Parameters<Pool['connect']>[0]) => then ? pool.connect(then) : atTheSameTime().then(() => pool.connect())
  const handed = Object.create(pool, { connect: { value: connect } }) as Ports['pool']
  type Tx = { execute: (q: unknown) => Promise<unknown> }
  const { sql: q } = await import('drizzle-orm')
  usePorts(fakePorts({
    pool: handed,
    tenants: { ...fakePorts().tenants, byId: async () => ({ id: TENANT, timezone: 'UTC' }), dowry: async () => 'https://school.example.test' } as unknown as Ports['tenants'],
    deposits: { since: async () => [{ reference: 'REF', payer: 'Adam Example', amount: '100.00', day: '2026-11-01', receivedAt: new Date('2026-11-01T12:00:00Z') }] } as unknown as Ports['deposits'],
    payments: {
      ...fakePorts().payments,
      // PayPal answers a retried press's request id with the refund it already made.
      refundCapture: async (_t: string, capture: string, amount: string, press: string) => {
        refundsAsked.push([capture, amount, press])
        return { refundId: `REFUND-${press}`, status: refundStatus, amount, refundedFee: null }
      },
      readRefund: async (refundId: string) => ({ refundId, status: refundStatus, amount: '0.00', refundedFee: '0.50' }),
      captureOrder: async () => ({ capturedAmount: '100.00', processingFee: '3.00', captureId: 'CAP', cardType: null }),
      readOrderCapture: async (order: string) => order === 'ORDER' ? { capturedAmount: '100.00', processingFee: '3.00', captureId: 'CAP', cardType: null } : null,
    } as unknown as Ports['payments'],
    phone: {
      ...fakePorts().phone, schoolNumber: async () => '+15550000000',
      sendText: async () => { if (textFails) throw new Error('the vendor refused'); return { sid: `SM${++texts}`, sentTo: '+15551112222' } },
    } as unknown as Ports['phone'],
    mail: { ...fakePorts().mail, send: async () => { mails++; return 'id' } } as unknown as Ports['mail'],
    records: {
      ...fakePorts().records,
      birthId: async (tx: unknown) => { const id = randomUUID(); await (tx as Tx).execute(q`insert into registry values (${id})`); return id },
      dropIds: async (tx: unknown, ids: string[]) => { for (const id of ids) await (tx as Tx).execute(q`delete from registry where id = ${id}`) },
      logChanges: async (tx: unknown, id: string, _by: unknown, changes: Record<string, unknown>) => {
        for (const f of Object.keys(changes)) await (tx as Tx).execute(q`insert into history values (${id}, ${f})`)
      },
    } as unknown as Ports['records'],
    ledger: {
      accountFor: async () => null,
      book: async (tx: unknown, e: { id: string; amount: string; referenceId?: string | null }) => {
        await (tx as Tx).execute(q`insert into ledger (id, amount, reference_id) values (${e.id}, ${e.amount}, ${e.referenceId ?? null})`)
        return e.id
      },
      setReference: async (tx: unknown, _t: string, id: string, ref: string | null) => { await (tx as Tx).execute(q`update ledger set reference_id = ${ref} where id = ${id}`) },
      remove: async (tx: unknown, id: string) => { await (tx as Tx).execute(q`delete from ledger where id = ${id}`) },
      entries: async (ids: string[]) => (await sql('select id, amount from ledger where id = any($1)', [ids])).map(r => ({ ...r, paidAt: null })),
    } as unknown as Ports['ledger'],
  }))
})

/** Both at once; each one's answer. */
const twice = async <T,>(a: () => Promise<T>, b: () => Promise<T> = a): Promise<T[]> => {
  together = true
  try { return await Promise.all([a(), b()]) } finally { together = false }
}
/** Exactly one of the two answers is a refusal. */
const oneRefused = (answers: unknown[]) => expect(answers.filter(a => typeof a === 'object' && a !== null && 'error' in a)).toHaveLength(1)

describe.skipIf(!URL_NAMED)('two at once book once', () => {
  test('a transaction here is one: what it wrote is gone when it fails', async () => {
    const { db } = await import('./db')
    await expect(db.transaction(async tx => { await tx.insert(rosterFamilies).values({ id: randomUUID(), tenantId: TENANT }); throw new Error('stop') })).rejects.toThrow('stop')
    expect(await count('roster_families')).toBe(1)
  })
  test('the Zelle run, against itself', async () => {
    await payment()
    const [a, b] = await twice(() => matchZellePayments(TENANT, ACTOR))
    expect(a.matched + b.matched).toBe(1)
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('the PayPal run, against itself', async () => {
    await payment({ source: 'paypal', reference_id: 'CAP' })
    const [a, b] = await twice(() => matchPaypalPayments(TENANT))
    expect(a.matched + b.matched).toBe(1)
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('the Zelle run, against the bursar', async () => {
    const p = await payment()
    await twice<unknown>(() => matchZellePayments(TENANT, ACTOR), () => matchPaymentToEnrollment(TENANT, USER, p, enrollment))
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('a donation the Zelle run finds is received once and receipted once', async () => {
    const p = await payment({ sender_name: 'Dana Donor' })
    const d = await donation()
    await twice(() => matchZellePayments(TENANT, ACTOR))
    expect(await sql('select status, payment_id from roster_donations where id = $1', [d])).toEqual([{ status: 'receipted', payment_id: p }])
    expect(mails).toBe(1)
  })
  test('the bursar presses an enrollment twice', async () => {
    const p = await payment()
    oneRefused(await twice(() => matchPaymentToEnrollment(TENANT, USER, p, enrollment)))
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('the bursar presses an event twice, and the payment names the row it wrote', async () => {
    const p = await payment({ status: 'held' })
    oneRefused(await twice(() => matchPaymentToEvent(TENANT, USER, p, event, family)))
    expect([await count('ledger'), await count('event_payments')]).toEqual([1, 1])
    expect(await sql('select i.id from incoming_payments i join event_payments e on e.id = i.matched_to_id')).toEqual([{ id: p }])
  })
  test('two payments matched to one donation: one is received, the other still waits', async () => {
    const [p, q] = [await payment(), await payment({ reference_id: 'REF-2' })]
    const d = await donation()
    oneRefused(await twice(() => matchPaymentToDonation(TENANT, p, d), () => matchPaymentToDonation(TENANT, q, d)))
    expect((await sql('select status from incoming_payments order by status')).map(r => r.status)).toEqual(['matched', 'unmatched'])
  })
  test('the office settles one payment twice on a family', async () => {
    const p = await payment()
    const book = () => bookFamilyMoney(TENANT, USER, { enrollmentId: enrollment, direction: 'in', amountDollars: 100, method: 'zelle', paidAt: '2026-11-01', referenceId: 'REF', notes: null, settlesIncomingPaymentId: p })
    expect((await twice(book)).filter(a => 'alreadyRecorded' in a)).toHaveLength(1)
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('money already set aside is not settled by a family booking', async () => {
    const p = await payment({ status: 'held' })
    expect(await bookFamilyMoney(TENANT, USER, { enrollmentId: enrollment, direction: 'in', amountDollars: 100, method: 'zelle', paidAt: null, referenceId: null, notes: null, settlesIncomingPaymentId: p })).toHaveProperty('error')
    expect(await count('ledger')).toBe(0)
  })
  test('a payment is moved to an event twice', async () => {
    const p = await payment()
    await matchPaymentToEnrollment(TENANT, USER, p, enrollment)
    oneRefused(await twice(() => movePaymentToEvent(TENANT, USER, p, event, family)))
    expect([await count('ledger'), await count('cash_enrollment_payments'), await count('event_payments')]).toEqual([1, 0, 1])
  })
  test('a family checks its Zelle twice', async () => {
    await payment()
    await twice(() => checkZelleForFamily(TENANT, enrollment, '2026-10-01', 'Adam Example', 'office'))
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('an event payment is captured twice', async () => {
    await add('event_payments', { event_id: event, family_id: family, amount: '100.00', status: 'pending', paypal_order_id: 'ORDER' })
    const answers = await twice(() => captureEventOrder(TENANT, family, USER, 'ORDER', null, ACTOR))
    expect(answers.map(a => [a.status, a.body.alreadyRecorded ?? false]).sort()).toEqual([[200, false], [200, true]])
    expect(await count('ledger')).toBe(1)
    expect(await sql('select status, reference_id, capture_id, transaction_id is not null as entered from event_payments')).toEqual([{ status: 'paid', reference_id: 'CAP', capture_id: 'CAP', entered: true }])
  })
  test('a donation is captured twice: one incoming payment under the capture, one receipt', async () => {
    const d = await donation({ paypal_order_id: 'ORDER' })
    const answers = await twice(() => captureDonation(TENANT, d, 'ORDER'))
    expect(answers.map(a => a.status)).toEqual([200, 200])
    expect(await sql('select reference_id, status, matched_to_id from incoming_payments')).toEqual([{ reference_id: 'CAP', status: 'matched', matched_to_id: d }])
    expect(mails).toBe(1)
  })
})

describe.skipIf(!URL_NAMED)('what a taking asks for', () => {
  const taking = async (work: (tx: Parameters<typeof takePayment>[0]) => Promise<boolean>) => (await import('./db')).db.transaction(work)
  const row = async () => (await sql('select status, matched_to_type, matched_to_id from incoming_payments'))[0]
  test('a payment in a status the caller did not name is left alone', async () => {
    const p = await payment({ status: 'held' })
    expect(await taking(tx => takePayment(tx, TENANT, p, { type: 'enrollment', id: enrollment }, UNMATCHED))).toBe(false)
    expect(await row()).toEqual({ status: 'held', matched_to_type: null, matched_to_id: null })
  })
  test('a payment matched to something else is not moved', async () => {
    const other = randomUUID()
    const p = await payment({ status: 'matched', matched_to_type: 'enrollment', matched_to_id: other })
    const to = { type: 'event', id: event } as const
    expect(await taking(tx => retakePayment(tx, TENANT, p, { type: 'enrollment', id: enrollment }, to))).toBe(false)
    expect(await taking(tx => retakePayment(tx, TENANT, p, { type: 'donation', id: other }, to))).toBe(false)
    expect(await row()).toEqual({ status: 'matched', matched_to_type: 'enrollment', matched_to_id: other })
    expect(await taking(tx => retakePayment(tx, TENANT, p, { type: 'enrollment', id: other }, to))).toBe(true)
  })
})

describe.skipIf(!URL_NAMED)("a family's form is saved whole or not at all", () => {
  const TAKEN = '609-555-0100'
  const form = (over: Record<string, string>) => ({
    fatherFirstName: 'Adam', fatherLastName: 'Example', fatherPhone: '609-555-0199', fatherEmail: 'adam@example.test', addr1: '1 New St',
    studentCount: '1', student_0_firstName: 'Tara', student_0_birthDate: '2015-01-01', student_0_firstGradeYear: '2021', ...over,
  })
  beforeEach(async () => { if (URL_NAMED) await add('persons', { first_name: 'Other', phone: TAKEN }) })
  const state = async () => [await sql('select first_name, last_name, phone from persons order by first_name'), await sql('select addr1 from roster_families order by addr1'),
    await count('registry'), await count('history')]

  test('an edit refused at a later person leaves the ones before it as they were', async () => {
    const before = await state()
    // The mother is new, the father is changed, and the child is refused.
    const mother = { motherFirstName: 'Mira', motherPhone: '609-555-0111', motherEmail: 'mira@example.test' }
    const child = { student_0_firstName: 'Tara', student_1_firstName: 'Uma', student_1_birthDate: '2016-01-01', studentCount: '2' }
    await sql("create unique index one_uma on persons (first_name) where first_name = 'Uma'")
    try {
      await add('persons', { first_name: 'Uma' })
      const held = await state()
      await expect(updateFamilyAct(TENANT, family, USER, form({ ...mother, ...child, fatherLastName: 'Changed' }))).rejects.toThrow()
      expect(await state()).toEqual(held)
      await sql("delete from persons where first_name = 'Uma'")
    } finally { await sql('drop index one_uma') }
    // The father's phone is another's: refused in words, and the mother made before him is gone.
    expect(await updateFamilyAct(TENANT, family, USER, form({ ...mother, fatherPhone: TAKEN }))).toEqual({ error: DUPLICATE_PHONE_MESSAGE })
    expect(await state()).toEqual(before)
  })
  test('an edit that is accepted lands with its history', async () => {
    expect(await updateFamilyAct(TENANT, family, USER, form({}))).toEqual({ familyId: family })
    expect(await sql('select addr1 from roster_families')).toEqual([{ addr1: '1 New St' }])
    expect((await sql('select field from history order by field')).map(r => r.field)).toContain('family.addr1')
    expect(await count('persons')).toBe(3)
  })
  test('a spouse the store refuses leaves the person with no family made for them', async () => {
    const alone = await add('persons', { first_name: 'Alone', role: 'mother' })
    const before = await state()
    expect(await addSpouseAct(TENANT, USER, { personId: alone, firstName: 'New', phone: TAKEN })).toEqual({ error: DUPLICATE_PHONE_MESSAGE })
    expect(await state()).toEqual(before)
    expect(await addSpouseAct(TENANT, USER, { personId: alone, firstName: 'New', phone: '609-555-0122' })).toHaveProperty('ok', true)
    expect(await count('roster_families')).toBe(2)
  })
  test('a new family whose person is refused leaves nothing', async () => {
    const before = await state()
    expect(await createFamilyAct(TENANT, form({ fatherPhone: TAKEN }))).toEqual({ error: DUPLICATE_PHONE_MESSAGE })
    expect(await state()).toEqual(before)
  })
})

describe.skipIf(!URL_NAMED)('the automatic reply', () => {
  const TO = '+15553334444', SCHOOL = { id: TENANT, longName: 'School' } as Tenant
  test('two texts at once are answered once', async () => {
    await twice(() => autoReply(SCHOOL, TO))
    expect(texts).toBe(1)
    expect(await sql('select message_sid, intended_to, status from sms_messages')).toEqual([{ message_sid: 'SM1', intended_to: TO, status: 'queued' }])
    await autoReply(SCHOOL, TO)
    expect(texts).toBe(1)
  })
  test('a reply the vendor refused is not counted as one', async () => {
    textFails = true
    await expect(autoReply(SCHOOL, TO)).rejects.toThrow('the vendor refused')
    expect(await count('sms_messages')).toBe(0)
  })
})

describe.skipIf(!URL_NAMED)('money typed by hand', () => {
  const KEY = randomUUID(), FORM = { direction: 'in', amountDollars: 100, paidAt: '2026-11-01', notes: null } as const
  const zelle = (ref: string | null, key: string | null, to = enrollment) => recordZelleEnrollmentPayment(TENANT, USER, to, 100, '2026-11-01', ref, null, key)
  const paypal = (ref: string | null, key: string | null) => recordManualPaypalEnrollmentPayment(TENANT, USER, enrollment, 100, 3, '2026-11-01', ref, null, key)
  const cheque = (to: string, key: string | null) => bookFamilyMoney(TENANT, USER, { ...FORM, enrollmentId: to, method: 'check', referenceId: '101', requestKey: key })
  const repeats = (answers: object[]) => answers.filter(a => 'alreadyRecorded' in a).length
  const books = async () => [await count('ledger'), await count('cash_enrollment_payments'), await count('registry')]

  test('one form sent twice at once is recorded once, and the second is told so', async () => {
    for (const send of [() => zelle(null, KEY), () => paypal(null, KEY), () => cheque(enrollment, KEY)]) {
      for (const t of ['ledger', 'registry', 'cash_enrollment_payments']) await sql(`delete from ${t}`)
      expect(repeats(await twice<object>(send))).toBe(1)
      expect(await books()).toEqual([1, 1, 1])
    }
  })
  test('one reference on two forms is recorded once, whichever family the second names', async () => {
    const other = await add('family_enrollments', { family_id: await add('roster_families', {}), year: 2026, status: 'pending' })
    expect(repeats([await zelle('REF', randomUUID()), await zelle('REF', randomUUID(), other)])).toBe(1)
    expect(await books()).toEqual([1, 1, 1])
  })
  test('two families each have a cheque 101', async () => {
    const other = await add('family_enrollments', { family_id: await add('roster_families', {}), year: 2026, status: 'pending' })
    expect(repeats([await cheque(enrollment, randomUUID()), await cheque(other, randomUUID())])).toBe(0)
    expect(await count('cash_enrollment_payments')).toBe(2)
  })
  test('a refund cites the payment it returns', async () => {
    await zelle('REF', null)
    const back = { ...FORM, enrollmentId: enrollment, method: 'zelle', referenceId: 'REF', requestKey: KEY } as const
    expect(await bookFamilyMoney(TENANT, USER, { ...back, direction: 'out' })).toEqual({ familyId: family })
    expect(await sql('select amount from cash_enrollment_payments order by amount')).toEqual([{ amount: '-100.00' }, { amount: '100.00' }])
  })
  test('money that nothing would tell from its repeat, or of no amount, is refused', async () => {
    const refused = [await zelle(null, null), await zelle(' ', null), await paypal(null, null), await cheque(enrollment, null),
      await bookFamilyMoney(TENANT, USER, { ...FORM, direction: 'out', enrollmentId: enrollment, method: 'zelle', referenceId: 'REF' }),
      await recordZelleEnrollmentPayment(TENANT, USER, enrollment, -5, null, 'REF', null, KEY),
      await recordManualPaypalEnrollmentPayment(TENANT, USER, enrollment, 0, 0, null, 'REF', null, KEY)]
    for (const r of refused) expect(r).toHaveProperty('error')
    expect(await books()).toEqual([0, 0, 0])
  })
  test('a family settles its event by one form sent twice', async () => {
    const send = () => recordZelleEventPayment(TENANT, USER, family, event, 100, '2026-11-01', 'REF', null, KEY)
    expect(repeats(await twice<object>(send))).toBe(1)
    expect(await send()).toHaveProperty('alreadyRecorded')
    expect([await count('ledger'), await count('event_payments')]).toEqual([1, 1])
  })
  test('the store refuses a value outside the list, whoever writes it', async () => {
    await expect(payment({ source: 'venmo' })).rejects.toThrow(/incoming_payments_source_list/)
    await expect(payment({ matched_to_type: 'event' })).rejects.toThrow(/incoming_payments_matched_whole/)
  })
})

describe.skipIf(!URL_NAMED)('what is not booked, and why', () => {
  const nothing = async () => expect([await count('ledger'), await count('cash_enrollment_payments'), await count('event_payments')]).toEqual([0, 0, 0])
  const ELSEWHERE = randomUUID()

  test('a family that owes nothing, or has paid, is matched no payment by the daily runs', async () => {
    const p = await payment()
    for (const money of [{ owed: 0, paid: 0 }, { owed: 100, paid: 100 }, { owed: 100, paid: 120 }]) {
      Object.assign(h, money)
      expect((await matchZellePayments(TENANT, ACTOR)).matched).toBe(0)
      await sql("update incoming_payments set source = 'paypal' where id = $1", [p])
      expect((await matchPaypalPayments(TENANT)).matched).toBe(0)
      await sql("update incoming_payments set source = 'zelle' where id = $1", [p])
    }
    await nothing()
  })
  test('the bursar is refused a payment, an enrollment, an event or a family that is not there or not the tenant\'s', async () => {
    const p = await payment()
    const noDay = await add('events', { title: 'Talk', date: '2026-12-01' })
    const refused = [
      await matchPaymentToEnrollment(TENANT, USER, ELSEWHERE, enrollment), await matchPaymentToEnrollment(TENANT, USER, p, ELSEWHERE),
      await matchPaymentToEnrollment(OTHER, USER, p, enrollment), await matchPaymentToEvent(TENANT, USER, ELSEWHERE, event, family),
      await matchPaymentToEvent(TENANT, USER, p, ELSEWHERE, family), await matchPaymentToEvent(TENANT, USER, p, noDay, family),
      await matchPaymentToEvent(TENANT, USER, p, event, ELSEWHERE), await matchPaymentToEvent(OTHER, USER, p, event, family),
      await movePaymentToEvent(TENANT, USER, ELSEWHERE, event, family), await movePaymentToEvent(TENANT, USER, p, event, family),
    ]
    for (const [i, r] of refused.entries()) expect(r, String(i)).toHaveProperty('error')
    await nothing()
  })
  test('a payment is booked under the way it came', async () => {
    for (const source of ['zelle', 'paypal']) await matchPaymentToEnrollment(TENANT, USER, await payment({ source, reference_id: source }), enrollment)
    expect(await sql('select method, reference_id from cash_enrollment_payments order by method')).toEqual([{ method: 'paypal', reference_id: 'paypal' }, { method: 'zelle', reference_id: 'zelle' }])
  })
  test('a payment is moved to an event only where one matched payment holds its reference', async () => {
    const p = await payment()
    await matchPaymentToEnrollment(TENANT, USER, p, enrollment)
    const move = (to = event, of = family) => movePaymentToEvent(TENANT, USER, p, to, of)
    expect(await move(ELSEWHERE)).toHaveProperty('error')
    expect(await move(event, ELSEWHERE)).toHaveProperty('error')
    await sql("update cash_enrollment_payments set paypal_order_id = 'ORDER'")
    expect(await move()).toHaveProperty('error', expect.stringMatching(/not matched/))
    await sql("update cash_enrollment_payments set paypal_order_id = null, reference_id = 'OTHER'")
    expect(await move()).toHaveProperty('error', expect.stringMatching(/holds 0 payments/))
    await sql("update cash_enrollment_payments set reference_id = 'REF'")
    await sql('update incoming_payments set reference_id = null')
    expect(await move()).toHaveProperty('error', expect.stringMatching(/no reference/))
    expect([await count('cash_enrollment_payments'), await count('event_payments')]).toEqual([1, 0])
  })
  test('a Zelle for an event: a plain amount is taken, and what is wrong is named', async () => {
    const send = (over: { amount?: number; on?: string; ref?: string; to?: string; of?: string } = {}) =>
      recordZelleEventPayment(TENANT, USER, over.of ?? family, over.to ?? event, over.amount ?? 100, over.on ?? '2026-11-01', over.ref ?? 'REF', null, null)
    const past = await add('events', { title: 'Past', date: '2020-12-01', pay_until: '2020-12-01' })
    for (const [over, words] of [[{ amount: 0 }, /smallest/], [{ amount: NaN }, /smallest/], [{ amount: 10.005 }, /two decimal/], [{ ref: '  ' }, /Zelle ID/],
      [{ on: '1 Nov' }, /the day/], [{ on: '2026-11-01T00:00' }, /the day/], [{ to: past }, /no longer takes/], [{ of: ELSEWHERE }, /Family not found/]] as const) {
      expect(await send(over)).toHaveProperty('error', expect.stringMatching(words))
    }
    await nothing()
    for (const [i, amount] of [19.99, 4.35, 1.1].entries()) {
      expect(await paymentRefusal(TENANT, event, amount), String(amount)).toBeNull()
      expect(await send({ amount, ref: ` R${i} ` }), String(amount)).not.toHaveProperty('error')
    }
    expect(await send({ ref: 'R0' })).toHaveProperty('error', expect.stringMatching(/already recorded for an event/))
    expect((await sql('select amount, reference_id from event_payments order by reference_id')).map(r => [r.amount, r.reference_id])).toEqual([['19.99', 'R0'], ['4.35', 'R1'], ['1.10', 'R2']])
  })
  test('a donation is captured only by its own order, once', async () => {
    const [own, none] = [await donation({ paypal_order_id: 'ORDER' }), await donation()]
    const status = async (d: string, order: string, tenant = TENANT) => (await captureDonation(tenant, d, order)).status
    expect([await status(ELSEWHERE, 'ORDER'), await status(own, 'ORDER', OTHER), await status(own, 'OTHER'), await status(none, 'ORDER')]).toEqual([404, 404, 400, 400])
    expect(await count('incoming_payments')).toBe(0)
    expect([await status(own, 'ORDER'), await status(own, 'ORDER')]).toEqual([200, 409])
    expect(mails).toBe(1)
  })
})

describe.skipIf(!URL_NAMED)('a refund gives back what was paid, once', () => {
  // 100 of tuition, paid with its card fee as 103.
  const paidByCard = async (over: Record<string, unknown> = {}) => {
    const entry = randomUUID()
    await sql("insert into ledger values ($1, '103.00', 'CAP')", [entry])
    return add('cash_enrollment_payments', { enrollment_id: enrollment, amount: '100.00', method: 'paypal', paypal_order_id: 'ORDER', reference_id: 'CAP', transaction_id: entry, ...over })
  }
  const refund = (id: string, amount: number, press: string, kind: 'enrollment' | 'donation' = 'enrollment', tenant = TENANT) =>
    refundPayment(tenant, USER, kind, id, amount, press, ACTOR)
  const back = async () => (await sql('select amount from cash_enrollment_payments where amount < 0 order by created_at, amount desc')).map(r => r.amount)

  test('tuition is given back first and the card fee after it, never more than was paid', async () => {
    const p = await paidByCard()
    expect(await refund(p, 60, 'press-1')).toEqual({ refundId: 'REFUND-press-1', status: 'COMPLETED', amount: '60.00' })
    expect(await refund(p, 43.01, 'press-2')).toHaveProperty('error')
    expect(refundsAsked).toHaveLength(1)
    await refund(p, 43, 'press-3')
    expect(await back()).toEqual(['-60.00', '-40.00'])
    expect(await refund(p, 0.01, 'press-4')).toHaveProperty('error')
    expect(await sql('select amount from ledger order by amount')).toEqual([{ amount: '43.00' }, { amount: '60.00' }, { amount: '103.00' }])
  })
  test('one press sent twice at once is one refund and one entry', async () => {
    const p = await paidByCard()
    await twice(() => refund(p, 50, 'press-1'))
    expect([await count('paypal_refunds'), await count('ledger')]).toEqual([1, 2])
    expect(await back()).toEqual(['-50.00'])
  })
  test('a refund PayPal has not finished is booked when it has, and counts against the payment meanwhile', async () => {
    const p = await paidByCard()
    refundStatus = 'PENDING'
    await refund(p, 60, 'press-1')
    await settlePendingRefunds(TENANT)
    expect([await count('ledger'), await back()]).toEqual([1, []])
    expect(await refund(p, 60, 'press-2')).toHaveProperty('error')
    refundStatus = 'COMPLETED'
    await settlePendingRefunds(TENANT)
    await settlePendingRefunds(TENANT)
    expect(await back()).toEqual(['-60.00'])
    expect(await sql('select status, refunded_fee, transaction_id is not null as booked from paypal_refunds')).toEqual([{ status: 'COMPLETED', refunded_fee: '0.50', booked: true }])
  })
  test('a refund that failed gives nothing back and may be asked again', async () => {
    const p = await paidByCard()
    refundStatus = 'FAILED'
    await refund(p, 103, 'press-1')
    expect(await back()).toEqual([])
    refundStatus = 'COMPLETED'
    expect(await refund(p, 103, 'press-2')).toHaveProperty('status', 'COMPLETED')
    expect(await back()).toEqual(['-100.00'])
  })
  test('money not taken by this site\'s checkout, or another tenant\'s, is not refunded here', async () => {
    const byHand = await paidByCard({ paypal_order_id: null })
    expect(await refund(byHand, 10, 'press-1')).toHaveProperty('error')
    await sql('delete from cash_enrollment_payments')
    expect(await refund(await paidByCard(), 10, 'press-2', 'enrollment', randomUUID())).toHaveProperty('error')
    expect(refundsAsked).toEqual([])
  })
  test('a donation is refunded from the capture PayPal names, with no entry in the books', async () => {
    const from = await payment({ source: 'paypal', status: 'unmatched', reference_id: 'CAP' })
    const d = await donation({ status: 'received', paypal_order_id: 'ORDER', payment_id: from })
    expect(await refund(d, 100, 'press-1', 'donation')).toHaveProperty('status', 'COMPLETED')
    expect(refundsAsked).toEqual([['CAP', '100.00', 'press-1']])
    expect(await refund(d, 1, 'press-2', 'donation')).toHaveProperty('error')
    expect([await count('paypal_refunds'), await count('ledger')]).toEqual([1, 0])
  })
})

describe.skipIf(!URL_NAMED)('two imports at once', () => {
  test('a deposit is kept once and counted once, and no record id is left over', async () => {
    const deposit = [{ reference: 'REF', payer: 'Adam Example', amount: '100.00', day: '2026-11-01', receivedAt: new Date('2026-11-01T12:00:00Z'), noticeId: 'n' }]
    expect((await twice(() => importZelleDeposits(TENANT, deposit))).sort()).toEqual([0, 1])
    expect([await count('incoming_payments'), await count('registry')]).toEqual([1, 1])
  })
})

describe.skipIf(!URL_NAMED)('a capture is one payment, however it is learned of', () => {
  const REPORT = [{ transactionId: 'CAP', amount: '100.00', processingFee: '3.00', senderName: 'Adam Example', senderEmail: null, date: '2026-11-01', receivedAtUtc: new Date('2026-11-01T12:00:00Z') }]
  const paid = (over: Record<string, unknown>) => add('cash_enrollment_payments', { enrollment_id: enrollment, amount: '100.00', method: 'paypal', ...over })

  test('an enrollment capture answered twice is booked once', async () => {
    const press = () => captureEnrollmentOrder(TENANT, USER, enrollment, 'ORDER', null, ACTOR)
    expect((await press()).body).not.toHaveProperty('alreadyRecorded')
    expect((await press()).body).toMatchObject({ success: true, alreadyRecorded: true })
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([1, 1])
  })
  test('an order an event or a donation started is not tuition', async () => {
    await add('event_payments', { event_id: event, family_id: family, amount: '100.00', status: 'pending', paypal_order_id: 'EVENT' })
    await donation({ paypal_order_id: 'GIFT' })
    for (const order of ['EVENT', 'GIFT']) expect((await captureEnrollmentOrder(TENANT, USER, enrollment, order, null, ACTOR)).status).toBe(400)
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([0, 0])
  })
  test('a donation takes the row the import already made', async () => {
    const d = await donation({ paypal_order_id: 'ORDER' })
    await importPaypalTransactions(TENANT, REPORT)
    await captureDonation(TENANT, d, 'ORDER')
    expect(await sql('select status, matched_to_id from incoming_payments')).toEqual([{ status: 'matched', matched_to_id: d }])
  })
  test('a donation captured while the import reads it is received, on one row', async () => {
    const d = await donation({ paypal_order_id: 'ORDER' })
    const [captured] = await twice<unknown>(() => captureDonation(TENANT, d, 'ORDER'), () => importPaypalTransactions(TENANT, REPORT))
    expect(captured).toMatchObject({ status: 200, body: { success: true } })
    expect(await sql('select status, matched_to_id from incoming_payments')).toEqual([{ status: 'matched', matched_to_id: d }])
    expect([await count('registry'), mails]).toEqual([1, 1])
  })
  test('a capture two rows claim is named, and the import is not stopped by it', async () => {
    await paid({ reference_id: 'CAP' })
    const second = await paid({ paypal_order_id: 'ORDER' })
    expect(await fillMissingCaptures(TENANT)).toEqual([{ kind: 'enrollment', id: second, why: 'another payment already holds its capture' }])
  })
  test('the import leaves out what the checkout booked, for each of the three kinds', async () => {
    await paid({ reference_id: 'CAP' })
    expect(await importPaypalTransactions(TENANT, REPORT)).toBe(0)
    await sql('delete from cash_enrollment_payments')
    await add('event_payments', { event_id: event, family_id: family, amount: '100.00', status: 'paid', capture_id: 'CAP' })
    expect(await importPaypalTransactions(TENANT, REPORT)).toBe(0)
    await sql('delete from event_payments')
    await donation({ capture_id: 'CAP', status: 'received' })
    expect(await importPaypalTransactions(TENANT, REPORT)).toBe(0)
    await sql('delete from roster_donations')
    expect(await importPaypalTransactions(TENANT, REPORT)).toBe(1)
  })
  test('a waiting payment the checkout also booked is matched to that booking, and nothing is booked again', async () => {
    await payment({ source: 'paypal', reference_id: 'CAP' })
    await paid({ reference_id: 'CAP' })
    expect(await matchPaypalPayments(TENANT)).toEqual({ matched: 1, unmatched: 0 })
    expect([await count('ledger'), await count('cash_enrollment_payments')]).toEqual([0, 1])
  })
  test('rows stored under an order alone are given their capture, in both halves', async () => {
    const entry = randomUUID()
    await sql('insert into ledger values ($1, 100, null)', [entry])
    await paid({ paypal_order_id: 'ORDER', transaction_id: entry })
    expect(await fillMissingCaptures(TENANT)).toEqual([])
    expect(await sql('select reference_id from cash_enrollment_payments')).toEqual([{ reference_id: 'CAP' }])
    expect(await sql('select reference_id from ledger')).toEqual([{ reference_id: 'CAP' }])
    const p = await payment({ source: 'paypal', reference_id: 'ORDER', status: 'matched' })
    await donation({ paypal_order_id: 'ORDER', payment_id: p, status: 'receipted' })
    expect(await fillMissingCaptures(TENANT)).toEqual([])
    expect(await sql('select i.reference_id, d.capture_id from incoming_payments i join roster_donations d on d.payment_id = i.id')).toEqual([{ reference_id: 'CAP', capture_id: 'CAP' }])
  })
  test('a row PayPal cannot answer for is named, and another tenant\'s is not read', async () => {
    const mine = await paid({ paypal_order_id: 'GONE' })
    await paid({ paypal_order_id: 'GONE', tenant_id: OTHER })
    expect(await fillMissingCaptures(TENANT)).toEqual([{ kind: 'enrollment', id: mine, why: 'PayPal answers no capture for its order' }])
  })
})

export type { PoolClient }
