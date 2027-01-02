import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest'
import ManualJournalsList from '../../src/commands/manual-journals/list.js'
import AgedPayables from '../../src/commands/reports/aged-payables.js'
import AgedReceivables from '../../src/commands/reports/aged-receivables.js'
import BalanceSheet from '../../src/commands/reports/balance-sheet.js'
import ProfitAndLoss from '../../src/commands/reports/profit-and-loss.js'
import TrialBalance from '../../src/commands/reports/trial-balance.js'
import {READ_COMMANDS} from '../../src/lib/inventory/scanner.js'
import type {CommandClass} from '../support/mutation-command-boundary.js'

/**
 * A read never asks Xero about a day that does not exist, or a date it would have to guess.
 * Offline: the Xero client is a fake that records calls.
 */

const calls = vi.hoisted(() => ({api: [] as string[]}))
vi.mock('../../src/lib/profiles.js', () => ({
  getDefaultProfile: () => 'synthetic-profile',
  getProfileClientId: () => 'synthetic-client',
}))
vi.mock('../../src/lib/xero-client.js', () => ({
  withRetry: async (
    _profile: string,
    _clientId: string,
    operation: (client: {accountingApi: object}, tenantId: string) => Promise<unknown>,
  ) => {
    const accountingApi = new Proxy(
      {},
      {
        get: (_target, method) => async () => {
          calls.api.push(String(method))
          return {body: {reports: [{reportName: 'Synthetic'}], manualJournals: [], pagination: undefined}}
        },
      },
    )
    return operation({accountingApi}, 'synthetic-tenant')
  },
  withSingleAttempt: async () => {
    throw new Error('a read must not dispatch a mutation')
  },
}))

const root = mkdtempSync(join(tmpdir(), 'ledgerops-read-dates-'))
writeFileSync(
  join(root, 'package.json'),
  JSON.stringify({
    name: 'synthetic-read-dates',
    version: '1.0.0',
    type: 'module',
    oclif: {bin: 'ledgerops', commands: join(process.cwd(), 'dist', 'commands')},
  }),
)
afterAll(() => rmSync(root, {recursive: true, force: true}))

const DATE_FLAGS: [command: CommandClass, name: string, flag: string, needs: string[]][] = [
  [BalanceSheet, 'reports balance-sheet', 'date', []],
  [TrialBalance, 'reports trial-balance', 'date', []],
  [ProfitAndLoss, 'reports profit-and-loss', 'from', []],
  [ProfitAndLoss, 'reports profit-and-loss', 'to', []],
  [AgedPayables, 'reports aged-payables', 'report-date', ['--contact-id', 'synthetic-contact']],
  [AgedPayables, 'reports aged-payables', 'from-date', ['--contact-id', 'synthetic-contact']],
  [AgedPayables, 'reports aged-payables', 'to-date', ['--contact-id', 'synthetic-contact']],
  [AgedReceivables, 'reports aged-receivables', 'report-date', ['--contact-id', 'synthetic-contact']],
  [AgedReceivables, 'reports aged-receivables', 'from-date', ['--contact-id', 'synthetic-contact']],
  [AgedReceivables, 'reports aged-receivables', 'to-date', ['--contact-id', 'synthetic-contact']],
  [ManualJournalsList, 'manual-journals list', 'modified-after', []],
]

async function run(command: CommandClass, args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
  const exitCode = process.exitCode
  let error: Error | undefined
  try {
    await command.run(args, {root})
  } catch (caught) {
    error = caught as Error
  } finally {
    log.mockRestore()
    stderr.mockRestore()
    process.exitCode = exitCode
  }
  return error
}

beforeEach(() => {
  calls.api.length = 0
})

const modules = import.meta.glob<{default: CommandClass}>('../../src/commands/**/*.ts')
const loaded = new Map<string, CommandClass>()
beforeAll(async () => {
  for (const name of READ_COMMANDS) {
    const load = modules[`../../src/commands/${name.replaceAll(' ', '/')}.ts`]
    if (load) loaded.set(name, (await load()).default)
  }
})

it('lists every date flag on a command that reads', () => {
  const found = DATE_FLAGS.map(([, name, flag]) => `${name} --${flag}`)
  const declared = [...loaded].flatMap(([name, command]) =>
    Object.entries(command.flags ?? {})
      .filter(
        ([flag, definition]) =>
          flag !== 'fields' &&
          /date|YYYY|modified|since/i.test(`${flag} ${(definition as {description?: string}).description ?? ''}`),
      )
      .map(([flag]) => `${name} --${flag}`),
  )
  expect(declared.sort()).toEqual(found.sort())
  expect(loaded.size).toBe(READ_COMMANDS.size)
})

/** A real day written YYYY-MM-DD, worked out from the calendar, not from Date.parse. */
function isRealCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const length = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  return day <= length
}

function mix(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}

const DATE_SEED = 20260102
const DATE_CASES = 4

function generatedDates(): string[] {
  const random = mix(DATE_SEED)
  const pick = (max: number) => Math.floor(random() * max)
  const pad = (value: number) => String(value).padStart(2, '0')
  const malformed = ['', 'yesterday', 'not-a-date', '2026-6-5', '31/12/2026', '2026-06-30T00:00:00']
  const values = ['2024-02-29', '1900-02-29', '2000-02-29', '2025-02-30', '0001-01-01', '9999-12-31']
  for (let index = 0; index < DATE_CASES; index++) {
    const kind = pick(4)
    if (kind === 0) values.push(`${pad(pick(100))}${pad(pick(100))}-${pad(pick(14))}-${pad(pick(33))}`)
    else if (kind === 1) values.push(malformed[pick(malformed.length)] ?? '')
    else if (kind === 2) values.push(`${pick(10000)}-${pick(13)}-${pick(32)}`)
    else values.push(`${String(pick(9999)).padStart(4, '0')}-${pad(1 + pick(12))}-${pad(1 + pick(28))}`)
  }
  return values
}

it('refuses every generated date that is not a real day, and asks Xero for every real one', async () => {
  const values = generatedDates()
  expect(new Set(values).size).toBeGreaterThan(DATE_CASES)
  for (const value of values) {
    const real = isRealCalendarDay(value)
    for (const [command, , flag, needs] of DATE_FLAGS) {
      calls.api.length = 0
      const error = await run(command, ['--json', ...needs, `--${flag}`, value])
      if (real) {
        expect(error, `${flag} ${value}`).toBeUndefined()
        expect(calls.api, `${flag} ${value}`).toHaveLength(1)
      } else {
        expect(error?.message, `${flag} ${value}`).toContain(`--${flag}`)
        expect(calls.api, `${flag} ${value}`).toEqual([])
      }
    }
  }
}, 15_000)

describe.each(DATE_FLAGS)('$name --$flag', (command, _name, flag, needs) => {
  it.each(['2025-02-30', 'not-a-date'])('refuses %s before any Xero call', async value => {
    const error = await run(command, ['--json', ...needs, `--${flag}`, value])
    expect(error?.message).toContain('Validation errors')
    expect(error?.message).toContain(`--${flag}`)
    expect(calls.api).toEqual([])
  })

  it('still asks Xero for a real day', async () => {
    const error = await run(command, ['--json', ...needs, `--${flag}`, '2024-02-29'])
    expect(error).toBeUndefined()
    expect(calls.api).toHaveLength(1)
  })
})

it('names every bad date at once', async () => {
  const error = await run(ProfitAndLoss, ['--from', '2025-02-30', '--to', 'not-a-date'])
  expect(error?.message).toContain('--from')
  expect(error?.message).toContain('--to')
  expect(calls.api).toEqual([])
})
