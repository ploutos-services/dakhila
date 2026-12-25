// THE ROSTER'S PERSON, STUDENT AND ROLE READS, each with its who-may. The reader keeps its words and its layout.
import { may, scopeOfCaller } from './access'
import { reaches } from './lib/roster-scope'
import type { PersonCall, Route } from './routes'
import { notFound, ok, S } from './op'
import { personsPage } from './lib/roster-persons-list'
import { studentsForList } from './lib/roster-students'
import { tenantRoles } from './lib/roster-roles'
import { getFamily, getFamilyMembers, getFieldHistory, getPersonByEmail, getPersonById } from './lib/roster-families'
import { studentClassHistory, teachingHistory } from './lib/roster-person-history'
import { joinedIndex } from './lib/student-joined'
import { newsletterRows, personCourseIds, tenantHasNewsletters } from './lib/newsletters-store'
import { storePersonNames } from './lib/person-names-store'
import { runThreeUniverses } from './lib/three-universes-load'
import { volunteerHistory } from './lib/volunteering'
import { eventHistory } from './lib/events'
import { tenantRules } from './lib/rules-context'
import { academicYearOf, todayOf } from './lib/year-context'
import { gradeLabel, personAge } from './lib/enrollment'
import { enrolledByYear, teachingByYear } from './lib/roster-view-fields'

const T = '/v1/tenants/{slug}/roster'
const OWN = "a caller without roster.read: their own family and, a teacher, this school year's students of their classes"
/** The reads' scope (access.ts scopeOfCaller): every row for roster.read, else the caller's own. Every signed-in
 *  caller is admitted and the scope decides what they are handed: an empty list, never a refusal. */
const scopeOf = (c: PersonCall) => scopeOfCaller(c.store, c.caller)
const anyone = async () => true

