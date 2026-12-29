// A PERSON'S FAMILY ACTS, run by the roster API for a caller its `reach` admitted (reach.ts personsFamilyEditor,
// familyAddressEditor). `editor` is the host's user making the change, kept with it in the record's history.
import { db } from './db'
import { takenByAnother } from './db-errors'
import { normalizeEmail } from './email-recipients'
import { fieldOf, type FormFields } from './roster-family-acts'
import {
  personRoleAndFamily, callerRoleAndFamily, createFamilyFor, ensureFamily, addFamilyPerson, personBirthDate,
} from './roster-person-family'
import { getFamily, updateFamily, updatePerson, type PersonData } from './roster-families'
import { courseRules } from './rules-context'
import type { Tx } from './take-payment'

export type FamilyActionResult = { ok?: boolean; error?: string; personId?: string }

/** Whether the person at this address is a parent of the family — own-family scope, not a role. */
export async function isParentByRole(tenantId: string, email: string | null, targetFamilyId: string | null): Promise<boolean> {
  if (!email || !targetFamilyId) return false
  const caller = await callerRoleAndFamily(tenantId, email.toLowerCase())
  return (caller?.role === 'mother' || caller?.role === 'father') && caller.familyId === targetFamilyId
}

/** An act's writes, all of them or none; an address or a number another person holds is answered in words. */
async function savedWhole(write: (tx: Tx) => Promise<FamilyActionResult>): Promise<FamilyActionResult> {
  try { return await db.transaction(write) } catch (e) { return takenByAnother(e) }
}

const trimmed = (f: FormFields, k: string) => fieldOf(f, k)?.trim()

/** The year of a birth date: a date has no zone, so its year is read off the day itself, never through a clock. */
const yearOfDay = (d: string | Date) => typeof d === 'string' ? Number(d.slice(0, 4)) : d.getUTCFullYear()

export async function addSpouseAct(tenantId: string, editor: string, f: FormFields): Promise<FamilyActionResult> {
  const personId = fieldOf(f, 'personId') as string
  const person = await personRoleAndFamily(tenantId, personId)
  if (!person) return { error: 'Person not found' }

  const firstName = trimmed(f, 'firstName')
  if (!firstName) return { error: 'First name is required' }

  const spouseRole = person.role === 'mother' ? 'father' : 'mother'
  return savedWhole(async tx => {
    const familyId = await ensureFamily(tenantId, personId, person.role, editor, tx)
    const spouseId = await addFamilyPerson(tenantId, familyId, {
      firstName,
      lastName:  trimmed(f, 'lastName') || null,
      email:     normalizeEmail(fieldOf(f, 'email') as string),
      phone:     trimmed(f, 'phone') || null,
      role:      spouseRole,
    }, tx)
    await updateFamily(tenantId, familyId, spouseRole === 'mother' ? { motherId: spouseId } : { fatherId: spouseId }, editor, tx)
    return { ok: true, personId: spouseId }
  })
}

export async function updateFamilyAddressAct(tenantId: string, editor: string, f: FormFields): Promise<FamilyActionResult> {
  const personId = fieldOf(f, 'personId')
  let familyId = fieldOf(f, 'familyId')
  const address = {
    addr1: trimmed(f, 'addr1') || null,
    addr2: trimmed(f, 'addr2') || null,
    city:  trimmed(f, 'city')  || null,
    state: trimmed(f, 'state') || null,
    zip:   trimmed(f, 'zip')   || null,
  }
  // No family named: the person's own, and a new one only when they have none.
  if (!familyId && personId) {
    const person = await personRoleAndFamily(tenantId, personId)
    if (!person) return { error: 'Person not found' }
    if (!person.familyId) {
      return savedWhole(async tx => {
        await updateFamily(tenantId, await createFamilyFor(tenantId, personId, person.role, editor, tx), address, editor, tx)
        return { ok: true }
      })
    }
    familyId = person.familyId
  }
  if (!familyId || !await getFamily(tenantId, familyId)) return { error: 'Family not found' }
  await updateFamily(tenantId, familyId, address, editor)
  return { ok: true }
}

