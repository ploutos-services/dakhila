// THE LISTS OF VALUES THE ROSTER'S COLUMNS HOLD, each written once. A column takes its type from its list, and the
// database a CHECK with the same list (`oneOf`): a value outside it is refused by the store, whoever writes it.
import { sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { check, type CheckBuilder } from 'drizzle-orm/pg-core'

export const GENDERS = ['male', 'female', 'boy', 'girl', 'unknown', 'child'] as const
export const FAMILY_ROLES = ['mother', 'father', 'boy', 'girl'] as const
export const TEACHER_KINDS = ['lead', 'regular', 'backup'] as const
export const TEXT_DIRECTIONS = ['in', 'out'] as const
export const TEXT_KINDS = ['new', 'auto'] as const
export const TEXT_OPT_OUTS = ['STOP', 'START', 'HELP'] as const
export const RELATIONSHIP_STATUSES = ['active', 'divorced', 'separated', 'widowed'] as const
export const ENROLLMENT_STATUSES = ['pending', 'enrolled', 'cancelled', 'opted_out'] as const
/** Every way a family's enrollment money comes. */
export const PAYMENT_METHODS = ['paypal', 'zelle', 'cash', 'check'] as const
/** The ways of paying that give a payment a reference of their own: the source of an incoming payment, an event's money. */
export const REFERENCED_METHODS = ['paypal', 'zelle'] as const
export const EVENT_PAYMENT_STATUSES = ['pending', 'paid'] as const
export const INCOMING_STATUSES = ['unmatched', 'held', 'matched', 'ignored'] as const
/** What a payment paid for. */
export const PAID_FOR = ['enrollment', 'event', 'donation'] as const
export const DONATION_STATUSES = ['pending', 'received', 'receipted'] as const

export type PaymentMethod = typeof PAYMENT_METHODS[number]
export type ReferencedMethod = typeof REFERENCED_METHODS[number]

const quoted = (list: readonly string[]): string => list.map(v => `'${v}'`).join(', ')

/** A CHECK that the column holds one of its list, or nothing where it may be null. The list is the column's own `enum`;
 *  value-lists.test.ts holds the two together. `name`: the CHECK's name in the store, where it is older than this rule. */
export function oneOf(table: string, column: AnyColumn, list: readonly string[], name = `${table}_${column.name}_list`): CheckBuilder {
  return check(name, sql`${column} in (${sql.raw(quoted(list))})`)
}

/** The condition of an index over money that came with a reference of its own, from the same list. */
export const referenced = (method: AnyColumn): SQL => sql`${method} in (${sql.raw(quoted(REFERENCED_METHODS))})`
