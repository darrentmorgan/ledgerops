import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, beforeEach, expect, it, vi} from 'vitest'
import InvoicesCreate from '../../src/commands/invoices/create.js'

/**
 * A --file payload with a number too large to represent, or the same object name twice,
 * is refused before validation sends anything. Offline: the Xero client is a fake.
 */

const calls = vi.hoisted(() => ({dispatch: 0}))
vi.mock('../../src/lib/profiles.js', () => ({
  getDefaultProfile: () => 'synthetic-profile',
  getProfileClientId: () => 'synthetic-client',
}))
vi.mock('../../src/lib/xero-client.js', () => ({
  withRetry: async () => {
    calls.dispatch += 1
    throw new Error('a file refusal must not call Xero')
  },
  withSingleAttempt: async () => {
    calls.dispatch += 1
    throw new Error('a file refusal must not call Xero')
  },
}))

const root = mkdtempSync(join(tmpdir(), 'ledgerops-file-json-'))
writeFileSync(
  join(root, 'package.json'),
  JSON.stringify({
    name: 'synthetic-file-json',
    version: '1.0.0',
    type: 'module',
    oclif: {bin: 'ledgerops', commands: join(process.cwd(), 'dist', 'commands')},
  }),
)
let nextFile = 0
function file(text: string): string {
  const path = join(root, `input-${nextFile++}.json`)
  writeFileSync(path, text)
  return path
}
afterAll(() => rmSync(root, {recursive: true, force: true}))

async function run(args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
  const exitCode = process.exitCode
  let error: Error | undefined
  try {
    await InvoicesCreate.run(args, {root})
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
  calls.dispatch = 0
})

const invoice = {
  type: 'ACCREC',
  contact: {contactID: 'synthetic-contact'},
  lineItems: [{description: 'Synthetic', quantity: 1, unitAmount: 1}],
}

it('refuses 1e999 in a --file line amount before any Xero call', async () => {
  const raw = JSON.stringify({
    ...invoice,
    lineItems: [{description: 'Synthetic', quantity: 1, unitAmount: 'OVERFLOW'}],
  }).replace('"OVERFLOW"', '1e999')
  const error = await run(['--json', '--file', file(raw)])
  expect(error?.message).toBe('Validation errors:\n  lineItems.0.unitAmount: Number is too large to represent')
  expect(calls.dispatch).toBe(0)
})

it('refuses a repeated unitAmount key before any Xero call', async () => {
  const raw =
    '{"type":"ACCREC","contact":{"contactID":"synthetic-contact"},"lineItems":[{"description":"Synthetic","quantity":1,"unitAmount":1,"unitAmount":2}]}'
  const error = await run(['--json', '--file', file(raw), '--execute'])
  expect(error?.message).toBe(
    'Validation errors:\n  lineItems.0.unitAmount: This name is in the file twice. Keep one of them',
  )
  expect(calls.dispatch).toBe(0)
})

/** True when JSON.parse would turn a number into Infinity. The fixture itself never contains null. */
function overflows(text: string): boolean {
  return JSON.stringify(JSON.parse(text)).includes('null')
}

/** Object names written twice, found by walking characters rather than the production tokenizer. */
function repeatedKeyPaths(text: string): string[] {
  const repeated: string[] = []
  const stack: {
    kind: 'object' | 'array'
    path: string
    index: number
    expectKey: boolean
    lastKey?: string
    names?: Set<string>
  }[] = []
  const join = (path: string, at: string) => (path === '' ? at : `${path}.${at}`)
  let index = 0
  const skip = () => {
    while (index < text.length && ' \n\r\t'.includes(text[index] ?? '')) index += 1
  }
  while (index < text.length) {
    skip()
    if (index >= text.length) break
    const char = text[index] ?? ''
    if (char === '"') {
      let end = index + 1
      while (end < text.length) {
        if (text[end] === '\\') {
          end += 2
          continue
        }
        if (text[end] === '"') break
        end += 1
      }
      const frame = stack.at(-1)
      if (frame?.kind === 'object' && frame.expectKey && frame.names) {
        const name = JSON.parse(text.slice(index, end + 1)) as string
        if (frame.names.has(name)) repeated.push(join(frame.path, name))
        frame.names.add(name)
        frame.lastKey = name
        frame.expectKey = false
      }
      index = end + 1
      continue
    }
    if (char === '{' || char === '[') {
      const parent = stack.at(-1)
      const at = parent?.kind === 'array' ? String(parent.index) : parent?.lastKey
      stack.push({
        kind: char === '{' ? 'object' : 'array',
        path: parent && at !== undefined ? join(parent.path, at) : '',
        index: 0,
        expectKey: char === '{',
        ...(char === '{' ? {names: new Set<string>()} : {}),
      })
      index += 1
      continue
    }
    if (char === '}' || char === ']') {
      stack.pop()
      index += 1
      continue
    }
    if (char === ',') {
      const frame = stack.at(-1)
      if (frame?.kind === 'array') frame.index += 1
      if (frame?.kind === 'object') frame.expectKey = true
      index += 1
      continue
    }
    index += 1
  }
  return repeated
}

const JSON_SEED = 20260102
const JSON_CASES = 16

function mix(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}

it('refuses generated overflowing numbers and repeated keys before any Xero call', async () => {
  expect(repeatedKeyPaths('{"a":1,"a":2,"b":{"c":1,"c":3},"items":[{"n":1},{"n":1,"n":2}]}')).toEqual([
    'a',
    'b.c',
    'items.1.n',
  ])
  expect(overflows('{"n":1e999}')).toBe(true)
  expect(overflows('{"n":1e300}')).toBe(false)
  const random = mix(JSON_SEED)
  const pick = (max: number) => Math.floor(random() * max)
  const exponents = [0, 1, 20, 300, 308, 309, 400, 999]
  for (let index = 0; index < JSON_CASES; index++) {
    const exponent = exponents[pick(exponents.length)] ?? 999
    const sign = pick(2) === 0 ? '' : '-'
    const raw = JSON.stringify({
      ...invoice,
      lineItems: [{description: 'Synthetic', quantity: 1, unitAmount: 'OVERFLOW', note: `case-${index}`}],
    }).replace('"OVERFLOW"', `${sign}1e${exponent}`)
    const error = await run(['--json', '--file', file(raw), '--execute'])
    if (overflows(raw)) {
      expect(error?.message, raw).toContain('Number is too large to represent')
      expect(calls.dispatch, raw).toBe(0)
    } else {
      expect(error?.message ?? '', raw).not.toContain('Number is too large to represent')
    }
    calls.dispatch = 0
  }

  const names = ['unitAmount', 'description', 'quantity', 'reference']
  for (let index = 0; index < JSON_CASES; index++) {
    const name = names[pick(names.length)] ?? 'unitAmount'
    const repeat = pick(2) === 0
    const line = repeat
      ? `{"description":"Synthetic","quantity":1,"${name}":1,"${name}":2}`
      : `{"description":"Synthetic","quantity":1,"${name}":1}`
    const raw = `{"type":"ACCREC","contact":{"contactID":"synthetic-contact"},"lineItems":[${line}]}`
    const paths = repeatedKeyPaths(raw)
    const error = await run(['--json', '--file', file(raw), '--execute'])
    if (paths.length > 0) {
      expect(error?.message, raw).toContain(`${paths[0]}: This name is in the file twice`)
      expect(calls.dispatch, raw).toBe(0)
    } else {
      expect(error?.message ?? '', raw).not.toContain('in the file twice')
    }
    calls.dispatch = 0
  }
})
