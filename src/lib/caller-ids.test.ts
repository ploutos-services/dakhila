// AN ID IN A REQUEST IS THE CALLER'S WORD. Each act below is handed an id that is not the caller's to use, and writes
// nothing. The store is a recorder: it keeps every statement and answers the rows a test hands it.
import { beforeEach, describe, expect, test } from 'vitest'
import { usePorts, type Ports } from '../ports'
import { fakePorts } from '../ports-fake'
import {
  deleteRelationship, endRelationshipRow, getPersonById, getRelationshipsByPerson, relationshipPeople, updateGenealogyPerson,
} from './genealogy'
import { donationReceipt } from './donation-receipt'
import { matchPaymentToDonation } from './bursar'
import { updateFamilyAddressAct } from './roster-person-acts'
import { saveFamilyEnrollment } from './family-enrollment-writes'
import { checkZelleForFamily } from './zelle'
import { assignStudentToClass, removeTeacherFromClasses, swapClassAssignment } from './roster-class-writes'
import { rosterClassLabelParts } from './classroom-roster'
import { markRehearsalSent, setRehearsalGoogleEvent, setWithdrawKeys } from './rehearsal-writes'
import { enrollmentFamilyId } from './enrollment-family'
import { captureDonation, donationOrder } from './paypal-doors'
import { FAKE_RULES } from '../ports-fake'
import { FOLLOW_UP_ROUTES } from '../follow-up'
import type { Asker } from '../reach'
import type { Call } from '../routes'
import { db } from './db'
import { deleteUnusedEventType, renameEventTypeTo } from './roster-calendar-writes'

const TENANT = 'tenant-a'
type Statement = { text: string; values: unknown[] }
let ran: Statement[] = []
let rowsFor: (s: Statement) => unknown[][] = () => []

const pool = {
  query: async (q: string | { text: string }, values: unknown[] = []) => {
    const s = { text: (typeof q === 'string' ? q : q.text).toLowerCase(), values }
    ran.push(s)
    return { rows: rowsFor(s) }
  },
}
const writes = () => ran.filter(s => /^(insert|update|delete)/.test(s.text))

let deposits: { reference: string; payer: string; amount: string; day: string; receivedAt: Date }[] = []
beforeEach(() => {
  ran = []
  rowsFor = () => []
  usePorts(fakePorts({
    pool: pool as unknown as Ports['pool'],
    deposits: { since: async () => deposits } as unknown as Ports['deposits'],
    tenants: { ...fakePorts().tenants, byId: async () => ({ timezone: 'UTC' }) } as unknown as Ports['tenants'],
  }))
})

describe('the family tree, by id', () => {
  test('every read and write of a person or a relationship names the tenant', async () => {
    await getPersonById(TENANT, 'p')
    await getRelationshipsByPerson(TENANT, 'p')
    await relationshipPeople(TENANT, 'r')
    await endRelationshipRow(TENANT, 'r', 'divorced', null)
    await updateGenealogyPerson(TENANT, 'p', { firstName: 'X' } as Parameters<typeof updateGenealogyPerson>[2])
    await deleteRelationship(TENANT, 'r')
    expect(ran.length).toBeGreaterThanOrEqual(6)
    for (const s of ran) {
      expect(s.text).toContain('"tenant_id" = ')
      expect(s.values).toContain(TENANT)
    }
  })
})

describe('the follow-up tracker, for a caller who is not a roster writer', () => {
  const year = FOLLOW_UP_ROUTES.find(r => r.operationId === 'followUp.year')!
  const ask = async () => {
    const call = {
      store: db, tenant: { id: TENANT }, params: { year: '2026' }, query: {}, body: null,
      caller: { userId: 'u', email: 'parent@example.test', tenantId: TENANT, slug: 'school', active: [] },
    } as unknown as Call
    return year.handle({ ...call, reach: (await year.reach(call as Asker))! })
  }

  test('a parent reads their own family only', async () => {
    rowsFor = s => /from "persons"/.test(s.text) ? [['own-family']] : []
    await ask()
    const [who, ...reads] = ran
    expect(who.values).toContain('parent@example.test')
    expect(reads).toHaveLength(2)
    for (const s of reads) expect(s.values).toEqual(expect.arrayContaining([TENANT, 'own-family']))
  })
  test('a caller with no family reads nothing', async () => {
    expect(await ask()).toMatchObject({ body: { lastEnrolled: [], familyId: null, rows: [], familyIds: [] } })
    expect(ran).toHaveLength(1)
  })
})

describe('the school day and the holiday', () => {
  test('neither is renamed or deleted', async () => {
    for (const id of [FAKE_RULES.calendar.eventTypes.schoolDay, FAKE_RULES.calendar.eventTypes.holiday]) {
      expect(await renameEventTypeTo(TENANT, id, 'Other')).toEqual({ error: 'School day and holiday cannot be renamed.' })
      expect(await deleteUnusedEventType(TENANT, id)).toEqual({ error: 'School day and holiday cannot be deleted.' })
    }
    expect(writes()).toEqual([])
  })
})

