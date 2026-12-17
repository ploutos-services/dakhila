// THE TEACHER'S SCHOOL-DOMAIN ADDRESS RULE, in a file that reads nothing: a host page that
// applies it to rows the roster API gave it must not carry teacher-classroom-address.ts's store reads into its reach.
// teacher-classroom-address.ts holds the reads and re-exports these.

/** Is this a teacher-domain address? Children of a teacher are not allowed to
 *  use the teacher-domain address — a student never stands on one, own or borrowed. */
export function isTeacherDomainAddress(address: string, domain: string): boolean {
  return address.trim().toLowerCase().endsWith(`@${domain.trim().toLowerCase()}`)
}

export type HasClassroomEmail = { email: string | null | undefined; classroomEmail: string | null | undefined }

/**
 * The teacher's school-domain address, or null when they have none.
 *
 * A PRIMARY address in the teacher domain IS the classroom address: if the primary email
 * address is in the teacher domain, the other column is irrelevant. Otherwise the
 * generated column.
 */
export function teacherClassroomAddress(p: HasClassroomEmail, domain: string): string | null {
  const primary = p.email?.trim().toLowerCase()
  if (primary && isTeacherDomainAddress(primary, domain)) return primary
  const a = p.classroomEmail?.trim().toLowerCase()
  return a ? a : null
}
