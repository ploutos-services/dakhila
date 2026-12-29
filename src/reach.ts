// WHO MAY, AND WHAT THEY REACH, asked by the server before an operation's body runs (server.ts). Each function answers
// null (refused: 403, in the route's `refusal` words), 'all', or the caller's own parts (reached.ts). A read that serves
// only the decision is made here. A file that declares routes takes its `reach` from this one and may not import the
// access module (scripts/check-imports.ts), so no body decides again.
import { may, ownFamilyOf } from './access'
import type { Permission } from './access-rule'
import { field } from './op'
import { own, NOTHING, type Reach } from './reached'
import type { PersonCall } from './routes'
import { getTeacherStudentIds, classIdsOfFamily, classIdsTaughtBy } from './lib/roster-roles'
import { evaluationClass, evaluationFamilyMayView } from './lib/eval-data'
import { isParentOf } from './lib/roster-family-acts'
import { isParentByRole } from './lib/roster-person-acts'
import { personRoleAndFamily } from './lib/roster-person-family'
import { getDirectFamily, keepsATree, getPersonByEmail as treePersonByEmail } from './lib/genealogy'
import { ownsScope, scopeAsked, scopeExists } from './lib/newsletter-scope'

/** A call as the decision sees it: before anything is reached. */
export type Asker = Omit<PersonCall, 'reach' | 'holds'>
export type ReachOf = (c: Asker) => Promise<Reach | null>

/** The permission, as the contract states it, and the decision that asks it and nothing else. */
export function asks(permission: Permission): { permission: Permission; reach: ReachOf } {
  return { permission, reach: async c => may(c.caller, permission) ? 'all' : null }
}

/** No person: a public door, or an operation only a run calls. */
export const nobody: ReachOf = async () => null

/** Any signed-in caller: the body finds their own record by the address they signed in with, or answers what is open to
 *  every member. */
export const signedIn: ReachOf = async () => NOTHING

/** Any one of the permissions. */
export const anyOf = (...permissions: Permission[]): ReachOf => async c =>
  permissions.some(p => may(c.caller, p)) ? 'all' : null

/** Any signed-in caller, with their own family (null when they belong to none). */
export const ownFamily: ReachOf = async c => own({ family: await ownFamilyOf(c.store, c.caller) })

/** A caller who belongs to a family, and that family. */
export const familyMember: ReachOf = async c => {
  const family = await ownFamilyOf(c.store, c.caller)
  return family ? own({ family }) : null
}

/** The permission, for the caller's own family alone (null when they belong to none). */
export const forOwnFamily = (permission: Permission): ReachOf => async c =>
  may(c.caller, permission) ? ownFamily(c) : null

/** Everyone for the permission; any other signed-in caller, their own family. */
export const allOrOwnFamily = (permission: Permission): ReachOf => async c =>
  may(c.caller, permission) ? 'all' : ownFamily(c)

/** The permission, or the caller's own family when it is the family the call is about. `familyOf` answers undefined when
 *  the record the call names does not exist: such a caller reaches nothing, and the body says it is not found. */
export const permissionOrFamily = (permission: Permission, familyOf: (c: Asker) => string | null | undefined | Promise<string | null | undefined>): ReachOf => async c => {
  if (may(c.caller, permission)) return 'all'
  const family = await familyOf(c)
  if (family === undefined) return NOTHING
  return family !== null && (await ownFamilyOf(c.store, c.caller)) === family ? own({ family }) : null
}

/** A dashboard names no family, or one the caller may read. */
export const dashboardFamilyReach: ReachOf = async c =>
  c.query.family ? permissionOrFamily('roster.read', () => c.query.family)(c) : NOTHING

/** roster.read: the whole school. Else the caller's own family and, a teacher, this school year's students of their
 *  classes. Everyone is admitted: the reach decides what they are handed, an empty list and never a refusal. */
export const rosterRows: ReachOf = async c => {
  if (may(c.caller, 'roster.read')) return 'all'
  const [family, students] = await Promise.all([
    ownFamilyOf(c.store, c.caller),
    c.caller.active.includes('teacher') ? getTeacherStudentIds(c.caller.email, c.tenant.id) : Promise.resolve([]),
  ])
  return own({ family, students })
}

/** roster.read: every class. Else the classes the caller teaches or their own family's students are in. */
export const classRows: ReachOf = async c => {
  if (may(c.caller, 'roster.read')) return 'all'
  const family = await ownFamilyOf(c.store, c.caller)
  const [taught, ofFamily] = await Promise.all([classIdsTaughtBy(c.caller.email, c.tenant.id), classIdsOfFamily(c.tenant.id, family)])
  return own({ family, taught, classes: new Set([...taught, ...ofFamily]) })
}

