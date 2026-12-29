// THE VALUES A ROSTER PAGE PRINTS AND DOES NOT WORK OUT: a child's age, grade and whether they can enroll;
// classes language first; a family's people in the order the history shows them; a teacher's evaluation totals per
// classroom; the tracker's kids, order and counts; and a person's classes and teaching by year. Each is a field of the
// read that page calls. These functions hold no store, so each rule is tested alone.
import { gradeLabel, personAge, type Grades } from './enrollment'
import { isEligibleToEnroll, eligibleKids } from './eligible-kids'
import { isLanguageDepartment } from './class-times'

type Child = { id: string; role: string | null; birthDate: string | null; firstGradeYear: number | null }

/** A child as the family page prints them. age is null with no birth date; grade is the school's word, "—" with no
 *  first grade year; eligible is whether they can enroll in the enrollment year (the invitation's rule). */
export type KidView = { id: string; age: number | null; grade: string; eligible: boolean }

/** The family's children, oldest first (earliest first grade year; one with none keeps its place), and how many of them
 *  cannot enroll: grown out, too young, or with no first grade year. */
export function kidsView(members: Child[], today: string, academicYear: number, enrollmentYear: number, grades: Grades): { kids: KidView[]; grownOutCount: number } {
  const kids = members
    .filter(m => m.role === 'boy' || m.role === 'girl')
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.firstGradeYear && b.m.firstGradeYear ? a.m.firstGradeYear - b.m.firstGradeYear : 0) || a.i - b.i)
    .map(({ m }) => ({
      id: m.id,
      age: m.birthDate ? personAge(m.birthDate, today) : null,
      grade: gradeLabel(grades, academicYear, m.firstGradeYear),
      eligible: isEligibleToEnroll(m, enrollmentYear, grades),
    }))
  return { kids, grownOutCount: kids.filter(k => !k.eligible).length }
}

/** Language classes first, then every other, each run in the order handed. */
export function languageFirst<T extends { department: string }>(languages: string[], classes: T[]): T[] {
  const lang = (c: T) => (isLanguageDepartment({ languages }, c.department) ? 0 : 1)
  return classes.map((c, i) => ({ c, i })).sort((a, b) => lang(a.c) - lang(b.c) || a.i - b.i).map(x => x.c)
}

/** The people of a family's history, father, mother, then the rest by first grade year (none last). */
export function historyOrder(personIds: string[], members: { id: string; role: string | null; firstGradeYear: number | null }[]): string[] {
  const of = new Map(members.map(m => [m.id, m]))
  const roleOrder = (r: string | null | undefined) => (r === 'father' ? 0 : r === 'mother' ? 1 : 2)
  return [...personIds].sort((a, b) => {
    const ma = of.get(a), mb = of.get(b)
    return roleOrder(ma?.role) - roleOrder(mb?.role) || (ma?.firstGradeYear ?? 9999) - (mb?.firstGradeYear ?? 9999)
  })
}

/** The key the family page groups a teacher's classes by: the person and the Google classroom, or the class alone. @public a host calls it */
export function roomKey(c: { personId: string; classroomCourseId: string | null; classId: string }): string {
  return `${c.personId}|${c.classroomCourseId ?? `class:${c.classId}`}`
}

/** Each teacher's classroom's enrolled total: the sum of its classes' totals. */
export function evalTotalByRoom(classes: { personId: string; classroomCourseId: string | null; classId: string }[], evalStatus: Record<string, { total: number }>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const c of classes) out[roomKey(c)] = (out[roomKey(c)] ?? 0) + (evalStatus[c.classId]?.total ?? 0)
  return out
}

type TrackerRow = { familyId: string; legacyFamilyId: number | null; enrollmentStatus: number | null; feeEnrollmentStatus: string | null }
type Kid = { familyId: string | null; firstName: string; role?: string | null; firstGradeYear: number | null }

/** The tracker's year as the page shows it: each row with its effective status (a paid fee enrollment is the school's
 *  enrolled code), each family's kids (a registered family's registered kids, else the kids eligible that year, oldest
 *  first), the rows narrowed to `statuses` when asked and ordered by effective status then legacy id, the count per
 *  effective status over every row, and their total. */
export function trackerView<R extends TrackerRow>(
  rows: R[], members: Kid[], registered: Kid[], year: number, grades: Grades, enrolledCode: number, statuses: readonly number[] | null,
) {
  const kids: Record<string, string[]> = {}
  for (const r of rows) {
    if (kids[r.familyId]) continue
    const list = r.feeEnrollmentStatus != null
      ? registered.filter(k => k.familyId === r.familyId).sort((x, y) => (x.firstGradeYear ?? 0) - (y.firstGradeYear ?? 0))
      : eligibleKids(members.filter(m => m.familyId === r.familyId).map(m => ({ ...m, role: m.role ?? null })), year, grades)
    kids[r.familyId] = list.map(k => k.firstName)
  }
  const all = rows.map(r => ({ ...r, effectiveStatus: r.feeEnrollmentStatus === 'enrolled' ? enrolledCode : (r.enrollmentStatus ?? 0) }))
  const counts = new Map<number, number>()
  for (const r of all) counts.set(r.effectiveStatus, (counts.get(r.effectiveStatus) ?? 0) + 1)
  const shown = (statuses ? all.filter(r => statuses.includes(r.effectiveStatus)) : all)
    .sort((a, b) => a.effectiveStatus - b.effectiveStatus || (a.legacyFamilyId ?? 0) - (b.legacyFamilyId ?? 0))
  const statusCounts = [...counts.entries()].sort(([a], [b]) => a - b).map(([status, count]) => ({ status, count }))
  return { rows: shown, kids, statusCounts, total: all.length, count: shown.length }
}

type ClassRow = { year: number; department: string }

/** A person's classes by school year, newest first: the language class and every other, each in the order handed. */
export function enrolledByYear<T extends ClassRow>(classes: T[], languages: string[]): { year: number; language: T | null; other: T[] }[] {
  const by = new Map<number, { year: number; language: T | null; other: T[] }>()
  for (const c of classes) {
    const e = by.get(c.year) ?? { year: c.year, language: null, other: [] }
    if (isLanguageDepartment({ languages }, c.department) && !e.language) e.language = c
    else e.other.push(c)
    by.set(c.year, e)
  }
  return [...by.values()].sort((a, b) => b.year - a.year)
}

/** What a person taught, by school year, newest first. */
export function teachingByYear<T extends { year: number }>(teaching: T[]): { year: number; classes: T[] }[] {
  const by = new Map<number, T[]>()
  for (const t of teaching) by.set(t.year, [...(by.get(t.year) ?? []), t])
  return [...by.entries()].sort(([a], [b]) => b - a).map(([year, classes]) => ({ year, classes }))
}
