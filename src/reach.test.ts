// WHO MAY, ASKED OF THE ROUTE TABLE ITSELF. The store is a recorder that answers the rows a test hands it.
import { beforeEach, describe, expect, test } from 'vitest'
import { decidesItself } from '../scripts/check-imports'
import { GIVEN_ROLES, ROLE_BUNDLES, permitted, type RoleName } from './access-rule'
import { db } from './lib/db'
import { usePorts, type Ports } from './ports'
import { fakePorts } from './ports-fake'
import { addressReader, anyOf, familyMember, permissionOrFamily, rosterRows, type Asker } from './reach'
import { NOTHING } from './reached'
import { ROUTES, type Route } from './routes'
import { RUN_REACH } from './runs'

const TENANT = 'tenant-a'
const ME = 'me@example.test'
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
beforeEach(() => {
  ran = []
  rowsFor = () => []
  usePorts(fakePorts({ pool: pool as unknown as Ports['pool'] }))
})

const route = (operationId: string): Route => ROUTES.find(r => r.operationId === operationId)!
const call = (active: RoleName[], more: Partial<Asker> = {}): Asker => ({
  store: db, tenant: { id: TENANT, slug: 'school' }, params: { slug: 'school', id: 'x' }, query: {}, body: {}, raw: '', headers: {}, actor: null,
  caller: { userId: 'u', email: ME, tenantId: TENANT, slug: 'school', active }, ...more,
} as unknown as Asker)

const forPersons = ROUTES.filter(r => !r.publicDoor && !(r.runs?.length && r.permission === null && !r.alsoAllowed) && r.operationId !== 'proof.roundTrip')