describe('a class, a rehearsal, an enrollment and a donation, by id', () => {
  test('every read and write names the tenant, and a donation of another tenant is not found', async () => {
    await removeTeacherFromClasses(TENANT, ['c'], 'p')
    await rosterClassLabelParts(TENANT, ['c'])
    await markRehearsalSent(TENANT, 'e', 'invited')
    await setRehearsalGoogleEvent(TENANT, 'e', 'g')
    await setWithdrawKeys(TENANT, 'e', [{ personId: 'p', key: 'k' }])
    await enrollmentFamilyId(TENANT, 'enr')
    expect((await donationOrder(TENANT, 'don')).status).toBe(404)
    expect((await captureDonation(TENANT, 'don', 'order')).status).toBe(404)
    expect(ran).toHaveLength(8)
    for (const s of ran) {
      expect(s.text).toContain('"tenant_id" = ')
      expect(s.values).toContain(TENANT)
    }
  })
})

describe('a student put in a class, or moved to another', () => {
  const acts: [string, () => Promise<boolean>][] = [
    ['put in', () => assignStudentToClass(TENANT, 's', 'c')],
    ['moved', () => swapClassAssignment(TENANT, 'e', 's', 'c')],
  ]
  /** The store holds the student, the class, or both, as the tenant's own. */
  const holding = (...tables: string[]) => { rowsFor = s => tables.some(t => s.text.includes(`from "${t}"`)) ? [['x']] : [] }

  test.each(acts)('%s: another tenant\'s student or class writes nothing', async (_, act) => {
    for (const held of [[], ['persons'], ['roster_available_classes']]) {
      holding(...held)
      expect(await act()).toBe(false)
    }
    expect(writes()).toEqual([])
    for (const s of ran) expect(s.values).toContain(TENANT)
  })
  test.each(acts)('%s: the tenant\'s own student and class are written', async (_, act) => {
    holding('persons', 'roster_available_classes')
    expect(await act()).toBe(true)
    expect(writes().at(-1)!.text).toContain('insert into "roster_enrollments"')
  })
})