/** placement.approve (the principal's): every class. Else a holder of `permission` for a class they teach, `classOf` the
 *  one the call is about. */
export const classTeacher = (permission: Permission, classOf: (c: Asker) => string | null): ReachOf => async c => {
  if (may(c.caller, 'placement.approve')) return 'all'
  const id = classOf(c)
  if (!id || !may(c.caller, permission)) return null
  const taught = await classIdsTaughtBy(c.caller.email, c.tenant.id)
  return taught.has(id) ? own({ taught }) : null
}

/** roster.write, or a parent (mother or father) of the family the path names. */
export const writerOrParent: ReachOf = async c => {
  if (may(c.caller, 'roster.write')) return 'all'
  return await isParentOf(c.tenant.id, c.caller.email, c.params.id) ? own({ family: c.params.id }) : null
}

/** As writerOrParent, and anyone else is admitted reaching nothing: they hear that an address is free. */
export const writerOrParentElseNothing: ReachOf = async c => await writerOrParent(c) ?? NOTHING

const formField = (c: Asker, k: string): string | null => {
  const v = field.obj(field.obj(c.body).fields)[k]
  return typeof v === 'string' && v ? v : null
}

/** roster.write, or a parent of the family of the person the form names. A person who is not there is for the act to say. */
export const personsFamilyEditor: ReachOf = async c => {
  if (may(c.caller, 'roster.write')) return 'all'
  const personId = formField(c, 'personId')
  const person = personId ? await personRoleAndFamily(c.tenant.id, personId) : null
  if (!person) return NOTHING
  return await isParentByRole(c.tenant.id, c.caller.email, person.familyId) ? own({ family: person.familyId }) : null
}

/** A family's address: the family the form names, else the named person's. Its reader (family.get's rule) who also
 *  writes the roster or is its parent; for a person with no family yet, a writer or that person, a parent, themselves. */
export const familyAddressEditor: ReachOf = async c => {
  const writer = may(c.caller, 'roster.write')
  let family = formField(c, 'familyId')
  if (!family) {
    const personId = formField(c, 'personId')
    const person = personId ? await personRoleAndFamily(c.tenant.id, personId) : null
    if (!person) return NOTHING
    if (!person.familyId) {
      const themselves = (person.role === 'mother' || person.role === 'father') && person.email?.toLowerCase() === c.caller.email.toLowerCase()
      return writer ? 'all' : themselves ? NOTHING : null
    }
    family = person.familyId
  }
  const reads = may(c.caller, 'roster.read') || (await ownFamilyOf(c.store, c.caller)) === family
  if (!reads) return null
  if (writer) return 'all'
  return await isParentByRole(c.tenant.id, c.caller.email, family) ? own({ family }) : null
}

/** genealogy.write: the whole tree. Else a person recorded in it, by the address they signed in with: their direct family. */
export const treeRows: ReachOf = async c => {
  if (may(c.caller, 'genealogy.write')) return 'all'
  const self = await treePersonByEmail(c.tenant.id, c.caller.email)
  return self && await keepsATree(c.tenant.id) ? own({ tree: await getDirectFamily(c.tenant.id, self.id) }) : null
}

/** placement.approve, a teacher of the evaluated class, or the evaluated student's family; an evaluation that is not
 *  there is for the body to say. */
export const evaluationReader: ReachOf = async c => {
  if (may(c.caller, 'placement.approve')) return 'all'
  if (may(c.caller, 'placement.read')) {
    const [of, taught] = await Promise.all([evaluationClass(c.tenant.id, c.params.id), classIdsTaughtBy(c.caller.email, c.tenant.id)])
    if (of && taught.has(of)) return own({ taught })
  }
  return await evaluationFamilyMayView(c.tenant.id, c.params.id, c.caller.email) === false ? null : NOTHING
}

/** newsletter.read, or the asked family's or person's own people; a family or person not there is for the body to say. */
export const newsletterReader: ReachOf = async c => {
  if (may(c.caller, 'newsletter.read')) return 'all'
  const ask = scopeAsked(c.query)
  if (await ownsScope(c.tenant.id, c.caller.email, ask)) return NOTHING
  return await scopeExists(c.tenant.id, ask) ? null : NOTHING
}

/** google.read; and roster.read too when the call asks for contacts. */
export const addressReader: ReachOf = async c => {
  if (!may(c.caller, 'google.read')) return null
  const extras = field.obj(c.body).with
  return Array.isArray(extras) && extras.includes('contact') && !may(c.caller, 'roster.read') ? null : 'all'
}
