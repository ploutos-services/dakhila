// A TEACHER'S ACCOUNT WHOSE LETTER FAILS (teacher-account-provision.ts): the account is made and its only password was in the
// letter, so the answer names the account and says what to do.
import { expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ mail: null as Error | null, kept: [] as unknown[] }))
vi.mock('./db', () => {
  const rows = (v: unknown[]) => { const c: Record<string, unknown> = { then: (ok: (v: unknown) => void) => ok(v) }; for (const k of ['from', 'innerJoin', 'leftJoin', 'where', 'limit']) c[k] = () => c; return c }
  return { db: { select: (of: object) => rows('firstName' in of ? [{ id: 'p', firstName: 'Ann', lastName: 'Example', email: 'ann@home.test', phone: null, classroomEmail: null }] : []) } }
})
vi.mock('./teacher-account', () => ({ chooseAddress: () => 'ann@school.test', takenAddresses: async () => new Set(), createGoogleAccount: async () => ({ address: 'ann@school.test', password: 'x' }) }))
vi.mock('./teacher-classroom-address', () => ({ teacherClassroomAddress: () => null, assignedTeacherClassroomAddresses: async () => [] }))
vi.mock('./rules-context', () => ({ tenantRules: async () => ({ codes: { teacherAddresses: [] } }) }))
vi.mock('./roster-families', () => ({ updatePerson: async (...a: unknown[]) => { h.kept.push(a[2]) } }))
vi.mock('./teacher-account-email', () => ({ teacherAccountEmail: () => ({ subject: 's', html: 'h', cidLogo: null }) }))
vi.mock('./roster-public-url', () => ({ requireTenant: async () => ({}), teacherAccountHelpUrl: async () => 'u', rosterPublicUrl: async () => 'u' }))
vi.mock('./google-school', () => ({ leadTeacherEmail: async () => 'lead@school.test' }))
vi.mock('./role-mailbox', () => ({ workspaceDomain: async () => 'school.test' }))
vi.mock('./school-words', () => ({ schoolWord: async () => '', teacherMailWords: async () => ({}) }))
vi.mock('./mail', () => ({ sendEmail: async () => { if (h.mail) throw h.mail } }))
const { provisionTeacherAccount } = await import('./teacher-account-provision')
const provision = () => provisionTeacherAccount('t', 'p', 2026, { person: { userId: 'u' } })

test('the letter sent: the address and where it went', async () => {
  expect(await provision()).toEqual({ address: 'ann@school.test', sentTo: 'ann@home.test' })
})
test('the letter refused: the account is kept, and the answer says it is made and how to give it a password', async () => {
  h.mail = new Error('the mail service refused'); h.kept = []
  const { error, sentTo } = await provision()
  expect(error).toMatch(/^The account ann@school\.test is made, but .*the mail service refused.*Set a new password/)
  expect(sentTo).toBeUndefined()
  expect(h.kept).toEqual([{ classroomEmail: 'ann@school.test' }])
})
