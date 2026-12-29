// BOOKING PAYPAL'S MONEY (the roster's): PayPal's transactions kept as incoming payments, matched to an enrollment
// that still owes, booked as the ledger's cash rows, and the fee PayPal charged written back. PayPal itself — its
// orders, captures, refunds, notices and reporting reads — is the host's payments port; this file only books what that
// port reads.
import { db } from './db'
import {
  incomingPayments, familyEnrollments, cashEnrollmentPayments,
  rosterFamilies, persons, PAYMENT_CHARACTER_TUITION,
} from '../tables'
import { eq, and, isNull, inArray, sql } from 'drizzle-orm'
import { owedAndPaid } from './tuition-owed-store'
import { maybeMarkEnrollmentPaid } from './enrollment-ops'
import { birthId } from './registry-id'
import { accountRow, bookEntry, setEntryReference } from './ledger'
import { readOrderCapture, readPaypalTransactions, type PaypalTransaction } from './paypal'
import { namedAsPayer } from './name-tokens'
import { heldCaptures } from './paypal-captures'
import { bookOnce, keepPayment, takePayment, UNMATCHED } from './take-payment'

export async function importPaypalTransactions(tenantId: string, transactions: PaypalTransaction[]): Promise<number> {
  let imported = 0
  // A payment taken at the school's own checkout is on the books under its capture already.
  const held = await heldCaptures(tenantId, transactions.map(t => t.transactionId))
  for (const t of transactions) {
    if (held.has(t.transactionId)) continue
    const existing = await db
      .select({ id: incomingPayments.id })
      .from(incomingPayments)
      .where(and(
        eq(incomingPayments.tenantId, tenantId),
        eq(incomingPayments.referenceId, t.transactionId),
      ))
      .limit(1)

    if (existing.length > 0) continue

    // Another run may have kept it since it was looked for: it is kept, and counted, once.
    const kept = await db.transaction(tx => keepPayment(tx, {
      tenantId,
      source: 'paypal',
      amount: t.amount,
      processingFee: t.processingFee,
      senderName: t.senderName,
      senderEmail: t.senderEmail,
      referenceId: t.transactionId,
      receivedAt: t.date,
      receivedAtUtc: t.receivedAtUtc,
      status: 'unmatched',
    }))
    if (kept) imported++
  }
  return imported
}

export async function matchPaypalPayments(tenantId: string): Promise<{ matched: number; unmatched: number }> {
  const unmatchedPayments = await db
    .select()
    .from(incomingPayments)
    .where(and(
      eq(incomingPayments.tenantId, tenantId),
      eq(incomingPayments.source, 'paypal'),
      eq(incomingPayments.status, 'unmatched'),
    ))

  // A payment another run or a person took meanwhile is in neither count.
  let matched = 0
  let unmatched = 0
  const held = await heldCaptures(tenantId, unmatchedPayments.flatMap(p => p.referenceId ? [p.referenceId] : []))

  for (const payment of unmatchedPayments) {
    // Money the books already hold is matched to what it paid for; nothing is booked again.
    const paidFor = payment.referenceId ? held.get(payment.referenceId) : undefined
    if (paidFor) {
      if (await db.transaction(tx => takePayment(tx, tenantId, payment.id, paidFor, UNMATCHED))) matched++
      continue
    }

    let matchedEnrollmentId: string | null = null

    // Booked only when the payer has both the first and the last name of a parent, as Zelle's (zelle.ts). Anything less
    // stays unmatched for the office, a payment from a parent's own address included.
    if (payment.senderName) {
      const enrollmentRows = await db
        .select({
          id:        familyEnrollments.id,
          familyId:  familyEnrollments.familyId,
          fatherId:  rosterFamilies.fatherId,
          motherId:  rosterFamilies.motherId,
        })
        .from(familyEnrollments)
        .innerJoin(rosterFamilies, eq(rosterFamilies.id, familyEnrollments.familyId))
        .where(and(
          eq(familyEnrollments.tenantId, tenantId),
          sql`${familyEnrollments.status} != 'cancelled'`,
        ))

      const candidates: { id: string; familyId: string | null; names: string[] }[] = []
      const owing = await owedAndPaid(enrollmentRows.map(e => e.id))
      for (const e of enrollmentRows) {
        const money = owing.get(e.id)
        if (!money || money.owed <= 0 || money.paid >= money.owed) continue

        const parentIds = [e.fatherId, e.motherId].filter(Boolean) as string[]
        const parents = parentIds.length > 0
          ? await db
              .select({ firstName: persons.firstName, lastName: persons.lastName })
              .from(persons)
              .where(inArray(persons.id, parentIds))
          : []
        candidates.push({ id: e.id, familyId: e.familyId, names: parents.map(p => `${p.firstName ?? ''} ${p.lastName ?? ''}`) })
      }

      const named = namedAsPayer(payment.senderName, candidates)
      if (named.length === 1) matchedEnrollmentId = named[0].id
      else if (named.length > 1 && payment.senderEmail) {
        // Several enrollments under that name: the payer's address says which family, and its first that owes takes it.
        const [person] = await db
          .select({ familyId: persons.familyId })
          .from(persons)
          .where(and(
            eq(persons.tenantId, tenantId),
            eq(persons.email, payment.senderEmail),
            isNull(persons.deletedAt),
          ))
          .limit(1)
        if (person?.familyId) matchedEnrollmentId = named.find(c => c.familyId === person.familyId)?.id ?? null
      }
    }

    if (!matchedEnrollmentId) { unmatched++; continue }
    const enrollmentId = matchedEnrollmentId

    // Book the payment against the matched enrollment
    const paypalAccount = await accountRow(tenantId, 'paypal')

    const booked = await bookOnce(async (tx) => {
      // The payment is taken first: two runs at once book it once.
      if (!(await takePayment(tx, tenantId, payment.id, { type: 'enrollment', id: enrollmentId }, UNMATCHED))) return false
      const txn = { id: await bookEntry(tx, {
        id: await birthId(tx, 'ledger_entry', tenantId),
        tenantId,
        bankAccountId: paypalAccount?.id ?? null,
        amount: payment.amount,
        direction: 'in',
        type: 'enrollment_payment',
        paidAt: payment.receivedAt,
        referenceId: payment.referenceId ?? null,
        notes: `Auto-matched from PayPal sync — ${payment.senderName ?? payment.senderEmail ?? 'unknown'}`,
      }) }

      await tx.insert(cashEnrollmentPayments).values({
        tenantId,
        enrollmentId,
        transactionId: txn.id,
        amount: payment.amount,
        character: PAYMENT_CHARACTER_TUITION,
        method: 'paypal',
        notes: `Auto-matched from PayPal sync — ${payment.senderName ?? payment.senderEmail ?? 'unknown'}`,
        bankAccountId: paypalAccount?.id ?? null,
        processingFee: payment.processingFee,
        paidAt: payment.receivedAt,
        referenceId: payment.referenceId ?? null,
      })

      return true
    })
    if (!booked) continue

    await maybeMarkEnrollmentPaid(tenantId, enrollmentId)
    matched++
  }

  return { matched, unmatched }
}

