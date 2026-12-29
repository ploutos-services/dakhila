// THE CLASSES AND TEACHERS, READ (lib/roster-classes-view.ts, roster-teachers-view.ts, roster-classes.ts), each with
// its who-may. The reader groups and labels the rows.
import { asks, classRows } from './reach'
import type { Route } from './routes'
import { badRequest, notFound, ok, S } from './op'
import { getDistinctYears, classDeletionBlockers } from './lib/roster-classes'
import { tenantCatalogCourses, classesOfYearWithEnrolment, classTeacherNamesOfYear, studentsOfYearCount } from './lib/roster-classes-view'
import { classesOfYearWithMeet, teachersOfYear, liveEnrollmentCounts, teacherCandidates } from './lib/roster-teachers-view'
import { classRoster } from './lib/class-roster'
import { namesForRejections } from './lib/rejection-names'
import { departmentRoster, rosterDepartments } from './lib/department-roster'
import { joinedIndex } from './lib/student-joined'
import { sessionTeacherRows } from './lib/mailing-list-teachers'
import { academicYearOf } from './lib/year-context'
import { departmentRuns } from './lib/read-sums'

const T = '/v1/tenants/{slug}/roster'
const CANDIDATES = S.list(S.obj({ id: S.uuid, firstName: S.str, lastName: S.nullable(S.str), email: S.nullable(S.str) }))

function yearOf(s: string): number | null {
  const y = parseInt(s)
  return Number.isFinite(y) ? y : null
}

