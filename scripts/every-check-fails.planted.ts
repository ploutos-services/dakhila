// EVERY CHECK IS SEEN TO FAIL, ON EVERY PUSH. A check that has never been red may be one that cannot be. Each check the
// CI starts is named here once with its fault: the real command is run on a copy of this tree with that one fault planted,
// and must exit non-zero saying so.
import { execFile, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const SCRIPTS = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts

// Put together here, so that this file holds neither fault itself.
const ADDRESS = ['roster', 'school-of-ours', 'org'].join('.')
const OUTSIDE = ['..', '..', 'elsewhere', 'file'].join('/')

type Fault = { file: string; text: string | ((was: string) => string); says: RegExp }
const CHECKS: Record<string, Fault> = {
  'typecheck': { file: 'src/planted.ts', text: `export const n: number = 'a word'\n`, says: /planted\.ts.*TS2322/ },
  'lint': { file: 'src/planted.ts', text: 'export function f(g: () => void) { try { g() } catch {} }\n', says: /no-empty/ },
  'check-unused': { file: 'src/planted.ts', text: 'export const n = 1\n', says: /Unused files[\s\S]*src\/planted\.ts/ },
  'check-contract': { file: 'src/help.ts', text: was => was.replace("The principal's help:", 'Another help:'), says: /contract/ },
  'check-imports': { file: 'src/planted.ts', text: `${'import'} '${OUTSIDE}'\n`, says: /planted\.ts/ },
  'check-addresses': { file: 'src/planted.ts', text: `export const at = 'https://${ADDRESS}/'\n`, says: /planted\.ts/ },
}
/** What the CI starts that is no check of the tree by a package script of ours. */
const OTHERS: Record<string, string> = { 'build': 'makes the package', 'test-checks': 'this file' }

function copyWith(f: Fault): string {
  const dir = mkdtempSync(join(tmpdir(), 'dakhila-planted-'))
  for (const file of execFileSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)) {
    if (!existsSync(join(ROOT, file))) continue
    mkdirSync(join(dir, dirname(file)), { recursive: true })
    copyFileSync(join(ROOT, file), join(dir, file))
  }
  // Some checks read the list of files from git.
  execFileSync('git', ['init', '-q'], { cwd: dir })
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'))
  const at = join(dir, f.file)
  const was = existsSync(at) ? readFileSync(at, 'utf8') : ''
  const now = typeof f.text === 'string' ? f.text : f.text(was)
  if (now === was) throw new Error(`${f.file}: the fault was not planted`)
  writeFileSync(at, now)
  execFileSync('git', ['add', '-A'], { cwd: dir })
  return dir
}

const run = (check: string, dir: string) => new Promise<{ code: number; said: string }>(done =>
  execFile('npm', ['run', '-s', check], { cwd: dir, maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e ? Number(e.code ?? 1) : 0, said: `${out}${err}` })))

describe('every check the CI starts', () => {
  test('has its planted fault here, and nothing here is started by none', () => {
    // Each forge's CI that this tree carries: a published copy holds one of them.
    const cis = readdirSync(ROOT).map(d => join(ROOT, d, 'workflows/ci.yml')).filter(f => existsSync(f))
    const started = new Set(cis.flatMap(f =>
      [...readFileSync(f, 'utf8').matchAll(/npm run ([a-z0-9:-]+)/g)].map(m => m[1])))
    expect([...started].filter(c => !(c in CHECKS) && !(c in OTHERS)), 'a check with no planted fault').toEqual([])
    expect(Object.keys(CHECKS).filter(c => !started.has(c) || !(c in SCRIPTS)), 'no workflow starts these').toEqual([])
  })
  for (const [check, fault] of Object.entries(CHECKS)) {
    test.concurrent(`${check} refuses its fault`, async () => {
      const dir = copyWith(fault)
      try {
        const { code, said } = await run(check, dir)
        expect(code, said.slice(-2000)).not.toBe(0)
        expect(said).toMatch(fault.says)
      } finally { rmSync(dir, { recursive: true, force: true }) }
    }, 120_000)
  }
})
