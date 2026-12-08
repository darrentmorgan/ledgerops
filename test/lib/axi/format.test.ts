import {describe, expect, it} from 'vitest'
import {FormatEnvError, resolveErrorFormat, resolveOutputFormat} from '../../../src/lib/axi/format.js'
import type {OutputFormat} from '../../../src/lib/formatters.js'

/**
 * Rule (README "Output formats"): an explicit format flag always wins - --json, then --toon, then
 * --csv; without one, LEDGEROPS_FORMAT decides when it is set (any case, surrounding spaces
 * ignored) and an unknown value is refused rather than guessed; without either, a terminal gets
 * the human table and anything else - a pipe, a file, an agent's shell - gets TOON.
 *
 * Bounded check: every combination of the three flags, each LEDGEROPS_FORMAT value below and
 * both stream kinds, run on the real resolver.
 */

const ENV_VALUES: ReadonlyArray<string | undefined> = [
  undefined,
  '',
  '   ',
  'table',
  'toon',
  'json',
  'csv',
  'TOON',
  ' Json ',
  'Csv',
  'yaml',
  'tabel',
]

type Expected = OutputFormat | 'refused'

/** The rule above, applied by hand to one case. */
function expectedFormat(
  flags: {json: boolean; toon: boolean; csv: boolean},
  env: string | undefined,
  tty: boolean,
): Expected {
  if (flags.json) return 'json'
  if (flags.toon) return 'toon'
  if (flags.csv) return 'csv'
  const value = env?.trim().toLowerCase() ?? ''
  if (value === '') return tty ? 'table' : 'toon'
  return value === 'table' || value === 'toon' || value === 'json' || value === 'csv' ? value : 'refused'
}

function cases() {
  const out: Array<{flags: {json: boolean; toon: boolean; csv: boolean}; env: string | undefined; tty: boolean}> = []
  for (const json of [false, true]) {
    for (const toon of [false, true]) {
      for (const csv of [false, true]) {
        for (const env of ENV_VALUES) {
          for (const tty of [false, true]) out.push({flags: {json, toon, csv}, env, tty})
        }
      }
    }
  }
  return out
}

function envWith(value: string | undefined): NodeJS.ProcessEnv {
  return value === undefined ? {} : {LEDGEROPS_FORMAT: value}
}

describe('output format precedence (bounded: 3 flags x 12 env values x 2 streams)', () => {
  it('resolves every case as the rule says', () => {
    const all = cases()
    expect(all).toHaveLength(8 * ENV_VALUES.length * 2)
    for (const {flags, env, tty} of all) {
      const expected = expectedFormat(flags, env, tty)
      const label = JSON.stringify({flags, env, tty})
      if (expected === 'refused') {
        expect(() => resolveOutputFormat(flags, envWith(env), tty), label).toThrow(FormatEnvError)
      } else {
        expect(resolveOutputFormat(flags, envWith(env), tty), label).toBe(expected)
      }
    }
  })

  it('renders errors in the same format, never refusing: a bad LEDGEROPS_FORMAT falls back to the stream default', () => {
    for (const {flags, env, tty} of cases()) {
      const argv = [
        'invoices',
        'list',
        ...(flags.json ? ['--json'] : []),
        ...(flags.toon ? ['--toon'] : []),
        ...(flags.csv ? ['--csv'] : []),
      ]
      const expected = expectedFormat(flags, env, tty)
      const fallback = expectedFormat(flags, undefined, tty)
      expect(resolveErrorFormat(argv, envWith(env), tty), JSON.stringify({argv, env, tty})).toBe(
        expected === 'refused' ? fallback : expected,
      )
    }
  })

  it('ignores format flags after --, where they belong to a value rather than the command', () => {
    expect(resolveErrorFormat(['invoices', 'list', '--', '--json'], {}, false)).toBe('toon')
    expect(resolveErrorFormat(['invoices', 'list', '--', '--toon'], {}, true)).toBe('table')
  })
})
