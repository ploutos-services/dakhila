// A PERSON'S FAMILY, WRITTEN — a family made for them, a spouse or a child added. The caller parses the form and decides
// who may; these read and add. A change to a row that is already there goes through roster-families.ts updatePerson and
// updateFamily, which keep its history.
import { and, eq, isNull } from 'drizzle-orm'
import { db } from './db'
import { persons, rosterFamilies } from '../tables'
import { nextLegacyFamilyId, updatePerson, type On } from './roster-families'
import { birthId } from './registry-id'

/** The live person's address, role and family within the tenant; null when there is none. */
export async function personRoleAndFamily(tenantId: string, personId: string, on: On = db) {
  const [person] = await on
    .select({ email: persons.email, role: persons.role, familyId: persons.familyId })
    .from(persons)
    .where(and(eq(persons.id, personId), eq(persons.tenantId, tenantId), isNull(persons.deletedAt)))
    .limit(1)
  return person ?? null
}

/** The role and family of the live person whose address is exactly `email` (callers lower-case it). */
export async function callerRoleAndFamily(tenantId: string, email: string) {
  const [caller] = await db
    .select({ role: persons.role, familyId: persons.familyId })
    .from(persons)
    .where(and(eq(persons.tenantId, tenantId), eq(persons.email, email), isNull(persons.deletedAt)))
    .limit(1)
  return caller ?? null
}

/** A new family holding the person as mother or father (by role), with the person linked to it, under `editor`. */
export async function createFamilyFor(tenantId: string, personId: string, role: string | null, editor: string | null, on: On = db): Promise<string> {
  return on.transaction(async tx => {
    const id = await birthId(tx, 'family', tenantId)
    await tx.insert(rosterFamilies).values({
      id, tenantId, legacyFamilyId: await nextLegacyFamilyId(tenantId, tx),
      motherId: role === 'mother' ? personId : null,
      fatherId: role === 'father' ? personId : null,
    })
    await updatePerson(tenantId, personId, { familyId: id }, editor, tx)
    return id
  })
}

/** The person's family, created (holding them by role) when they have none. */
export async function ensureFamily(tenantId: string, personId: string, role: string | null, editor: string | null, on: On = db): Promise<string> {
  const p = await personRoleAndFamily(tenantId, personId, on)
  if (p?.familyId) return p.familyId
  return createFamilyFor(tenantId, personId, role, editor, on)
}

/** A new person in the family — a registry id first, then the row — answering the new id. */
export async function addFamilyPerson(tenantId: string, familyId: string, fields: Omit<typeof persons.$inferInsert, 'id' | 'tenantId' | 'familyId'>, on: On = db): Promise<string> {
  return on.transaction(async tx => {
    const id = await birthId(tx, 'person', tenantId)
    await tx.insert(persons).values({ id, tenantId, familyId, ...fields })
    return id
  })
}

/** The birth date on the tenant's person. */
export async function personBirthDate(tenantId: string, personId: string): Promise<string | null> {
  const [existing] = await db.select({ birthDate: persons.birthDate }).from(persons)
    .where(and(eq(persons.id, personId), eq(persons.tenantId, tenantId))).limit(1)
  return existing?.birthDate ?? null
}
