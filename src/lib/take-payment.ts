// TAKING WHAT IS BOOKED. An incoming payment, or a donation waiting for one, is taken as the first statement of the
// transaction that books it: an update naming the status it expects. No row changed means another run or another person
// has it, and nothing is booked. Every booking of an incoming payment calls this.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from './db'
import { birthId, dropIds } from './registry-id'
import { incomingPayments, rosterDonations } from '../tables'
import type { INCOMING_STATUSES, PAID_FOR } from '../value-lists'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type MatchedTo = { type: typeof PAID_FOR[number]; id: string }
type IncomingStatus = typeof INCOMING_STATUSES[number]

/** What a run books by itself. `held` is money a person set aside, so no run takes it. */
export const UNMATCHED: IncomingStatus[] = ['unmatched']
/** What a person may still match: unmatched, and held (a person's Undo). */
export const WAITING_ON_A_PERSON: IncomingStatus[] = ['unmatched', 'held']

/** Take a payment waiting in one of the statuses `from`: false when another has it. */
export async function takePayment(tx: Tx, tenantId: string, paymentId: string, to: MatchedTo, from: IncomingStatus[]): Promise<boolean> {
  const taken = await tx.update(incomingPayments)
    .set({ status: 'matched', matchedToType: to.type, matchedToId: to.id })
    .where(and(
      eq(incomingPayments.id, paymentId), eq(incomingPayments.tenantId, tenantId), inArray(incomingPayments.status, from),
    ))
    .returning({ id: incomingPayments.id })
  return taken.length === 1
}

/** Take a payment that is matched to one thing and match it to another: false when it is no longer matched to the first. */
export async function retakePayment(tx: Tx, tenantId: string, paymentId: string, from: MatchedTo, to: MatchedTo): Promise<boolean> {
  const taken = await tx.update(incomingPayments)
    .set({ matchedToType: to.type, matchedToId: to.id })
    .where(and(
      eq(incomingPayments.id, paymentId), eq(incomingPayments.tenantId, tenantId), eq(incomingPayments.status, 'matched'),
      eq(incomingPayments.matchedToType, from.type), eq(incomingPayments.matchedToId, from.id),
    ))
    .returning({ id: incomingPayments.id })
  return taken.length === 1
}

/** Whether the store refused a row because one of the keys that hold a payment to one booking has it already (tables.ts, the
 *  host's ledger: every such key's name ends in `_once`). */
function isRepeat(e: unknown): boolean {
  for (let x = e as { code?: string; constraint?: string; cause?: unknown } | undefined; x && typeof x === 'object'; x = x.cause as typeof x) {
    if (x.code === '23505' && x.constraint?.endsWith('_once')) return true
  }
  return false
}

/** A booking in one transaction, whose own code answers whether it booked. False too when the money is on the books
 *  already under its reference, its order or its form's key: nothing of it is written, and the caller says so. */
export async function bookOnce(book: (tx: Tx) => Promise<boolean>): Promise<boolean> {
  try {
    return await db.transaction(book)
  } catch (e) {
    if (isRepeat(e)) return false
    throw e
  }
}

/** Why money typed by hand is not booked, or null. It is above zero, and it carries what makes a repeat of it known: the
 *  key made when its form was opened, or a reference no other payment has (a Zelle's or PayPal's; never a cheque's number). */
export function typedMoneyRefusal(amount: number, key: { requestKey: string | null | undefined; reference: string | null }): string | null {
  if (!Number.isFinite(amount) || !(amount > 0)) return 'Enter an amount greater than zero.'
  if (!key.requestKey && !key.reference?.trim()) return 'Nothing was booked: the request names neither its form (requestKey) nor a reference, so sending it twice would book it twice.'
  return null
}

/** Keep a payment as its source named it, through `tx`; null when it is kept already, and its record id goes with it. */
export async function keepPayment(tx: Tx, payment: Omit<typeof incomingPayments.$inferInsert, 'id'>): Promise<string | null> {
  const id = await birthId(tx, 'incoming_payment', payment.tenantId)
  const kept = await tx.insert(incomingPayments).values({ id, ...payment })
    .onConflictDoNothing({
      target: [incomingPayments.tenantId, incomingPayments.source, incomingPayments.referenceId],
      where: sql`${incomingPayments.referenceId} IS NOT NULL`,
    })
    .returning({ id: incomingPayments.id })
  if (kept.length === 1) return id
  await dropIds(tx, [id], payment.tenantId)
  return null
}

/** Thrown inside a booking's transaction, so that what it wrote is undone. */
class NotTaken extends Error {
  constructor(readonly what: 'payment' | 'donation') { super(`the ${what} is no longer waiting`) }
}

/** Match a payment to a pending donation: both change or neither does. Answers what was no longer waiting, or null. */
export async function matchDonation(tenantId: string, paymentId: string, donationId: string, from: IncomingStatus[]): Promise<'payment' | 'donation' | null> {
  try {
    await db.transaction(async tx => {
      if (!(await takePayment(tx, tenantId, paymentId, { type: 'donation', id: donationId }, from))) throw new NotTaken('payment')
      const received = await tx.update(rosterDonations)
        .set({ status: 'received', paymentId })
        .where(and(eq(rosterDonations.id, donationId), eq(rosterDonations.tenantId, tenantId), eq(rosterDonations.status, 'pending')))
        .returning({ id: rosterDonations.id })
      if (received.length !== 1) throw new NotTaken('donation')
    })
  } catch (e) {
    if (e instanceof NotTaken) return e.what
    throw e
  }
  return null
}