describe('a person\'s address', () => {
  test('an address saved names the tenant in every statement, and its history names the editor', async () => {
    const logged: unknown[][] = []
    usePorts(fakePorts({
      pool: pool as unknown as Ports['pool'],
      records: { ...fakePorts().records, logChanges: async (...a: unknown[]) => { logged.push(a) } } as unknown as Ports['records'],
    }))
    rowsFor = s => /from "persons"/.test(s.text) ? [['a@example.test', 'mother', 'fam']]
      : /select "mother_id", "father_id" from "roster_families"/.test(s.text) ? [['p', null]]
      : /from "roster_families"/.test(s.text) ? [Array(20).fill(null)] : []
    expect(await updateFamilyAddressAct(TENANT, 'u', { personId: 'p', addr1: '1 Main St' })).toEqual({ ok: true })
    expect(writes()).toHaveLength(1)
    for (const s of ran.filter(s => /"/.test(s.text))) expect(s.values).toContain(TENANT)
    expect(logged.map(([, ...said]) => said)).toEqual([['p', 'u', { 'family.addr1': [null, '1 Main St'] }]])
  })
})

describe('an enrollment\'s students', () => {
  test('a student who is not a live person of the family refuses the whole list', async () => {
    expect(await saveFamilyEnrollment(TENANT, 'fam', 2026, ['stranger'])).toEqual({ error: 'One or more of these students are not in this family.' })
    expect(ran[0].values).toEqual(expect.arrayContaining([TENANT, 'fam', 'stranger']))
    expect(writes()).toEqual([])
  })
})

describe('a deposit a family asks about', () => {
  test('one another payment holds is not described and not booked', async () => {
    deposits = [{ reference: 'REF', payer: 'SOMEBODY ELSE', amount: '100.00', day: '2026-11-01', receivedAt: new Date('2026-11-01T12:00:00Z') }]
    // Nothing booked to this enrollment; the reference is held by a payment of the school.
    rowsFor = s => /from "cash_enrollment_payments"/.test(s.text) && s.values.includes('REF') ? [['REF']] : []
    expect(await checkZelleForFamily(TENANT, 'enr', '2026-10-01', 'Somebody Else', 'office')).toEqual({ status: 'not_found' })
    expect(ran.some(s => s.values.includes('REF'))).toBe(true)
    expect(writes()).toEqual([])
  })
  test('one whose payer shares only one name is not booked', async () => {
    deposits = [{ reference: 'REF', payer: 'SOMEBODY ELSE', amount: '100.00', day: '2026-11-01', receivedAt: new Date('2026-11-01T12:00:00Z') }]
    for (const typed of ['Another Else', 'Else', 'Somebody Other', '']) {
      expect(await checkZelleForFamily(TENANT, 'enr', '2026-10-01', typed, 'office')).toEqual({ status: 'not_found' })
    }
    expect(ran).toEqual([])
  })
  describe('a family\'s own check', () => {
    const PAYER = 'SOMEBODY ELSE'
    const ENROLLED = '2026-10-01T12:00:00Z'
    let history: { field: string; changedAt: Date }[] = []
    let addedAt = '2025-01-01T00:00:00Z'
    beforeEach(() => {
      history = []
      addedAt = '2025-01-01T00:00:00Z'
      usePorts(fakePorts({
        pool: pool as unknown as Ports['pool'],
        deposits: { since: async () => deposits } as unknown as Ports['deposits'],
        records: { changes: async () => history } as unknown as Ports['records'],
      }))
    })
    const asks = (typed: string, asker: 'family' | 'office', names: [string, string][]) => {
      const parents = names.map(([first, last], i) => [`parent-${i}`, first, last, addedAt, ENROLLED])
      deposits = [{ reference: 'REF', payer: PAYER, amount: '100.00', day: '2026-11-01', receivedAt: new Date('2026-11-01T12:00:00Z') }]
      rowsFor = s => /from "family_enrollments" inner join "roster_families"/.test(s.text) ? parents
        : /from "cash_enrollment_payments"/.test(s.text) && s.values.includes('REF') ? [['REF']] : []
      return checkZelleForFamily(TENANT, 'enr', '2026-10-01', typed, asker)
    }
    /** The name was let through: the deposit under it was looked for among the school's payments, which hold it here. */
    const lookedFor = () => ran.some(s => s.values.includes('REF'))

    test('another payer\'s name takes nothing, and only the parents were read', async () => {
      expect(await asks(PAYER, 'family', [['Adam', 'Example'], ['Beth', 'Else']])).toEqual({ status: 'not_found' })
      expect(ran).toHaveLength(1)
      expect(ran[0].values).toEqual(expect.arrayContaining([TENANT, 'enr']))
    })
    test('one parent\'s first name with the other\'s last name is nobody\'s', async () => {
      await asks(PAYER, 'family', [['Somebody', 'Example'], ['Beth', 'Else']])
      expect(lookedFor()).toBe(false)
    })
    test('a family with no parent on its record takes nothing', async () => {
      await asks(PAYER, 'family', [])
      expect(lookedFor()).toBe(false)
    })
    test('a parent\'s own name goes on to the deposit', async () => {
      await asks('Somebody Else', 'family', [['Adam', 'Example'], ['Somebody', 'Else']])
      expect(lookedFor()).toBe(true)
    })
    test.each(['firstName', 'lastName'])('a parent whose %s was changed after the enrollment takes nothing', async field => {
      history = [{ field, changedAt: new Date('2026-10-02T00:00:00Z') }]
      expect(await asks('Somebody Else', 'family', [['Somebody', 'Else']])).toEqual({ status: 'not_found' })
      expect(lookedFor()).toBe(false)
    })
    test('a name changed before the enrollment, or another field after it, stops nothing', async () => {
      history = [{ field: 'phone', changedAt: new Date('2026-10-02T00:00:00Z') }, { field: 'lastName', changedAt: new Date('2026-09-30T00:00:00Z') }]
      await asks('Somebody Else', 'family', [['Somebody', 'Else']])
      expect(lookedFor()).toBe(true)
    })
    test('a parent added after the enrollment takes nothing', async () => {
      addedAt = '2026-10-02T00:00:00Z'
      await asks('Somebody Else', 'family', [['Somebody', 'Else']])
      expect(lookedFor()).toBe(false)
    })
    test('a history too long to read whole counts as changed', async () => {
      history = Array.from({ length: 500 }, () => ({ field: 'phone', changedAt: new Date('2026-10-02T00:00:00Z') }))
      await asks('Somebody Else', 'family', [['Somebody', 'Else']])
      expect(lookedFor()).toBe(false)
    })
    test('the office may check any name', async () => {
      history = [{ field: 'lastName', changedAt: new Date('2026-10-02T00:00:00Z') }]
      await asks('Somebody Else', 'office', [])
      expect(lookedFor()).toBe(true)
    })
  })
})

describe('a payment matched to a donation', () => {
  test('one no longer waiting is refused, and the donation is not touched', async () => {
    expect(await matchPaymentToDonation(TENANT, 'pay', 'don')).toEqual({ error: 'This payment is no longer waiting to be matched.' })
    expect(writes().map(s => s.text)).toEqual([expect.stringContaining('update "incoming_payments"')])
    expect(ran.at(-1)!.text).toBe('rollback')
  })
})

describe('a donation\'s receipt', () => {
  test('a name is text in the letter, never markup', async () => {
    const r = await donationReceipt(TENANT, { donorName: '<b>A</b>', amount: 5, lines: [{ label: 'Date', value: '<i>today</i>' }] })
    expect(String(r.html)).toContain('Dear &lt;b&gt;A&lt;/b&gt;,')
    expect(String(r.html)).toContain('Date: &lt;i&gt;today&lt;/i&gt;')
    expect(r.text).toContain('Dear <b>A</b>,')
  })
})
