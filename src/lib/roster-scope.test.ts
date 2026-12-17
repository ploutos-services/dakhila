// The rule of roster-scope.ts: whose rows a roster read answers.
import { describe, expect, it } from 'vitest'
import { permitted } from '../access-rule'
import { reaches } from './roster-scope'

describe('who reads the whole school', () => {
  it('principal and owner hold roster.read and enrollment.read', () => {
    for (const role of ['principal', 'owner'] as const) {
      expect(permitted([role], 'roster.read')).toBe(true)
      expect(permitted([role], 'enrollment.read')).toBe(true)
    }
  })
  it('accounting, teacher and family do not', () => {
    for (const role of ['accounting', 'teacher', 'family', 'office-reader', 'coordinator'] as const) {
      expect(permitted([role], 'roster.read')).toBe(false)
      expect(permitted([role], 'enrollment.read')).toBe(false)
    }
  })
  it('accounting keeps the bursar, a teacher keeps placement', () => {
    expect(permitted(['accounting'], 'bursar.read')).toBe(true)
    expect(permitted(['teacher'], 'placement.read')).toBe(true)
  })
})

describe('reaches', () => {
  const mine = { id: 'p1', familyId: 'f1' }
  const student = { id: 'p2', familyId: 'f2' }
  const other = { id: 'p3', familyId: 'f3' }
  it('all reaches everyone', () => {
    expect(reaches('all', other)).toBe(true)
  })
  it('a narrowed scope reaches the own family and a teacher\'s students, nobody else', () => {
    const scope = { familyId: 'f1', studentIds: ['p2'] }
    expect(reaches(scope, mine)).toBe(true)
    expect(reaches(scope, student)).toBe(true)
    expect(reaches(scope, other)).toBe(false)
  })
  it('a caller with no family and no class reaches nobody, not the people with no family', () => {
    expect(reaches({ familyId: null, studentIds: [] }, { id: 'p9', familyId: null })).toBe(false)
  })
})
