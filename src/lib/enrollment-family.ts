// THE FAMILY AN ENROLLMENT BELONGS TO — the family id an enrollment's record id leads to, answered by the roster
// API's public door `record.enrollmentFamily`, so a caller resolving a record id reads no roster table.
import { and, eq } from 'drizzle-orm'
import { db } from './db'
import { familyEnrollments } from '../tables'

/** The family id of the tenant's enrollment, or null when the tenant has no such enrollment. */
export async function enrollmentFamilyId(tenantId: string, id: string): Promise<string | null> {
  const [row] = await db.select({ familyId: familyEnrollments.familyId }).from(familyEnrollments)
    .where(and(eq(familyEnrollments.id, id), eq(familyEnrollments.tenantId, tenantId))).limit(1)
  return row?.familyId ?? null
}
