import {createServer, type IncomingMessage, type Server, type ServerResponse} from 'node:http'
import type {AddressInfo} from 'node:net'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {decode} from '@toon-format/toon'
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest'
import InvoicesCreate from '../../src/commands/invoices/create.js'
import InvoicesUpdate from '../../src/commands/invoices/update.js'
import PaymentsCreate from '../../src/commands/payments/create.js'
import TrackingOptionsCreate from '../../src/commands/tracking/options/create.js'
import {classifyDispatchFailure, UncertainDispatchError} from '../../src/lib/ledgerops/uncertain-dispatch.js'
import type {CommandClass} from '../support/mutation-command-boundary.js'

/**
 * The real SDK and the real single-attempt transport against a local fake server, so the failure
 * shapes are the ones xero-node produces rather than ones a mock assumes.
 */
const target = vi.hoisted(() => ({basePath: ''}))
vi.mock('../../src/lib/profiles.js', () => ({
  getDefaultProfile: () => 'synthetic-profile',
  getProfileClientId: () => 'synthetic-client',
}))
vi.mock('../../src/lib/xero-client.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/lib/xero-client.js')>()
  const {XeroClient} = await import('xero-node')
  const createClient = async () => {
    const xero = new XeroClient({clientId: 'synthetic-client', clientSecret: ''})
    xero.setTokenSet({access_token: 'synthetic-token'})
    ;(xero.accountingApi as unknown as {basePath: string}).basePath = target.basePath
    return {xero, tenantId: 'synthetic-tenant'}
  }
  return {
    ...actual,
    withSingleAttempt: (profile: string, client: string, operation: never) =>
      actual.withSingleAttempt(profile, client, operation, {createClient}),
  }
})

type Reply = (request: IncomingMessage, response: ServerResponse) => void
let server: Server
let reply: Reply
let writes: string[] = []
const root = mkdtempSync(join(tmpdir(), 'ledgerops-uncertain-write-'))
const invoiceFile = join(root, 'invoice.json')

beforeAll(async () => {
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'synthetic-uncertain',
      version: '1.0.0',
      type: 'module',
      oclif: {bin: 'ledgerops', commands: join(process.cwd(), 'dist', 'commands')},
    }),
  )
  writeFileSync(
    invoiceFile,
    JSON.stringify({type: 'ACCREC', contact: {contactID: 'c'}, lineItems: [{description: 'Synthetic'}]}),
  )
  server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      if (request.method !== 'GET') writes.push(`${request.method} ${request.url}`)
      reply(request, response)
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
})
beforeEach(() => {
  // A developer's proxy variables must not carry these requests off this machine.
  for (const name of ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy']) {
    vi.stubEnv(name, '')
  }
  writes = []
  target.basePath = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(() => {
  vi.unstubAllEnvs()
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise(done => server.close(done))
  rmSync(root, {recursive: true, force: true})
})

// The oclif loader sets these ids from the file path; running a class directly does not.
InvoicesCreate.id = 'invoices:create'
InvoicesUpdate.id = 'invoices:update'
PaymentsCreate.id = 'payments:create'
TrackingOptionsCreate.id = 'tracking:options:create'

async function run(command: CommandClass, args: string[]) {
  const stdout: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...values) => stdout.push(values.map(String).join(' ')))
  const previous = process.exitCode
  let error: (Error & {oclif?: {exit?: number}}) | undefined
  try {
    await command.run([...args, '--execute'], {root})
  } catch (caught) {
    error = caught as Error
  } finally {
    log.mockRestore()
    process.exitCode = previous
  }
  return {message: error?.message ?? '', exit: error?.oclif?.exit, stdout: stdout.join('\n')}
}

const drop: Reply = request => request.socket.destroy()
const answer =
  (status: number, body: string): Reply =>
  (_request, response) => {
    response.writeHead(status, {'content-type': 'application/json'})
    response.end(body)
  }
const cutShort: Reply = (_request, response) => {
  response.writeHead(200, {'content-type': 'application/json', 'content-length': '500'})
  response.write('{"Invoices":[')
  setTimeout(() => response.destroy(), 20)
}

