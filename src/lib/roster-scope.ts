// WHOSE ROWS A ROSTER READ ANSWERS: a person sees only their own information, and a teacher their own students.
// `'all'` is the whole
// school, for roster.read. Anyone else reaches their own family's people and, a teacher, the students of the classes
// they teach this school year. A caller with neither reaches nobody.
import { eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import { persons } from '../tables'

export type RosterScope = 'all' | { familyId: string | null; studentIds: string[] }

/** The persons rows a narrowed scope reaches, as a clause. */
export function personsReached(scope: Exclude<RosterScope, 'all'>): SQL {
  const parts: SQL[] = []
  if (scope.familyId) parts.push(eq(persons.familyId, scope.familyId))
  if (scope.studentIds.length) parts.push(inArray(persons.id, scope.studentIds))
  return parts.length ? or(...parts)! : sql`false`
}

/** Whether one person is inside a scope. */
export function reaches(scope: RosterScope, person: { id: string; familyId: string | null }): boolean {
  if (scope === 'all') return true
  return Boolean(scope.familyId && person.familyId === scope.familyId) || scope.studentIds.includes(person.id)
}
