// WHAT A VIEWER PRINTS AND DOES NOT COMPUTE. Each count, total, split and order a page shows is a field of the read,
// computed here once. Every function is pure: the reads fetch, these shape.

import type { ClassEvalStatus, LanguageUpdate } from './roster-evaluations-board'
import { schoolYearLabel } from './enrollment'

/** A list's money: how many rows were paid and their sum (the event payments card and table). */
export function paidCountAndTotal(rows: { amount: number }[]): { paidCount: number; paidTotal: number } {
  return { paidCount: rows.length, paidTotal: Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100 }
}

/** The evaluations board: classes with work outstanding and classes done, with their counts; the language updates,
 *  pending first then approved, each by current class code, with their counts. */
export type EvaluationBoard = {
  classes: number
  pending: ClassEvalStatus[]
  pendingStudents: number
  done: ClassEvalStatus[]
  doneStudents: number
  languageUpdates: LanguageUpdate[]
  languagePending: number
  languageIncomplete: number
  languageApproved: number
}

export function evaluationBoard(status: ClassEvalStatus[], updates: LanguageUpdate[]): EvaluationBoard {
  const pending = status.filter(r => r.pending.length > 0 || r.returned.length > 0)
  const done = status.filter(r => r.pending.length === 0 && r.returned.length === 0)
  const byClass = (a: LanguageUpdate, b: LanguageUpdate) => (a.currentClassShortCode ?? '').localeCompare(b.currentClassShortCode ?? '')
  const open = updates.filter(u => !u.approvedAt).sort(byClass)
  const approved = updates.filter(u => !!u.approvedAt).sort(byClass)
  return {
    classes: status.length,
    pending,
    pendingStudents: pending.reduce((s, r) => s + r.pending.length + r.returned.length, 0),
    done,
    doneStudents: done.reduce((s, r) => s + r.enrolled, 0),
    languageUpdates: [...open, ...approved],
    languagePending: open.length,
    languageIncomplete: open.filter(u => !u.isComplete).length,
    languageApproved: approved.length,
  }
}

/** The principal's Enrollment Summary: for the enrollment year and the four before it, how many tracker rows are
 *  enrolled, pending and declined, and their total. A row whose fee enrollment is enrolled counts as enrolled. */
export type SummaryRow = { year: number; enrollmentStatus: number | null; feeEnrollmentStatus: string | null }
export type EnrollmentSummary = {
  years: { year: number; label: string }[]
  rows: { label: string; status: 'total' | 'enrolled' | 'pending' | 'declined'; counts: number[] }[]
}

export function enrollmentSummary(
  rows: SummaryRow[], years: number[],
  groups: { enrolled: readonly number[]; pending: readonly number[]; declined: readonly number[] },
): EnrollmentSummary {
  const enrolledCode = groups.enrolled[0]
  const effective = (r: SummaryRow) => r.feeEnrollmentStatus === 'enrolled' ? enrolledCode : (r.enrollmentStatus ?? 0)
  const count = (year: number, statuses: readonly number[] | null) =>
    rows.filter(r => r.year === year && (statuses === null || statuses.includes(effective(r)))).length
  return {
    years: years.map(year => ({ year, label: schoolYearLabel(year) })),
    rows: [
      { label: 'Total', status: 'total', counts: years.map(y => count(y, null)) },
      { label: 'Enrolled', status: 'enrolled', counts: years.map(y => count(y, groups.enrolled)) },
      { label: 'Pending', status: 'pending', counts: years.map(y => count(y, groups.pending)) },
      { label: 'Declined', status: 'declined', counts: years.map(y => count(y, groups.declined)) },
    ],
  }
}

/** The enrollment list's sections, each its families in the order the page draws them and its counts. Families are
 *  ordered by the father's surname, else the mother's; the enrolled ones by registration date, newest first. */
export type SectionFamily = { id: string; fatherId: string | null; motherId: string | null }
export type EnrollmentSections = {
  enrolled: { familyIds: string[]; families: number; students: number; paid: number }
  inProgress: { familyIds: string[]; families: number }
  notStarted: { familyIds: string[]; families: number }
  notEnrolling: { familyIds: string[]; families: number }
  cancelled: { familyIds: string[]; families: number }
}

export function enrollmentSections(
  families: SectionFamily[],
  parents: { id: string; lastName: string | null }[],
  enrollments: { id: string; familyId: string | null; status: string | null }[],
  money: Map<string, { paid: number; counted: number }>,
  registered: Map<string, string | null>,
): EnrollmentSections {
  const surname = new Map(parents.map(p => [p.id, p.lastName ?? '']))
  const key = (f: SectionFamily) => (f.fatherId ? surname.get(f.fatherId) : null) ?? (f.motherId ? surname.get(f.motherId) : null) ?? ''
  const ordered = families.slice().sort((a, b) => key(a).localeCompare(key(b)))
  const enrollmentOf = new Map(enrollments.map(e => [e.familyId, e]))
  const withStatus = (s: string | null) => ordered.filter(f => {
    const e = enrollmentOf.get(f.id)
    return s === null ? !e : e?.status === s
  })
  const ids = (fs: SectionFamily[]) => fs.map(f => f.id)
  const section = (fs: SectionFamily[]) => ({ familyIds: ids(fs), families: fs.length })

  const enrolled = withStatus('enrolled')
    .slice().sort((a, b) => (registered.get(b.id) ?? '').localeCompare(registered.get(a.id) ?? ''))
  const moneyOf = (f: SectionFamily) => { const e = enrollmentOf.get(f.id); return e ? money.get(e.id) : undefined }
  return {
    enrolled: {
      ...section(enrolled),
      students: enrolled.reduce((s, f) => s + (moneyOf(f)?.counted ?? 0), 0),
      paid: Math.round(enrolled.reduce((s, f) => s + (moneyOf(f)?.paid ?? 0), 0) * 100) / 100,
    },
    inProgress: section(withStatus('pending')),
    notStarted: section(withStatus(null)),
    notEnrolling: section(withStatus('opted_out')),
    cancelled: section(withStatus('cancelled')),
  }
}
