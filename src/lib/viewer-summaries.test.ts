import { describe, it, expect } from 'vitest'
import { enrollmentSections, enrollmentSummary, evaluationBoard, paidCountAndTotal } from './viewer-summaries'
import type { ClassEvalStatus, LanguageUpdate } from './roster-evaluations-board'

// What a page would compute from these reads' rows is served as fields of the reads.
describe('what a viewer prints, served by the read', () => {
  it('counts and totals a list of payments, to the cent', () => {
    expect(paidCountAndTotal([{ amount: 10.1 }, { amount: 20.2 }])).toEqual({ paidCount: 2, paidTotal: 30.3 })
    expect(paidCountAndTotal([])).toEqual({ paidCount: 0, paidTotal: 0 })
  })

  it('splits the evaluations board and orders the language updates pending first, by class', () => {
    const cls = (pending: number, returned: number, enrolled: number) => ({
      pending: Array.from({ length: pending }, (_, i) => ({ studentId: `p${i}`, name: '' })),
      returned: Array.from({ length: returned }, (_, i) => ({ studentId: `r${i}`, name: '' })),
      enrolled,
    }) as unknown as ClassEvalStatus
    const lu = (code: string, approved: boolean, complete = true) => ({ currentClassShortCode: code, approvedAt: approved ? 'x' : null, isComplete: complete }) as LanguageUpdate
    const b = evaluationBoard([cls(2, 1, 9), cls(0, 0, 7), cls(0, 0, 5)], [lu('H3', true), lu('H2', false, false), lu('H1', false), lu('G1', true)])
    expect([b.classes, b.pending.length, b.pendingStudents, b.done.length, b.doneStudents]).toEqual([3, 1, 3, 2, 12])
    expect(b.languageUpdates.map(u => u.currentClassShortCode)).toEqual(['H1', 'H2', 'G1', 'H3'])
    expect([b.languagePending, b.languageIncomplete, b.languageApproved]).toEqual([2, 1, 2])
  })

  it('summarises the tracker by year; a fee enrollment that is enrolled counts as enrolled', () => {
    const s = enrollmentSummary([
      { year: 2026, enrollmentStatus: 3, feeEnrollmentStatus: 'enrolled' },
      { year: 2026, enrollmentStatus: 3, feeEnrollmentStatus: null },
      { year: 2025, enrollmentStatus: 9, feeEnrollmentStatus: null },
    ], [2026, 2025], { enrolled: [1], pending: [3, 10], declined: [9] })
    expect(s.years).toEqual([{ year: 2026, label: '2026–27' }, { year: 2025, label: '2025–26' }])
    expect(s.rows.map(r => [r.status, r.counts])).toEqual([['total', [2, 1]], ['enrolled', [1, 0]], ['pending', [1, 0]], ['declined', [0, 1]]])
  })

  it('sections the enrollment list by surname, the enrolled newest registration first, with their sums', () => {
    const families = [
      { id: 'a', fatherId: 'fa', motherId: null }, { id: 'b', fatherId: null, motherId: 'mb' },
      { id: 'c', fatherId: 'fc', motherId: null }, { id: 'd', fatherId: 'fd', motherId: null },
    ]
    const parents = [{ id: 'fa', lastName: 'Shah' }, { id: 'mb', lastName: 'Bose' }, { id: 'fc', lastName: 'Arora' }, { id: 'fd', lastName: 'Rao' }]
    const enrollments = [{ id: 'ea', familyId: 'a', status: 'enrolled' }, { id: 'ec', familyId: 'c', status: 'enrolled' }, { id: 'ed', familyId: 'd', status: 'pending' }]
    const money = new Map([['ea', { paid: 100.5, counted: 2 }], ['ec', { paid: 50, counted: 1 }]])
    const s = enrollmentSections(families, parents, enrollments, money, new Map([['a', '2026-09-02'], ['c', '2026-08-01']]))
    expect(s.enrolled).toEqual({ familyIds: ['a', 'c'], families: 2, students: 3, paid: 150.5 })
    expect(s.inProgress).toEqual({ familyIds: ['d'], families: 1 })
    expect(s.notStarted).toEqual({ familyIds: ['b'], families: 1 })
    expect(s.cancelled.families).toBe(0)
  })
})
