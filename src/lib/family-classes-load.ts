// A family's classroom table for an email: the store reads. family-classes-build.ts builds the table from a family
// card and its FamilyFacts; the universe answers carry the facts, and code without them reads them here.

import { db } from './db'
import { rosterAvailableClasses, rosterCourseCatalog } from '../tables'
import { eq, inArray } from 'drizzle-orm'
import { getSchoolDays } from './roster-teacher-vacation'
import { type FamilyFacts } from './family-classes-build'



/** The family facts for these classes in a school year, read from the store. */
export async function familyFactsFor(tenantId: string, year: number, classIds: string[]): Promise<FamilyFacts> {
  const schoolStart = (await getSchoolDays(tenantId, year))[0]?.date ?? null
  const deptRows = classIds.length
    ? await db.select({ id: rosterAvailableClasses.id, department: rosterCourseCatalog.department })
        .from(rosterAvailableClasses)
        .leftJoin(rosterCourseCatalog, eq(rosterCourseCatalog.id, rosterAvailableClasses.courseId))
        .where(inArray(rosterAvailableClasses.id, classIds))
    : []
  return { schoolStart, departments: Object.fromEntries(deptRows.map(r => [r.id, r.department])) }
}