describe('a write that Xero may have saved', () => {
  it.each([
    ['a dropped connection', drop],
    ['an answer cut short', cutShort],
    ['a 500', answer(500, '{"Message":"synthetic"}')],
    ['a 503', answer(503, '')],
    ['a 504 from a gateway', answer(504, '<html></html>')],
    ['a 408', answer(408, '')],
  ])('says so after %s, sends once and exits 3', async (_label, behaviour) => {
    reply = behaviour
    const output = await run(InvoicesCreate, ['--json', '--file', invoiceFile])
    expect(output.message).toMatch(/^MAY BE SAVED:/)
    expect(output.message).toContain('Do not send it again until you have looked')
    expect(output.message).toContain('check every page')
    expect(output.message).toContain('ledgerops invoices list --contact-id c --profile synthetic-profile')
    expect(output.exit).toBe(3)
    expect(output.stdout).toBe('null')
    expect(writes).toEqual(['PUT /Invoices?unitdp=4'])
  })

  it.each([
    ['an empty body', ''],
    ['a gateway page', '<html></html>'],
    ['JSON that stops half way', '{"Invoices":['],
  ])('exits 3 and names the look command after a 200 with %s', async (_label, body) => {
    reply = answer(200, body)
    const output = await run(InvoicesCreate, ['--json', '--file', invoiceFile])
    expect(output.message).toMatch(/^UNCERTAIN:/)
    expect(output.message).toContain('ledgerops invoices list --contact-id c --profile synthetic-profile')
    expect(output.exit).toBe(3)
    expect(output.stdout).toBe('null')
    expect(writes).toEqual(['PUT /Invoices?unitdp=4'])
  })

  it('gives the same answer as one TOON document', async () => {
    reply = drop
    const output = await run(InvoicesCreate, ['--toon', '--file', invoiceFile])
    expect(output.exit).toBe(3)
    const document = decode(output.stdout) as {error: string; code: string}
    expect(document.code).toBe('MAY_BE_SAVED')
    expect(document.error).toContain('ledgerops invoices list')
    expect(writes).toHaveLength(1)
  })

  it.each([
    [
      'invoices update',
      InvoicesUpdate,
      ['--invoice-id', 'synthetic-invoice', '--reference', 'Synthetic'],
      'invoices get --invoice-id synthetic-invoice',
    ],
    [
      'payments create',
      PaymentsCreate,
      ['--invoice-id', 'synthetic-invoice', '--account-id', 'synthetic-account', '--amount', '10'],
      'payments list --invoice-id synthetic-invoice',
    ],
    [
      'tracking options create',
      TrackingOptionsCreate,
      ['--category-id', 'synthetic-category', '--name', 'Synthetic'],
      'tracking categories list --include-archived --json',
    ],
  ] as const)('covers %s and names a command that can look', async (_label, command, args, look) => {
    reply = drop
    const output = await run(command, ['--json', ...args])
    expect(output.exit).toBe(3)
    expect(output.message).toContain(`ledgerops ${look}`)
    expect(output.message.includes('check every page')).toBe(look.startsWith('payments list'))
    expect(writes).toHaveLength(1)
  })

  it('keeps both the profile and the client ID flag in the look command', async () => {
    reply = drop
    const args = ['--json', '--file', invoiceFile, '--profile', 'other', '--client-id', 'synthetic-inline-client']
    const output = await run(InvoicesCreate, args)
    expect(output.exit).toBe(3)
    expect(output.message).toContain('--contact-id c --profile other --client-id <client-id>')
    expect(output.message).not.toContain('synthetic-inline-client')
  })
})

describe('a write that was certainly not saved', () => {
  it.each([400, 401, 403, 404, 429])('keeps the plain error and exit 2 for a %i refusal', async status => {
    reply = answer(status, '{"Message":"synthetic refusal"}')
    const output = await run(InvoicesCreate, ['--json', '--file', invoiceFile])
    expect(output.message).not.toBe('')
    expect(output.message).not.toContain('MAY BE SAVED')
    expect(output.exit).toBe(2)
    expect(output.stdout).toBe('')
    expect(writes).toHaveLength(1)
  })

  it('keeps the real error when the SDK fails before it makes a request', async () => {
    const fetched = join(root, 'fetched.json')
    writeFileSync(fetched, JSON.stringify({invoiceID: 'i', updatedDateUTC: '2026-01-01T00:00:00.000Z'}))
    const output = await run(InvoicesUpdate, ['--json', '--file', fetched])
    expect(output.message).not.toContain('MAY BE SAVED')
    expect(output.message).toContain('toISOString')
    expect(output.exit).toBe(2)
    expect(writes).toHaveLength(0)
  })

  it.each([
    ['connect ETIMEDOUT 192.0.2.1:443', false],
    ['connect ENETUNREACH 192.0.2.1:443', false],
    ['getaddrinfo EAI_AGAIN api.example.invalid', false],
    ['self-signed certificate', false],
    ['Client network socket disconnected before secure TLS connection was established', false],
    ['read ETIMEDOUT', true],
    ['read ECONNRESET', true],
    ['socket hang up', true],
    ['', true],
  ])('reads "%s" as possibly saved: %s', (body, maybeSaved) => {
    const failure = classifyDispatchFailure(JSON.stringify({response: {statusCode: 0, body}, body}))
    expect(failure instanceof UncertainDispatchError).toBe(maybeSaved)
  })

  it('says nothing was sent when the connection never opened', async () => {
    const closed = createServer()
    await new Promise<void>(done => closed.listen(0, '127.0.0.1', done))
    target.basePath = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`
    await new Promise(done => closed.close(done))
    const output = await run(InvoicesCreate, ['--json', '--file', invoiceFile])
    expect(output.message).toBe('Could not connect to Xero. Nothing was sent.')
    expect(output.exit).toBe(2)
    expect(writes).toHaveLength(0)
  })
})
