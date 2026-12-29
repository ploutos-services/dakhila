// AN EVALUATION SAVED (evaluation-save.ts): a student of the class, and not one already submitted. Nothing is written when
// it is refused.
import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ submittedAt: null as Date | null, writes: [] as unknown[] }))
vi.mock('./db', () => {
  const rows = async () => [{ id: 'e', submittedAt: h.submittedAt }]
  const chain = { from: () => chain, where: () => chain, limit: rows }
  const write = { set: (v: unknown) => ({ where: async () => { h.writes.push(v) } }) }
  return { db: { select: () => chain, update: () => write } }
})
vi.mock('./roster-evaluation', () => ({
  classLevel: async () => ({ id: 'c', level: 1 }), evaluationTemplateSections: async () => [], classStudentsToEvaluate: async () => [{ personId: 's' }],
}))
const { saveEvaluationAct } = await import('./evaluation-save')
const save = (studentId: string) => saveEvaluationAct('t', 'me@example.test', {
  classId: 'c', studentId, year: 2026, responses: {}, recommendedCourseId: null, teacherCommentCode: null, internalNotes: 'n', submit: false,
})

beforeEach(() => { h.submittedAt = null; h.writes = [] })

test('a draft of the class\'s student is written', async () => {
  expect(await save('s')).toEqual({ ok: true, saved: true })
  expect(h.writes).toHaveLength(1)
})
test('a student of another class is refused', async () => {
  expect(await save('x')).toMatchObject({ saved: false, error: expect.stringContaining('not in the class') })
  expect(h.writes).toEqual([])
})
test('one already submitted is closed', async () => {
  h.submittedAt = new Date(0)
  expect(await save('s')).toMatchObject({ saved: false, error: expect.stringContaining('return it') })
  expect(h.writes).toEqual([])
})
