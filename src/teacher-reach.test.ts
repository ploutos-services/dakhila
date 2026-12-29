// WHAT A TEACHER AND A PARENT REACH (reach.ts, the bodies behind it): an evaluation is its class's teacher's, a classmate's
// contacts are the school's and that teacher's, and a form that does not show a field does not empty it.
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { RoleName } from './access-rule'
import type { Call } from './routes'

const h = vi.hoisted(() => ({ taught: new Set<string>(), family: null as string | null, ofFamily: new Set<string>(), update: vi.fn(), roster: vi.fn() }))
vi.mock('./lib/roster-roles', async real => ({
  ...await real<typeof import('./lib/roster-roles')>(), classIdsTaughtBy: async () => h.taught, classIdsOfFamily: async () => h.ofFamily,
}))
vi.mock('./access', async real => ({ ...await real<typeof import('./access')>(), ownFamilyOf: async () => h.family }))
vi.mock('./lib/eval-data', async real => ({
  ...await real<typeof import('./lib/eval-data')>(), evaluationClass: async () => 'mine', evaluationFamilyMayView: async () => h.family === 'f',
}))
vi.mock('./lib/class-roster', async real => ({ ...await real<typeof import('./lib/class-roster')>(), classRoster: h.roster }))
vi.mock('./lib/roster-families', async real => ({ ...await real<typeof import('./lib/roster-families')>(), updatePerson: h.update }))
vi.mock('./lib/roster-person-family', async real => ({
  ...await real<typeof import('./lib/roster-person-family')>(), personRoleAndFamily: async () => ({ role: 'boy', familyId: 'f', email: 'child@example.test' }),
}))
vi.mock('./lib/db', () => ({ db: { transaction: async (f: (tx: unknown) => unknown) => f({}) } }))

const { classTeacher, evaluationReader, classRows } = await import('./reach')
const { may } = await import('./access')
const { EVALUATION_ROUTES } = await import('./evaluations')
const { CLASS_READ_ROUTES } = await import('./class-reads')
const { updatePersonAct } = await import('./lib/roster-person-acts')

const call = (active: RoleName[], over: Record<string, unknown> = {}) => ({
  tenant: { id: 't' }, store: {}, params: { id: 'mine' }, query: {}, body: {}, caller: { userId: 'u', email: 'me@example.test', active }, ...over,
}) as unknown as Parameters<typeof classRows>[0]

beforeEach(() => { h.taught = new Set(['mine']); h.family = null; h.ofFamily = new Set(); h.update.mockReset(); h.roster.mockReset() })

describe('an evaluation', () => {
  const save = classTeacher('placement.write', c => (c.body as { classId?: string }).classId ?? null)
  test('is written by a teacher of its class, and by no other teacher', async () => {
    expect(await save(call(['teacher'], { body: { classId: 'mine' } }))).toMatchObject({ taught: new Set(['mine']) })
    expect(await save(call(['teacher'], { body: { classId: 'other' } }))).toBeNull()
    expect(await save(call(['teacher']))).toBeNull()
    expect(await save(call(['family'], { body: { classId: 'mine' } }))).toBeNull()
    expect(await save(call(['principal'], { body: { classId: 'other' } }))).toBe('all')
  })
  test('is read by a teacher of its class, its family and the principal', async () => {
    expect(await evaluationReader(call(['teacher']))).toMatchObject({ taught: new Set(['mine']) })
    h.taught = new Set(['other'])
    expect(await evaluationReader(call(['teacher']))).toBeNull()
    h.family = 'f'
    expect(await evaluationReader(call(['family']))).toMatchObject({ taught: new Set() })
    expect(await evaluationReader(call(['principal']))).toBe('all')
  })
  test.each(['evaluation.approveLanguage', 'evaluation.return', 'evaluation.board', 'evaluation.status', 'evaluation.languageUpdates', 'evaluation.submittedIds'])(
    '%s is the principal\'s', async id => {
      const { reach } = EVALUATION_ROUTES.find(r => r.operationId === id)!
      expect(await reach(call(['teacher']))).toBeNull()
      expect(await reach(call(['principal']))).toBe('all')
    })
})

describe('a class\'s page', () => {
  const student = (n: string, familyId: string) => ({ personId: n, name: n, familyId, familyNumber: 1, email: `${n}@example.test`, phone: '1' })
  const ask = async (active: RoleName[]) => {
    h.roster.mockResolvedValue({
      cls: { id: 'mine' }, joined: { refusal: null }, families: [{ id: 'g' }], columns: { email: true, phone: true },
      students: [student('own', 'f'), student('classmate', 'g')],
    })
    const c = call(active)
    const reach = await classRows(c)
    const a = await CLASS_READ_ROUTES.find(r => r.operationId === 'class.roster')!
      .handle({ ...c, reach, holds: (p: Parameters<typeof may>[1]) => p !== 'roster.delete' && may(c.caller, p) } as unknown as Call)
    return a.body as { students: { name: string; email: string | null; phone: string | null; familyId: string | null }[]; columns: { email: boolean }; mayEvaluate: boolean; families: unknown[] }
  }
  test('a parent is handed the names, and no classmate\'s contacts', async () => {
    h.taught = new Set(); h.family = 'f'; h.ofFamily = new Set(['mine'])
    const page = await ask(['family'])
    expect(page.students).toEqual([
      expect.objectContaining({ name: 'own', email: 'own@example.test', familyId: 'f' }),
      expect.objectContaining({ name: 'classmate', email: null, phone: null, familyId: null, familyNumber: null }),
    ])
    expect(page).toMatchObject({ columns: { email: false, phone: false }, mayEvaluate: false, families: [] })
  })
  test('a teacher whose own child is in another teacher\'s class is a parent there', async () => {
    h.taught = new Set(['other']); h.family = 'f'; h.ofFamily = new Set(['mine'])
    const page = await ask(['teacher', 'family'])
    expect(page.students[1]).toMatchObject({ email: null })
    expect(page.mayEvaluate).toBe(false)
  })
  test('the class\'s teacher is handed every contact, and may evaluate', async () => {
    const page = await ask(['teacher'])
    expect(page.students[1]).toMatchObject({ email: 'classmate@example.test', phone: '1', familyId: 'g' })
    expect(page.mayEvaluate).toBe(true)
  })
})

describe('a person\'s form', () => {
  const saved = async (fields: Record<string, string>) => {
    expect(await updatePersonAct('t', 'u', { personId: 'p', firstName: 'A', ...fields })).toEqual({ ok: true })
    return h.update.mock.calls[0]![2]
  }
  test('a field it did not send is not written', async () => {
    expect(await saved({ lastName: 'B', birthDate: '2015-01-02', preferredLanguage: 'hindi', guardian: '1' }))
      .toEqual({ firstName: 'A', lastName: 'B', birthDate: '2015-01-02', preferredLanguage: 'hindi', guardian: 1 })
  })
  test('a field sent empty is emptied', async () => {
    expect(await saved({ email: '', phone: ' ' })).toEqual({ firstName: 'A', email: null, phone: null })
  })
})
