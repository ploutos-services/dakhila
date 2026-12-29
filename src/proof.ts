// THE PROOF: the roster works, not only answers. The run
// proof, from the host's proof certificate on a synthetic tenant only (server.ts answerRun), writes a mark to the store,
// reads it back by a second query and deletes it by a third, so nothing is left behind. No person may call it.
import { and, eq } from 'drizzle-orm'
import { nobody } from './reach'
import type { Route } from './routes'
import { ok, S } from './op'
import { rosterProofMarks } from './tables'

const T = '/v1/tenants/{slug}/roster/proof'

export const PROOF_ROUTES: Route[] = [
  {
    method: 'POST', path: T, operationId: 'proof.roundTrip',
    summary: "The host's proof: a mark written to the store, read back and deleted, each its own query. Run proof only.",
    permission: 'tenant.write',
    runs: ['proof'],
    reach: nobody,
    response: S.obj({ written: S.uuid, readBack: S.bool, deleted: S.bool }),
    handle: async c => {
      const [made] = await c.store.insert(rosterProofMarks).values({ tenantId: c.tenant.id }).returning({ id: rosterProofMarks.id })
      const where = and(eq(rosterProofMarks.id, made.id), eq(rosterProofMarks.tenantId, c.tenant.id))
      const read = await c.store.select({ id: rosterProofMarks.id }).from(rosterProofMarks).where(where)
      const gone = await c.store.delete(rosterProofMarks).where(where).returning({ id: rosterProofMarks.id })
      return ok({ written: made.id, readBack: read.length === 1, deleted: gone.length === 1 })
    },
  },
]
