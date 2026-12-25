import { describe, it, expect } from 'vitest'
import { kidsView, languageFirst, historyOrder, evalTotalByRoom, trackerView, enrolledByYear, teachingByYear } from './roster-view-fields'

const grades = { enrollsFrom: 0, last: 12, kindergarten: 'KG', beforeKindergarten: 'Pre-K', past: 'Alumni', sheetPrefix: 'G', startWord: 'Start' }

describe('the values a roster page prints, served by the read', () => {
  it('a family\'s children: oldest first, age, grade, whether they can enroll, and how many have grown out', () => {
    const v = kidsView([
      { id: 'a', role: 'boy', birthDate: '2015-06-01', firstGradeYear: 2021 },
      { id: 'b', role: 'girl', birthDate: '2000-01-01', firstGradeYear: 2006 },
      { id: 'm', role: 'mother', birthDate: null, firstGradeYear: null },
    ], '2026-12-20', 2026, 2027, grades)
    expect(v.kids.map(k => k.id)).toEqual(['b', 'a'])
    expect(v.kids[1]).toEqual({ id: 'a', age: 11, grade: '6', eligible: true })
    expect(v.kids[0]).toMatchObject({ grade: 'Alumni', eligible: false })
    expect(v.grownOutCount).toBe(1)
  })

  it('classes language first, others after, each run in its order', () => {
    expect(languageFirst(['hindi'], [{ department: 'culture', n: 1 }, { department: 'hindi', n: 2 }, { department: 'kg', n: 3 }]).map(c => c.n)).toEqual([2, 1, 3])
  })

  it('history people: father, mother, then by first grade year', () => {
    const m = [{ id: 'k2', role: 'boy', firstGradeYear: 2020 }, { id: 'mo', role: 'mother', firstGradeYear: null }, { id: 'fa', role: 'father', firstGradeYear: null }, { id: 'k1', role: 'girl', firstGradeYear: 2018 }]
    expect(historyOrder(['k2', 'mo', 'k1', 'fa'], m)).toEqual(['fa', 'mo', 'k1', 'k2'])
  })

  it('a teacher\'s classroom total sums its classes', () => {
    const t = evalTotalByRoom([{ personId: 'p', classroomCourseId: 'c1', classId: 'x' }, { personId: 'p', classroomCourseId: 'c1', classId: 'y' }, { personId: 'p', classroomCourseId: null, classId: 'z' }], { x: { total: 3 }, y: { total: 4 }, z: { total: 1 } })
    expect(t).toEqual({ 'p|c1': 7, 'p|class:z': 1 })
  })

  it('the tracker: effective status, kids, order, counts over every row, narrowed when asked', () => {
    const rows = [
      { familyId: 'f1', legacyFamilyId: 5, enrollmentStatus: 10, feeEnrollmentStatus: null },
      { familyId: 'f2', legacyFamilyId: 2, enrollmentStatus: 10, feeEnrollmentStatus: 'enrolled' },
      { familyId: 'f3', legacyFamilyId: 1, enrollmentStatus: 10, feeEnrollmentStatus: null },
    ]
    const members = [{ familyId: 'f1', firstName: 'Old', role: 'boy', firstGradeYear: 2000 }, { familyId: 'f1', firstName: 'Kid', role: 'girl', firstGradeYear: 2020 }]
    const registered = [{ familyId: 'f2', firstName: 'Reg', firstGradeYear: 2019 }]
    const v = trackerView(rows, members, registered, 2027, grades, 1, null)
    expect(v.rows.map(r => r.familyId)).toEqual(['f2', 'f3', 'f1'])
    expect(v.rows[0].effectiveStatus).toBe(1)
    expect(v.kids).toEqual({ f1: ['Kid'], f2: ['Reg'], f3: [] })
    expect(v.statusCounts).toEqual([{ status: 1, count: 1 }, { status: 10, count: 2 }])
    expect([v.total, v.count]).toEqual([3, 3])
    const only = trackerView(rows, members, registered, 2027, grades, 1, [10])
    expect([only.count, only.total]).toEqual([2, 3])
  })

  it('a person\'s classes and teaching by year, newest first', () => {
    const e = enrolledByYear([{ year: 2025, department: 'culture' }, { year: 2026, department: 'hindi' }, { year: 2025, department: 'hindi' }], ['hindi'])
    expect(e.map(y => y.year)).toEqual([2026, 2025])
    expect(e[1].language?.department).toBe('hindi')
    expect(e[1].other.map(c => c.department)).toEqual(['culture'])
    expect(teachingByYear([{ year: 2024, c: 1 }, { year: 2026, c: 2 }, { year: 2024, c: 3 }])).toEqual([{ year: 2026, classes: [{ year: 2026, c: 2 }] }, { year: 2024, classes: [{ year: 2024, c: 1 }, { year: 2024, c: 3 }] }])
  })
})