// ---------------------------------------------------------------------------
// Reconcile — PayPal is the authority on what it charged us
// ---------------------------------------------------------------------------

export type PaypalReconcileResult = {
  examined: number
  feesFilled: number
  idsFilled: number
  unresolved: Array<{ paymentId: string; paidAt: string | null; amount: string; why: string }>
}

// Ask PayPal what it charged, for every paypal payment whose fee or transaction id is
// missing, and write back what it answers. Repeatable by construction: a row PayPal has
// already answered for is not asked about again, and a row it cannot answer for is
// reported rather than filled with a guess.
//
// Two routes in, because the rows were written by two different paths:
//   paypal_order_id present -> GET /v2/checkout/orders/{id} gives capture id AND fee
//   reference_id present    -> already the transaction id; the reporting API gives the fee
export async function reconcilePaypalFees(tenantId: string): Promise<PaypalReconcileResult> {
  const rows = await db
    .select({
      id:            cashEnrollmentPayments.id,
      amount:        cashEnrollmentPayments.amount,
      paidAt:        cashEnrollmentPayments.paidAt,
      fee:           cashEnrollmentPayments.processingFee,
      orderId:       cashEnrollmentPayments.paypalOrderId,
      referenceId:   cashEnrollmentPayments.referenceId,
      transactionId: cashEnrollmentPayments.transactionId,
    })
    .from(cashEnrollmentPayments)
    .where(and(
      eq(cashEnrollmentPayments.tenantId, tenantId),
      eq(cashEnrollmentPayments.method, 'paypal'),
    ))

  // A fee of exactly 0 on a paypal payment is the defect this reconcile exists for —
  // PayPal charges for every one of them — so it is treated as missing, not as answered.
  const wanted = rows.filter(r => r.fee == null || parseFloat(String(r.fee)) === 0 || !r.referenceId)

  const result: PaypalReconcileResult = { examined: wanted.length, feesFilled: 0, idsFilled: 0, unresolved: [] }
  if (wanted.length === 0) return result

  // One reporting read covers every row reachable by transaction id.
  const earliest = wanted
    .map(r => r.paidAt)
    .filter((d): d is string => !!d)
    .sort()[0]
  const byTransactionId = new Map<string, PaypalTransaction>()
  if (earliest) {
    for (const t of await readPaypalTransactions(earliest)) byTransactionId.set(t.transactionId, t)
  }

  for (const row of wanted) {
    let captureId: string | null = row.referenceId
    let fee: string | null = null

    if (row.orderId) {
      const capture = await readOrderCapture(row.orderId)
      if (capture) {
        captureId = capture.captureId
        fee = capture.processingFee
      }
    }

    if (fee == null && captureId) fee = byTransactionId.get(captureId)?.processingFee ?? null

    const setFee = fee != null && (row.fee == null || parseFloat(String(row.fee)) === 0)
    const setId  = !!captureId && captureId !== row.referenceId

    if (!setFee && !setId) {
      result.unresolved.push({
        paymentId: row.id,
        paidAt: row.paidAt,
        amount: String(row.amount),
        why: row.orderId || row.referenceId
          ? 'PayPal returned no fee for this id'
          : 'row carries neither a paypal order id nor a transaction id',
      })
      continue
    }

    const filled = await bookOnce(async (tx) => {
      await tx.update(cashEnrollmentPayments)
        .set({
          ...(setFee ? { processingFee: fee } : {}),
          ...(setId  ? { referenceId: captureId } : {}),
        })
        .where(and(eq(cashEnrollmentPayments.id, row.id), eq(cashEnrollmentPayments.tenantId, tenantId)))

      // The cash transaction is the same money seen from the bank side; its reference
      // must name the same PayPal record, or the two halves reconcile to different things.
      if (setId && row.transactionId) {
        await setEntryReference(tx, tenantId, row.transactionId, captureId)
      }
      return true
    })
    if (!filled) {
      result.unresolved.push({ paymentId: row.id, paidAt: row.paidAt, amount: String(row.amount), why: `another payment already holds capture ${captureId}` })
      continue
    }

    if (setFee) result.feesFilled++
    if (setId) result.idsFilled++
  }

  return result
}