export const PERSON_READ_ROUTES: Route[] = [
  {
    method: 'GET', path: `${T}/persons`, operationId: 'person.list',
    summary: "One page of the live persons, searched by `q` and narrowed to `role`, `limit` rows from `offset`; with the counts per role for the search.",
    permission: 'roster.read', alsoAllowed: OWN,
    query: { q: S.str, role: S.str, limit: S.num, offset: S.num },
    allowed: anyone,
    response: S.obj({ roleCountRows: S.list(S.obj({ role: S.nullable(S.str), n: S.num })), rows: S.list(S.row('a person: id, names, role, email, phone, preferred language and family (src/lib/roster-persons-list.ts personsPage)')) }),
    handle: async c => {
      const n = (k: string, d: number) => { const v = parseInt(c.query[k] ?? '', 10); return Number.isFinite(v) ? v : d }
      return ok(await personsPage(c.tenant.id, await scopeOf(c as PersonCall), {
        q: c.query.q ?? '', role: c.query.role ?? '', limit: n('limit', 50), offset: n('offset', 0),
      }))
    },
  },
  {
    method: 'GET', path: `${T}/students`, operationId: 'student.list',
    summary: 'The students list: every live student for roster.read, else the caller\'s own family\'s and, a teacher, their own students.',
    permission: 'roster.read', alsoAllowed: OWN,
    allowed: anyone,
    response: S.list(S.row('a student (src/lib/roster-students.ts studentsForList)')),
    handle: async c => ok(await studentsForList(c.tenant.id, await scopeOf(c as PersonCall))),
  },
  {
    method: 'GET', path: `${T}/roles`, operationId: 'role.list',
    summary: "The tenant's role mailboxes: name, slug, address and description.",
    permission: 'roster.write',
    allowed: async c => may(c.caller, 'roster.write'),
    response: S.list(S.row('a roster_roles row')),
    handle: async c => ok(await tenantRoles(c.tenant.id)),
  },
  {
    method: 'GET', path: `${T}/persons/{id}/page`, operationId: 'person.page',
    summary: "One person in full: the person, the caller's own person, the family and its members, the person's classes by year with whether each class's Classroom is joined, what they taught, their field history, their classroom postings and their volunteering and events.",
    permission: 'roster.read', alsoAllowed: `${OWN}; a person outside it is not found`,
    allowed: anyone,
    response: S.obj({
      caller: S.nullable(S.obj({ role: S.nullable(S.str), familyId: S.nullable(S.uuid) })),
      person: S.row('the persons row'),
      family: S.nullable(S.row('the roster_families row')),
      members: S.list(S.row('a live persons row of the family')),
      classes: S.list(S.row('a class the person was enrolled in, with its year and department')),
      joined: S.obj({}),
      teaching: S.list(S.row('a class the person taught')),
      fieldHistory: S.list(S.row('a field change: field, old and new value, who and when (changedAt)')),
      postings: S.nullable(S.list(S.row('a classroom posting (src/lib/newsletters-store.ts)'))),
      volunteering: S.list(S.row('a volunteering line')),
      events: S.list(S.row('an event the person was in the audience of')),
      age: S.nullable(S.num),
      grade: S.nullable(S.obj({ label: S.str, schoolYear: S.num })),
      enrolledByYear: S.list(S.obj({ year: S.num, language: S.nullable(S.row('a class of `classes`')), other: S.list(S.row('a class of `classes`')) })),
      teachingByYear: S.list(S.obj({ year: S.num, classes: S.list(S.row('a class of `teaching`')) })),
    }),
    handle: async c => {
      const pc = c as PersonCall
      const person = await getPersonById(c.tenant.id, c.params.id)
      if (!person || !reaches(await scopeOf(pc), person)) return notFound('no such person in this tenant')
      const caller = await getPersonByEmail(c.tenant.id, pc.caller.email)
      const [family, members, classes, teaching, fieldHistory, volunteering, events] = await Promise.all([
        person.familyId ? getFamily(c.tenant.id, person.familyId) : null,
        person.familyId ? getFamilyMembers(c.tenant.id, person.familyId) : [],
        studentClassHistory(person.id),
        teachingHistory(person.id),
        getFieldHistory(person.id),
        volunteerHistory(c.tenant.id, [person.id]),
        eventHistory(c.tenant.id, [person.id]),
      ])
      // Whether each class's Google Classroom has been joined — the run's answer, per <student, class>:
      // asked only when the person has classes; the run is shared with the postings.
      const run = classes.length > 0 || await tenantHasNewsletters(c.tenant.id) ? await runThreeUniverses(c.tenant.id) : null
      const index = classes.length > 0 ? await joinedIndex(c.tenant.id, run!) : null
      const joined = Object.fromEntries(classes.map(k => [k.classId, index?.get(person.id, k.classId) ?? null]))
      // THIS PERSON'S CLASSROOM POSTINGS (a person can see their own too): a tenant with none asks nothing.
      const postings = await tenantHasNewsletters(c.tenant.id)
        ? (await newsletterRows(c.tenant.id, { courseIds: personCourseIds(run!, person.id) ?? [], authorPersonId: person.id }, storePersonNames)).rows
        : null
      // What the page prints beside the person's fields: their age today, their grade in this school year, their
      // classes by year (the language class and the rest) and what they taught by year, newest first.
      const rules = await tenantRules(c.tenant.id)
      const schoolYear = await academicYearOf(c.tenant.id)
      return ok({
        caller: caller ? { role: caller.role, familyId: caller.familyId } : null,
        person, family, members, classes, joined, teaching, fieldHistory, postings, volunteering, events,
        age: person.birthDate ? personAge(String(person.birthDate), await todayOf(c.tenant.id)) : null,
        grade: person.firstGradeYear ? { label: gradeLabel(rules.courses.grades, schoolYear, person.firstGradeYear), schoolYear } : null,
        enrolledByYear: enrolledByYear(classes, rules.courses.languages),
        teachingByYear: teachingByYear(teaching),
      })
    },
  },
]