export async function updatePersonAct(tenantId: string, editor: string, f: FormFields): Promise<FamilyActionResult> {
  const personId = fieldOf(f, 'personId') as string
  const person = await personRoleAndFamily(tenantId, personId)
  if (!person) return { error: 'Person not found' }

  const firstName = trimmed(f, 'firstName')
  if (!firstName) return { error: 'First name is required' }

  // A FIELD THE FORM DID NOT SEND IS LEFT AS IT IS: a student's form shows no email and no phone. A field sent empty is
  // emptied.
  const sent = (k: string) => fieldOf(f, k) != null
  const guardian = Number(fieldOf(f, 'guardian'))
  const updates: Partial<PersonData> = {
    firstName,
    ...(sent('lastName') ? { lastName: trimmed(f, 'lastName') || null } : {}),
    ...(sent('phone') ? { phone: trimmed(f, 'phone') || null } : {}),
    ...(sent('email') ? { email: normalizeEmail(fieldOf(f, 'email') as string) } : {}),
    ...(sent('preferredLanguage') ? { preferredLanguage: fieldOf(f, 'preferredLanguage') || null } : {}),
    ...(sent('birthDate') ? { birthDate: fieldOf(f, 'birthDate') || null } : {}),
    // Whose address a student uses: their own (0), the mother's (1), the father's (2).
    ...(sent('guardian') && [0, 1, 2].includes(guardian) ? { guardian } : {}),
  }

  const rawFirstGradeYear = fieldOf(f, 'firstGradeYear')
  if (rawFirstGradeYear?.trim()) {
    const n = parseInt(rawFirstGradeYear, 10)
    if (!isNaN(n)) {
      // Re-fetch birthDate from DB since we only selected email/role/familyId
      const existingBirthDate = await personBirthDate(tenantId, personId)
      const birthYear = updates.birthDate ? yearOfDay(updates.birthDate) : existingBirthDate ? yearOfDay(existingBirthDate) : null
      const earliest = birthYear ? birthYear + (await courseRules(tenantId)).earliestFirstGradeAge : null
      if (earliest && n < earliest) return { error: `First grade year must be at least ${earliest}` }
      updates.firstGradeYear = n
    }
  }

  return savedWhole(async tx => {
    await updatePerson(tenantId, personId, updates, editor, tx)
    return { ok: true }
  })
}

export async function addChildAct(tenantId: string, editor: string, f: FormFields): Promise<FamilyActionResult> {
  const personId = fieldOf(f, 'personId') as string
  const person = await personRoleAndFamily(tenantId, personId)
  if (!person) return { error: 'Person not found' }

  const firstName = trimmed(f, 'firstName')
  const firstGradeYear = parseInt(fieldOf(f, 'firstGradeYear') as string, 10)
  if (!firstName) return { error: 'First name is required' }
  if (isNaN(firstGradeYear)) return { error: 'First grade year is required' }
  const birthDateVal = fieldOf(f, 'birthDate') || null
  if (!birthDateVal) return { error: 'Date of birth is required' }
  const earliest = yearOfDay(birthDateVal as string) + (await courseRules(tenantId)).earliestFirstGradeAge
  if (firstGradeYear < earliest) return { error: `First grade year must be at least ${earliest}` }

  const childRole = fieldOf(f, 'gender')
  if (childRole !== 'boy' && childRole !== 'girl') return { error: 'Choose boy or girl' }

  return savedWhole(async tx => {
    const familyId = await ensureFamily(tenantId, personId, person.role, editor, tx)
    const childId = await addFamilyPerson(tenantId, familyId, {
      firstName,
      lastName:          trimmed(f, 'lastName') || null,
      gender:            childRole,
      firstGradeYear,
      birthDate:         fieldOf(f, 'birthDate') || null,
      guardian:          parseInt(fieldOf(f, 'guardian') as string, 10) || 0,
      preferredLanguage: fieldOf(f, 'preferredLanguage') || null,
      role:              childRole,
    }, tx)
    return { ok: true, personId: childId }
  })
}
