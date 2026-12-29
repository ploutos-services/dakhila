// A PERSON'S FAMILY ACTS: the four, run by lib/roster-person-acts.ts for a caller their `reach` admitted.
import { familyAddressEditor, personsFamilyEditor, type ReachOf } from './reach'
import type { PersonCall, Route } from './routes'
import { field, ok, S } from './op'
import type { FormFields } from './lib/roster-family-acts'
import {
  addChildAct, addSpouseAct, updateFamilyAddressAct, updatePersonAct,
} from './lib/roster-person-acts'

const T = '/v1/tenants/{slug}/roster/persons'
const WHO = "roster.write, or a parent (mother or father) of the person's family; for the address, one who may also read the family, or a parent with no family yet for themselves"

function fields(b: unknown): FormFields {
  return field.obj(field.obj(b).fields) as FormFields
}

const FIELDS = S.obj({ fields: { type: 'object', description: "the form's fields as the door read them", additionalProperties: true } })
const RESULT = S.obj({ 'ok?': S.bool, 'error?': S.str, 'personId?': S.uuid })

const act = (path: string, operationId: string, summary: string, reach: ReachOf, run: (tenantId: string, editor: string, f: FormFields) => Promise<unknown>): Route => ({
  method: 'POST', path: `${T}/${path}`, operationId, summary,
  permission: null, alsoAllowed: WHO, refusal: 'Forbidden',
  reach,
  request: FIELDS,
  response: RESULT,
  handle: async c => ok(await run(c.tenant.id, (c as PersonCall).caller.userId, fields(c.body))),
})

export const PERSON_ACT_ROUTES: Route[] = [
  act('spouses', 'person.addSpouse', "A spouse added to a person's family (the family made if there is none), as its other parent.", personsFamilyEditor, addSpouseAct),
  act('family-address', 'person.updateFamilyAddress', "A family's address saved; a person with no family gets one first.", familyAddressEditor, updateFamilyAddressAct),
  act('update', 'person.update', "A person's fields saved; a first grade year earlier than the birth year plus the school's earliest first-grade age is refused.", personsFamilyEditor, updatePersonAct),
  act('children', 'person.addChild', "A child added to a person's family (the family made if there is none).", personsFamilyEditor, addChildAct),
]
