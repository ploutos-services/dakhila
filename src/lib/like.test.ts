import { expect, it } from 'vitest'
import { beginning, containing } from './like'

it('a typed wildcard is itself', () => {
  expect(containing('50%_a\\b')).toBe('%50\\%\\_a\\\\b%')
  expect(beginning('K_')).toBe('K\\_%')
})