describe('every operation a person may call', () => {
  test('one that names a permission and nobody else refuses a caller without it, and reads nothing to decide', async () => {
    const plain = forPersons.filter(r => r.permission && !r.alsoAllowed)
    expect(plain.length).toBeGreaterThan(90)
    for (const r of plain) expect(await r.reach(call([])), r.operationId).toBeNull()
    expect(ran).toEqual([])
  })
  test('a role that holds the permission is admitted, whichever role it is', async () => {
    for (const r of forPersons) for (const role of GIVEN_ROLES) {
      if (r.permission && permitted([role], r.permission)) expect(await r.reach(call([role])), `${role} on ${r.operationId}`).not.toBeNull()
    }
  })
  test('the family tree is read by a person in it only where the tenant keeps one', async () => {
    let kept = false
    const ROW = Array.from({ length: 80 }, () => '2026-01-01')   // a value for every column, whatever the select names
    rowsFor = s => s.text.includes('person_relationships') ? (kept ? [ROW] : []) : [ROW]
    expect(await route('genealogy.tree').reach(call([]))).toBeNull()
    kept = true
    expect(await route('genealogy.tree').reach(call([]))).not.toBeNull()
  })
  test('a body asks only for the permissions its route declares', () => {
    for (const r of ROUTES) {
      for (const [, p] of r.handle.toString().matchAll(/\.holds\(["']([a-z.]+)["']\)/g)) expect(r.alsoAsks, r.operationId).toContain(p)
    }
  })
  // Held in contract/who-may.txt, so an operation opened to one more role, or closed to one, is a changed line in the commit that
  // did it. After a change that is meant: npx vitest run src/reach.test.ts -u
  test('reaches every row for the roles contract/who-may.txt says', async () => {
    // A teacher's own classes are those of the school year, which needs the tenant's zone.
    const tenants = { ...fakePorts().tenants, byId: async () => ({ id: TENANT, timezone: 'UTC' }) } as unknown as Ports['tenants']
    usePorts(fakePorts({ pool: pool as unknown as Ports['pool'], tenants }))
    const lines: string[] = []
    for (const r of forPersons) {
      const all: RoleName[] = []
      // A role alone, over a store that holds nothing: what it reaches is by the role and by no row.
      for (const role of Object.keys(ROLE_BUNDLES) as RoleName[]) if (await r.reach(call([role], { body: { fields: {} } })) === 'all') all.push(role)
      lines.push(`${r.operationId}: ${[all.join(', '), r.alsoAllowed].filter(Boolean).join('; also ')}`)
    }
    await expect(lines.sort().join('\n') + '\n').toMatchFileSnapshot('../contract/who-may.txt')
  })
  test('one with no permission says who else may', () => {
    for (const r of forPersons.filter(r => r.permission === null)) expect(r.alsoAllowed, r.operationId).toBeTruthy()
  })
})

describe('the eight that refuse in their own words', () => {
  test.each([
    ['person.addSpouse', 'Forbidden'], ['person.updateFamilyAddress', 'Forbidden'], ['person.update', 'Forbidden'], ['person.addChild', 'Forbidden'],
    ['text.send', 'Texting families is for the principal.'], ['text.unread', 'Unread texts are for the principal.'],
    ['text.markRead', 'Unread texts are for the principal.'], ['call.parent', 'Calling parents is for the school’s staff.'],
  ])('%s', (id, words) => expect(route(id).refusal).toBe(words))
})

/** The persons the store holds: `person` for a read by id, `caller` for a read by the caller's address. */
type P = { email?: string; role: string | null; familyId: string | null }
const holding = (person: P | null, caller: P | null) => (s: Statement): unknown[][] => {
  if (!/from "persons"/.test(s.text)) return []
  const byAddress = s.values.some(v => typeof v === 'string' && v.toLowerCase() === ME)
  const p = byAddress ? caller : person
  if (!p) return []
  const cols = s.text.slice(0, s.text.indexOf(' from ')).split(',')
  return [cols.map(c => /"family_id"/.test(c) ? p.familyId : /"role"/.test(c) ? p.role : /"email"/.test(c) ? p.email ?? ME : null)]
}
const form = (fields: Record<string, string>) => ({ body: { fields } })

describe.each(['person.addSpouse', 'person.update', 'person.addChild'])('%s', id => {
  const ask = (active: RoleName[], person: P | null, caller: P | null) => {
    rowsFor = holding(person, caller)
    return route(id).reach(call(active, form({ personId: 'p' })))
  }
  test('a parent of the person\'s family', async () =>
    expect(await ask([], { role: 'boy', familyId: 'f' }, { role: 'mother', familyId: 'f' })).toMatchObject({ family: 'f' }))
  test('a child of the family, another family\'s parent and a stranger are refused', async () => {
    for (const caller of [{ role: 'girl', familyId: 'f' }, { role: 'father', familyId: 'g' }, null]) {
      expect(await ask([], { role: 'boy', familyId: 'f' }, caller)).toBeNull()
    }
  })
  test('a person with no family is nobody\'s to edit but a roster writer\'s', async () => {
    expect(await ask([], { role: 'mother', familyId: null }, { role: 'mother', familyId: null })).toBeNull()
    expect(await ask(['principal'], { role: 'mother', familyId: null }, null)).toBe('all')
  })
  test('a person who is not there is for the act to say', async () => expect(await ask([], null, null)).toEqual(NOTHING))
})

describe('person.updateFamilyAddress', () => {
  const ask = (active: RoleName[], fields: Record<string, string>, person: P | null, caller: P | null) => {
    rowsFor = holding(person, caller)
    return route('person.updateFamilyAddress').reach(call(active, form(fields)))
  }
  test('a parent, for their own family, named or found by the person', async () => {
    const parent = { role: 'father', familyId: 'f' }
    expect(await ask([], { familyId: 'f' }, null, parent)).toMatchObject({ family: 'f' })
    expect(await ask([], { personId: 'p' }, { role: 'boy', email: 'x@example.test', familyId: 'f' }, parent)).toMatchObject({ family: 'f' })
  })
  test('another family, and a child of the family, are refused', async () => {
    expect(await ask([], { familyId: 'g' }, null, { role: 'father', familyId: 'f' })).toBeNull()
    expect(await ask([], { familyId: 'f' }, null, { role: 'boy', familyId: 'f' })).toBeNull()
  })
  test('with no family yet: a parent for themselves, and nobody for another', async () => {
    expect(await ask([], { personId: 'p' }, { role: 'mother', email: ME, familyId: null }, null)).toEqual(NOTHING)
    expect(await ask([], { personId: 'p' }, { role: 'mother', email: 'x@example.test', familyId: null }, null)).toBeNull()
    expect(await ask([], { personId: 'p' }, { role: 'boy', email: ME, familyId: null }, null)).toBeNull()
  })
})

describe('a family reaches its own rows and no other family\'s', () => {
  const parent: P = { role: 'mother', familyId: 'f' }
  beforeEach(() => { rowsFor = holding(null, parent) })
  const about = (family: string | null | undefined, active: RoleName[] = []) => permissionOrFamily('roster.read', () => family)(call(active))

  test('the permission reaches every row; the family itself its own; another family, or none, is refused', async () => {
    expect(await about('g', ['principal'])).toBe('all')
    expect(await about('f')).toMatchObject({ family: 'f' })
    expect(await about('g')).toBeNull()
    expect(await about(null)).toBeNull()
  })
  test('a caller of no family does not match a record of no family', async () => {
    rowsFor = () => []
    expect(await about(null)).toBeNull()
    expect(await about('f')).toBeNull()
  })
  test('a record that is not there is for the body to say', async () => expect(await about(undefined)).toEqual(NOTHING))
  test('every operation that names a family in its path refuses another family\'s parent', async () => {
    const named = forPersons.filter(r => r.reach.toString() === permissionOrFamily('roster.read', () => null).toString() && r.path.includes('/families/'))
    expect(named.length).toBeGreaterThan(2)
    for (const r of named) {
      expect(await r.reach(call([], { params: { slug: 'school', id: 'g' } })), r.operationId).toBeNull()
      expect(await r.reach(call([], { params: { slug: 'school', id: 'f' } })), r.operationId).toMatchObject({ family: 'f' })
    }
  })
  test('one who belongs to no family is no family member', async () => {
    expect(await familyMember(call([]))).toMatchObject({ family: 'f' })
    rowsFor = () => []
    expect(await familyMember(call([]))).toBeNull()
  })
  test('a parent who teaches nothing reads their own family and no student beside it', async () =>
    expect(await rosterRows(call([]))).toMatchObject({ family: 'f', students: [] }))
})

describe('one permission of several', () => {
  test('is enough, and none is not', async () => {
    const either = anyOf('roster.read', 'bursar.write')
    expect(await either(call(['accounting']))).toBe('all')
    expect(await either(call(['teacher']))).toBeNull()
  })
  test('addresses need google.read, and contacts roster.read beside it', async () => {
    const contacts = { body: { with: ['contact'] } }
    expect(await addressReader(call([]))).toBeNull()
    expect(await addressReader(call(['teacher']))).toBe('all')
    expect(await addressReader(call(['teacher'], contacts))).toBeNull()
    expect(await addressReader(call(['principal'], contacts))).toBe('all')
  })
})

describe('a run', () => {
  test('the course links reach the classes and an own address alone', () => {
    expect(RUN_REACH['course-links']).toBe(NOTHING)
    expect(Object.entries(RUN_REACH).filter(([, r]) => r !== 'all').map(([n]) => n)).toEqual(['course-links'])
  })
})

describe('the gate', () => {
  const routes = 'export const X_ROUTES: Route[] = []\n'
  test('a file that declares routes may not import what decides', () => {
    for (const spec of ['./access', './access-rule']) expect(decidesItself(routes, spec)).toMatch(/may not decide/)
    expect(decidesItself(routes, './reach')).toBeNull()
    expect(decidesItself('export const reach = 1\n', './access')).toBeNull()
  })
})
