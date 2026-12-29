// PAYPAL'S CAPTURE IS THE NAME OF THE MONEY. PayPal's transaction report names captures only, never orders, so a row
// that keeps an order alone cannot be told from new money. `heldCaptures` says which captures the books already hold;
// `fillMissingCaptures` asks PayPal for the capture of every row that lacks it.
import { and, eq, gt, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm'
import { db } from './db'
import { cashEnrollmentPayments, eventPayments, incomingPayments, rosterDonations } from '../tables'
import { setEntryReference } from './ledger'
import { readOrderCapture } from './paypal'
import { bookOnce, type MatchedTo } from './take-payment'

/** Of these captures, the ones a payment on the books already holds, and what each paid for. */
export async function heldCaptures(tenantId: string, captures: string[]): Promise<Map<string, MatchedTo>> {
  if (captures.length === 0) return new Map()
  const [enrollments, eventsPaid, donations] = await Promise.all([
    db.select({ capture: cashEnrollmentPayments.referenceId, id: cashEnrollmentPayments.enrollmentId }).from(cashEnrollmentPayments)
      .where(and(eq(cashEnrollmentPayments.tenantId, tenantId), eq(cashEnrollmentPayments.method, 'paypal'), inArray(cashEnrollmentPayments.referenceId, captures))),
    db.select({ capture: eventPayments.captureId, reference: eventPayments.referenceId, id: eventPayments.id }).from(eventPayments)
      .where(and(eq(eventPayments.tenantId, tenantId), eq(eventPayments.method, 'paypal'),
        or(inArray(eventPayments.captureId, captures), inArray(eventPayments.referenceId, captures)))),
    db.select({ capture: rosterDonations.captureId, id: rosterDonations.id }).from(rosterDonations)
      .where(and(eq(rosterDonations.tenantId, tenantId), inArray(rosterDonations.captureId, captures))),
  ])
  const held = new Map<string, MatchedTo>()
  for (const r of donations) if (r.capture) held.set(r.capture, { type: 'donation', id: r.id })
  for (const r of eventsPaid) {
    const capture = r.capture ?? r.reference
    if (capture) held.set(capture, { type: 'event', id: r.id })
  }
  for (const r of enrollments) if (r.capture) held.set(r.capture, { type: 'enrollment', id: r.id })
  return held
}

export type MissingCapture = { kind: MatchedTo['type']; id: string; why: string }

/** Give every stored PayPal payment that lacks its capture the one PayPal answers for its order; the rows PayPal could
 *  not answer for are returned. Repeatable: a row filled is not asked about again. */
export async function fillMissingCaptures(tenantId: string): Promise<MissingCapture[]> {
  const missing: MissingCapture[] = []

  // An event paid by card keeps its capture; its reference is the same fact.
  await db.update(eventPayments).set({ referenceId: eventPayments.captureId })
    .where(and(eq(eventPayments.tenantId, tenantId), eq(eventPayments.method, 'paypal'), isNotNull(eventPayments.captureId), isNull(eventPayments.referenceId)))

  const enrollments = await db
    .select({ id: cashEnrollmentPayments.id, order: cashEnrollmentPayments.paypalOrderId, entry: cashEnrollmentPayments.transactionId })
    .from(cashEnrollmentPayments)
    .where(and(
      eq(cashEnrollmentPayments.tenantId, tenantId), eq(cashEnrollmentPayments.method, 'paypal'), gt(cashEnrollmentPayments.amount, '0'),
      or(isNull(cashEnrollmentPayments.referenceId), eq(cashEnrollmentPayments.referenceId, cashEnrollmentPayments.paypalOrderId)),
    ))
  for (const r of enrollments) {
    const capture = r.order ? (await readOrderCapture(r.order))?.captureId : null
    if (!capture) { missing.push({ kind: 'enrollment', id: r.id, why: r.order ? 'PayPal answers no capture for its order' : 'it keeps no order' }); continue }
    const filled = await bookOnce(async tx => {
      await tx.update(cashEnrollmentPayments).set({ referenceId: capture })
        .where(and(eq(cashEnrollmentPayments.id, r.id), eq(cashEnrollmentPayments.tenantId, tenantId)))
      if (r.entry) await setEntryReference(tx, tenantId, r.entry, capture)
      return true
    })
    if (!filled) missing.push({ kind: 'enrollment', id: r.id, why: 'another payment already holds its capture' })
  }

  const donations = await db
    .select({ id: rosterDonations.id, order: rosterDonations.paypalOrderId, capture: rosterDonations.captureId, payment: incomingPayments.id })
    .from(rosterDonations)
    .innerJoin(incomingPayments, eq(incomingPayments.id, rosterDonations.paymentId))
    .where(and(
      eq(rosterDonations.tenantId, tenantId), isNotNull(rosterDonations.paypalOrderId), eq(incomingPayments.source, 'paypal'),
      or(isNull(rosterDonations.captureId), isNull(incomingPayments.referenceId), ne(incomingPayments.referenceId, rosterDonations.captureId)),
    ))
  for (const r of donations) {
    const capture = r.capture ?? (await readOrderCapture(r.order!))?.captureId
    if (!capture) { missing.push({ kind: 'donation', id: r.id, why: 'PayPal answers no capture for its order' }); continue }
    const [other] = await db.select({ id: incomingPayments.id }).from(incomingPayments)
      .where(and(eq(incomingPayments.tenantId, tenantId), eq(incomingPayments.referenceId, capture), ne(incomingPayments.id, r.payment))).limit(1)
    if (other) { missing.push({ kind: 'donation', id: r.id, why: `another incoming payment, ${other.id}, already holds its capture` }); continue }
    await db.transaction(async tx => {
      await tx.update(incomingPayments).set({ referenceId: capture })
        .where(and(eq(incomingPayments.id, r.payment), eq(incomingPayments.tenantId, tenantId)))
      await tx.update(rosterDonations).set({ captureId: capture })
        .where(and(eq(rosterDonations.id, r.id), eq(rosterDonations.tenantId, tenantId)))
    })
  }
  return missing
}
