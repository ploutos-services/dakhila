// THE RUNS: the host's work that no person starts, each a name of the roster's own. A run calls with the host's
// certificate and a header naming it (ports.ts `Identity.runHeader`), and only on the operations whose `runs` name it
// (routes.ts). The name is a label for least privilege and for the log; the certificate alone proves who calls.
//
//   newsletter-authors  who each address is (person.identities), and the names of the persons who wrote the
//                       postings a host shows (person.names)
//   meet-teachers       each linked class's teachers and their classroom addresses (classroom.teacherAddresses)
//   course-links        the linked classes and the persons who own an address (classroom.links, person.byAddress
//                       own-exact)
//   seed                the comment codes, evaluation templates and roles a new tenant starts with
//   role-mailboxes      the tenant's role mailboxes and whether an address is a person's (role.directory,
//                       role.personHolding), for the host's sends and its dowry gate
//   cash-ledger         the enrollment payments booked to the host's ledger transactions (cash.enrollmentPayments)
//   link-reach          which addresses a tenant's persons hold, for the host's roster link (person.addressesHeld)
//   proof               the host's production proof (proof.roundTrip): a mark written, read back and deleted, on a
//                       synthetic tenant only, from the host's proof certificate (Identity.proofApplication), never
//                       the host's own

import { NOTHING, type Reach } from './reached'

export const RUNS = ['newsletter-authors', 'meet-teachers', 'course-links', 'seed', 'role-mailboxes', 'cash-ledger', 'link-reach', 'proof'] as const

export type RunName = typeof RUNS[number]

/** What each run reaches on the operations that name it. The course links are the classes' and an own address alone:
 *  no enrollment, no teacher row, no contact. */
export const RUN_REACH: Record<RunName, Reach> = {
  'newsletter-authors': 'all', 'meet-teachers': 'all', 'course-links': NOTHING, seed: 'all', 'role-mailboxes': 'all',
  'cash-ledger': 'all', 'link-reach': 'all', proof: 'all',
}

export function isRun(name: string): name is RunName {
  return (RUNS as readonly string[]).includes(name)
}