export const CLASS_READ_ROUTES: Route[] = [
  {
    method: 'GET', path: `${T}/teachers/session`, operationId: 'teacher.session',
    summary: "This session's teachers, once per department they teach in, with their own address and role — what the teacher mailing lists are kept in step with.",
    ...asks('google.read'),
    response: S.obj({ year: S.num, rows: S.list(S.obj({ personId: S.uuid, firstName: S.str, lastName: S.nullable(S.str), email: S.nullable(S.str), role: S.nullable(S.str), department: S.str })) }),
    handle: async c => {
      const year = await academicYearOf(c.tenant.id)
      return ok({ year, rows: await sessionTeacherRows(c.tenant.id, year) })
    },
  },
  {
    method: 'GET', path: `${T}/departments/{year}`, operationId: 'department.roster',
    summary: "The year's departments, and one department's families as cards — `dept` when it is one of them, else the first: both parents with their contacts, the children with grade, class and whether each joined its Classroom, and whether the family volunteers. `roster` is null when the year has no classes.",
    ...asks('roster.write'),
    textParams: ['year'],
    query: { dept: S.str },
    response: S.obj({
      departments: S.list(S.str), roster: S.nullable(S.row('a department roster (src/lib/department-roster.ts DepartmentRoster)')),
      counts: S.nullable(S.obj({ families: S.num, volunteering: S.num, notVolunteering: S.num })),
    }),
    handle: async c => {
      const year = yearOf(c.params.year)
      if (year === null) return badRequest('year must be a number')
      const departments = await rosterDepartments(c.tenant.id, year)
      const current = c.query.dept && departments.includes(c.query.dept) ? c.query.dept : departments[0]
      if (!current) return ok({ departments, roster: null, counts: null })
      const roster = await departmentRoster(c.tenant.id, year, current, await joinedIndex(c.tenant.id))
      // The department's families, and how many volunteer and do not: printed, never counted by the reader.
      const volunteering = roster.families.filter(f => f.volunteers).length
      return ok({ departments, roster, counts: { families: roster.families.length, volunteering, notVolunteering: roster.families.length - volunteering } })
    },
  },
  {
    method: 'GET', path: `${T}/classes/{id}/roster`, operationId: 'class.roster',
    summary: "A class's page: the class, its teachers, its students with whether each joined its Classroom, and — to a roster reader — its families' contact cards; when the joined check refused, the refusal and the names it names; to a roster deleter, why the class cannot be deleted. 404 when the class is not this tenant's.",
    permission: 'roster.read', alsoAsks: ['roster.delete', 'placement.approve', 'placement.read'], alsoAllowed: "a teacher of the class, and a caller whose own family has a student in it, who is handed no other child's contacts (the families come to roster.read alone); any other class is not found",
    reach: classRows,
    response: S.row("the class roster (src/lib/class-roster.ts ClassRoster) with `mayEvaluate` (whether the caller may open its evaluations), and `joined` given as `joinedRefusal` (the run's refusal or null), `rejectionNames` (person id to name) and `deletionBlockers`"),
    handle: async c => {
      const r = await classRoster(c.tenant.id, c.params.id)
      if (!r || !(c.reach === 'all' || c.reach.classes.has(c.params.id))) return notFound('no such class in this tenant')
      const { joined, families, ...rest } = r
      // CLASSMATES' CONTACTS are the school's and the class's teacher's: a parent is handed the names, and the contacts
      // of their own children.
      const { reach } = c
      if (reach !== 'all' && !reach.taught.has(c.params.id)) {
        rest.students = rest.students.map(s => s.familyId === reach.family ? s : { ...s, email: null, phone: null, familyId: null, familyNumber: null })
        rest.columns = { ...rest.columns, email: false, phone: false }
      }
      const refusal = joined.refusal
      return ok({
        ...rest,
        mayEvaluate: c.holds('placement.approve') || (reach !== 'all' && reach.taught.has(c.params.id) && c.holds('placement.read')),
        families: c.reach === 'all' ? families : [],
        joinedRefusal: refusal,
        rejectionNames: refusal ? await namesForRejections(c.tenant.id, refusal.rejections) : {},
        deletionBlockers: c.holds('roster.delete') ? await classDeletionBlockers(c.tenant.id, r.cls.id) : [],
      })
    },
  },
  {
    method: 'GET', path: `${T}/classes/year/{year}`, operationId: 'class.year',
    summary: "A year's classes with their enrolment and Classroom, their teachers' names, how many children the year holds, and every year with classes, newest first. A roster writer also hears the catalog and everyone who could teach; with `all` set, a roster deleter hears which empty classes may be deleted.",
    permission: 'roster.read', alsoAsks: ['roster.write', 'roster.delete'], alsoAllowed: "a caller without roster.read: only the classes they teach or their own family's students are in",
    textParams: ['year'],
    query: { all: S.str },
    reach: classRows,
    response: S.obj({
      years: S.list(S.num),
      classes: S.list(S.row('a class with its catalog fields, enrolmentCount and Classroom (src/lib/roster-classes-view.ts classesOfYearWithEnrolment)')),
      teachers: S.list(S.row("a class's teacher: classId, personId, firstName, lastName, typeOfTeacher")),
      studentCount: S.num,
      courses: S.list(S.row('a catalog course (src/lib/roster-classes-view.ts tenantCatalogCourses)')),
      candidates: CANDIDATES,
      deletable: S.list(S.uuid),
      classCount: S.num,
      emptyCount: S.num,
      departments: S.list(S.obj({ department: S.nullable(S.str), classes: S.num, students: S.num })),
    }),
    handle: async c => {
      const year = yearOf(c.params.year)
      if (year === null) return badRequest('year must be a number')
      const canWrite = c.holds('roster.write')
      const [years, everyClass, everyTeacher, studentCount, courses, candidates] = await Promise.all([
        getDistinctYears(c.tenant.id),
        classesOfYearWithEnrolment(c.tenant.id, year),
        classTeacherNamesOfYear(c.tenant.id, year),
        studentsOfYearCount(c.tenant.id, year),
        canWrite ? tenantCatalogCourses(c.tenant.id) : Promise.resolve([]),
        canWrite ? teacherCandidates(c.tenant.id) : Promise.resolve([]),
      ])
      // A caller without roster.read hears only the classes they reach.
      const reached = c.reach === 'all' ? null : c.reach.classes
      const classes = reached ? everyClass.filter(k => reached.has(k.id)) : everyClass
      const teachers = reached ? everyTeacher.filter(t => reached.has(t.classId)) : everyTeacher
      // The delete rule is asked only of the empty classes, and only with `all`; the empty classes themselves are always answered.
      const deletable: string[] = []
      if (c.query.all === '1' && c.holds('roster.delete')) {
        const empty = classes.filter(k => Number(k.enrollmentCount || 0) === 0)
        for (const k of empty) if ((await classDeletionBlockers(c.tenant.id, k.id)).length === 0) deletable.push(k.id)
      }
      // The sums a reader prints: the classes answered, the empty ones, and each department's run with its classes
      // and students, in the classes' own order.
      const enrolled = (k: { enrollmentCount: unknown }) => Number(k.enrollmentCount || 0)
      return ok({
        years: years.map(r => r.year), classes, teachers, studentCount, courses, candidates, deletable,
        classCount: classes.length,
        emptyCount: classes.filter(k => enrolled(k) === 0).length,
        departments: departmentRuns(classes, k => k.department ?? null, enrolled)
          .map(d => ({ department: d.department, classes: d.rows, students: d.sum })),
      })
    },
  },
  {
    method: 'GET', path: `${T}/teachers/year/{year}/export`, operationId: 'teacher.export',
    summary: "The teachers export's rows for a year: the classes, their teacher rows with names and contacts, and live students per class (the rows teacher.year reads, asked roster.export).",
    ...asks('roster.export'),
    textParams: ['year'],
    response: S.obj({
      classes: S.list(S.row('a class with its catalog fields and classroomCourseId (src/lib/roster-teachers-view.ts classesOfYearWithMeet)')),
      teachers: S.list(S.row("a teacher row with the person's name and contacts (src/lib/roster-teachers-view.ts teachersOfYear)")),
      counts: S.list(S.obj({ classId: S.uuid, cnt: S.num })),
    }),
    handle: async c => {
      const year = yearOf(c.params.year)
      if (year === null) return badRequest('year must be a number')
      const [classes, teachers] = await Promise.all([classesOfYearWithMeet(c.tenant.id, year), teachersOfYear(c.tenant.id, year)])
      return ok({ classes, teachers, counts: await liveEnrollmentCounts(classes.map(k => k.classId)) })
    },
  },
  {
    method: 'GET', path: `${T}/teachers/year/{year}`, operationId: 'teacher.year',
    summary: "A year's classes with their Classroom's Meet, every teacher row with the person's name and contacts, live students per class, everyone who could teach, and every year with classes, newest first.",
    ...asks('roster.read'),
    textParams: ['year'],
    response: S.obj({
      years: S.list(S.num),
      classes: S.list(S.row('a class with its catalog fields, classroomCourseId and meet (src/lib/roster-teachers-view.ts classesOfYearWithMeet)')),
      teachers: S.list(S.row("a teacher row with the person's name and contacts (src/lib/roster-teachers-view.ts teachersOfYear)")),
      counts: S.list(S.obj({ classId: S.uuid, cnt: S.num })),
      candidates: CANDIDATES,
    }),
    handle: async c => {
      const year = yearOf(c.params.year)
      if (year === null) return badRequest('year must be a number')
      const [years, classes, teachers, candidates] = await Promise.all([
        getDistinctYears(c.tenant.id), classesOfYearWithMeet(c.tenant.id, year), teachersOfYear(c.tenant.id, year), teacherCandidates(c.tenant.id),
      ])
      const counts = await liveEnrollmentCounts(classes.map(k => k.classId))
      return ok({ years: years.map(r => r.year), classes, teachers, counts, candidates })
    },
  },
]
