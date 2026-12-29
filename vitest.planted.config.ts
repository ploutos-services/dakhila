import { defineConfig } from 'vitest/config'

// Every check run on a copy of the tree with its fault in it (scripts/every-check-fails.planted.ts): whole programs side
// by side, so not among the tests, which would time out beside them.
export default defineConfig({ test: { include: ['scripts/*.planted.ts'] } })
