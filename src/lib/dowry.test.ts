import { expect, it, vi } from 'vitest'
import { dowryValueOrNull } from './dowry'

const host = vi.hoisted(() => ({ refuses: new Error('x') }))
vi.mock('../ports', () => ({ ports: () => ({ tenants: { dowry: async () => { throw host.refuses } } }) }))

it('a value not brought is null; a read that failed is a failure', async () => {
  host.refuses = Object.assign(new Error('no value'), { name: 'ValueNotBrought' })
  await expect(dowryValueOrNull('t', 'lead-teacher-email')).resolves.toBeNull()
  host.refuses = new Error('the store is away')
  await expect(dowryValueOrNull('t', 'lead-teacher-email')).rejects.toThrow('the store is away')
})
