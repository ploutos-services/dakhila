// A COLUMN TYPED BY A LIST HAS A CHECK WITH THAT LIST: the store refuses what the types refuse.
import { expect, test } from 'vitest'
import { is } from 'drizzle-orm'
import { getTableConfig, PgDialect, PgTable } from 'drizzle-orm/pg-core'
import * as tables from './tables'

const listed = (Object.values(tables).filter(t => is(t, PgTable)) as PgTable[]).flatMap(t => {
  const { name, columns, checks } = getTableConfig(t)
  const held = checks.map(c => new PgDialect().sqlToQuery(c.value).sql)
  return columns.filter(c => c.enumValues?.length).map(c => ({ column: `${name}.${c.name}`, list: c.enumValues!, check: held.find(h => h.startsWith(`"${name}"."${c.name}" in (`)) }))
})

test('every column typed by a list carries its CHECK', () => {
  expect(listed.length).toBeGreaterThanOrEqual(12)
  for (const { column, list, check } of listed) {
    expect(check, column).toBeDefined()
    expect(check!.match(/ in \((.*)\)$/)?.[1], column).toBe(list.map(v => `'${v}'`).join(', '))
  }
})
