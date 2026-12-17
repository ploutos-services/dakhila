// THE ROSTER NAMES OF PERSONS, READ FROM THE STORE: the roster's own process fills newsletterRows' names with it
// (newsletters-store.ts PersonNames). Deleted persons included, so older ids still resolve.
import { and, eq, inArray } from 'drizzle-orm'
import { db } from './db'
import { persons } from '../tables'

export async function storePersonNames(tenantId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const rows = await db.select({ id: persons.id, first: persons.firstName, last: persons.lastName }).from(persons)
    .where(and(eq(persons.tenantId, tenantId), inArray(persons.id, ids)))
  return new Map(rows.map(p => [p.id, [p.first, p.last].filter(Boolean).join(' ')]))
}
