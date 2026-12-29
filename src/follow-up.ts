// THE FOLLOW-UP TRACKER: its reads and its two acts. A roster writer sees and sets every family; anyone else sees their own family and sets it to one of the statuses the school lets a family set
// (SchoolRules.codes.enrollmentStatus.familyMaySet).
import { allOrOwnFamily, asks, permissionOrFamily } from './reach'
import type { Route } from './routes'
import { badRequest, field, ok, refused, S } from './op'
import { enrollmentYearOf } from './lib/year-context'
import { tenantRules } from './lib/rules-context'
import { followUpRows, lastEnrolledYears, tenantFamilyIds } from './lib/enrollment-tracker'
import { batchInsertTrackerRows, getAllFamilyIds, upsertTrackerStatusUpdate } from './lib/roster-families'

const T = '/v1/tenants/{slug}/roster/follow-up'
const OWN = "anyone else: their own family (their live person's family, matched by the address they signed in with)"

export const FOLLOW_UP_ROUTES: Route[] = [
  {
    method: 'GET', path: `${T}/{year}`, operationId: 'followUp.year',
    summary: "The follow-up tracker for a year: every family's row and the tenant's family ids for a roster writer, the caller's own family's row for anyone else; and the last year each of those families enrolled.",
    permission: 'roster.write', alsoAllowed: OWN,
    textParams: ['year'],
    reach: allOrOwnFamily('roster.write'),
    response: S.obj({
      lastEnrolled: S.list(S.obj({ familyId: S.nullable(S.uuid), lastYear: S.nullable(S.num) })),
      familyId: S.nullable(S.uuid),
      rows: S.list(S.row('a follow-up row: trackerId, familyId, legacyFamilyId, the parents\' names, trackerStatus, feeEnrollmentStatus')),
      familyIds: S.list(S.uuid),
    }),
    handle: async c => {
      const year = parseInt(c.params.year)
      if (!Number.isFinite(year)) return badRequest('year must be a number')
      if (c.reach === 'all') {
        return ok({
          lastEnrolled: await lastEnrolledYears(c.tenant.id), familyId: null,
          rows: await followUpRows(c.tenant.id, year), familyIds: (await tenantFamilyIds(c.tenant.id)).map(f => f.id),
        })
      }
      const familyId = c.reach.family
      if (!familyId) return ok({ lastEnrolled: [], familyId: null, rows: [], familyIds: [] })
      return ok({
        lastEnrolled: await lastEnrolledYears(c.tenant.id, familyId), familyId,
        rows: await followUpRows(c.tenant.id, year, familyId), familyIds: [],
      })
    },
  },
  {
    method: 'PUT', path: `${T}/families/{id}/{year}`, operationId: 'followUp.setStatus',
    summary: "A family's tracker status for a year. Registered is derived from payment and is refused; a family sets its own row only to the statuses the school lets a family set.",
    permission: 'roster.write', alsoAllowed: OWN,
    textParams: ['year'],
    reach: permissionOrFamily('roster.write', c => c.params.id),
    request: S.obj({ status: S.num }),
    response: S.obj({ ok: S.bool }),
    handle: async c => {
      const status = field.num(c.body, 'status')
      const codes = (await tenantRules(c.tenant.id)).codes.enrollmentStatus
      if (status === codes.registered) return refused('Registered status is derived from payment and cannot be set manually.')
      if (c.reach !== 'all' && !codes.familyMaySet.includes(status)) return refused('Forbidden')
      await upsertTrackerStatusUpdate(c.tenant.id, c.params.id, Number(c.params.year), status)
      return ok({ ok: true })
    },
  },
  {
    method: 'POST', path: `${T}/backfill`, operationId: 'followUp.backfill',
    summary: "Every family put on next enrollment year's tracker as invited.",
    ...asks('roster.write'),
    response: S.obj({ ok: S.bool }),
    handle: async c => {
      const { invited } = (await tenantRules(c.tenant.id)).codes.enrollmentStatus
      await batchInsertTrackerRows(c.tenant.id, await getAllFamilyIds(c.tenant.id), (await enrollmentYearOf(c.tenant.id)) + 1, invited)
      return ok({ ok: true })
    },
  },
]
