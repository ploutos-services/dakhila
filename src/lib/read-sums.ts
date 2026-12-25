// THE COUNTS, SUMS AND AGES A ROSTER READ SERVES BESIDE ITS ROWS: a reader prints them and computes none. Pure, so each
// read and its test share one rule.

/** One section per run of a department, in the rows' own order (each read orders its rows by department), with how many
 *  rows the run holds and the sum `count` gives over them. */
export function departmentRuns<T>(rows: T[], departmentOf: (r: T) => string | null, count: (r: T) => number = () => 0):
  { department: string | null; rows: number; sum: number }[] {
  const out: { department: string | null; rows: number; sum: number }[] = []
  for (const r of rows) {
    const d = departmentOf(r)
    const last = out[out.length - 1]
    if (last && last.department === d) { last.rows += 1; last.sum += count(r) }
    else out.push({ department: d, rows: 1, sum: count(r) })
  }
  return out
}

/** A person's age on `today` ("YYYY-MM-DD"): by the birth date when the roster holds one, else by the birth year;
 *  null with neither. */
export function ageOn(birthDate: string | null, birthYear: number | null, today: string): number | null {
  const [ty, tm, td] = today.slice(0, 10).split('-').map(Number)
  if (birthDate) {
    const [by, bm, bd] = birthDate.slice(0, 10).split('-').map(Number)
    return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0)
  }
  return birthYear ? ty - birthYear : null
}

/** Each month of a calendar grid with its school days, the month counted from 1, and the year's total. */
export function schoolDaysOf(grid: { year: number; month: number; schoolDayCount: number }[]):
  { months: { year: number; month: number; schoolDays: number }[]; schoolDays: number } {
  const months = grid.map(m => ({ year: m.year, month: m.month + 1, schoolDays: m.schoolDayCount }))
  return { months, schoolDays: months.reduce((n, m) => n + m.schoolDays, 0) }
}
