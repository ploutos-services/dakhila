import { describe, it, expect } from 'vitest'
import { ageOn, departmentRuns, schoolDaysOf } from './read-sums'

// The counts a roster read serves beside its rows, so no reader computes them.
describe('read sums', () => {
  it('one section per run of a department, in the rows\' order, with its row count and sum', () => {
    const rows = [{ d: 'hindi', n: 3 }, { d: 'hindi', n: 0 }, { d: 'culture', n: 5 }, { d: null, n: 1 }]
    expect(departmentRuns(rows, r => r.d, r => r.n)).toEqual([
      { department: 'hindi', rows: 2, sum: 3 },
      { department: 'culture', rows: 1, sum: 5 },
      { department: null, rows: 1, sum: 1 },
    ])
    expect(departmentRuns([], (r: { d: string }) => r.d)).toEqual([])
  })

  it('an age by the birth date, the birthday not yet come counting a year less; else by the birth year', () => {
    expect(ageOn('2015-09-10', null, '2026-09-09')).toBe(10)
    expect(ageOn('2015-09-10', null, '2026-09-10')).toBe(11)
    expect(ageOn(null, 2015, '2026-01-01')).toBe(11)
    expect(ageOn(null, null, '2026-01-01')).toBeNull()
  })

  it('each month\'s school days, the month from 1, and the year\'s total', () => {
    expect(schoolDaysOf([{ year: 2026, month: 8, schoolDayCount: 3 }, { year: 2026, month: 9, schoolDayCount: 4 }])).toEqual({
      months: [{ year: 2026, month: 9, schoolDays: 3 }, { year: 2026, month: 10, schoolDays: 4 }], schoolDays: 7,
    })
  })
})
