import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {decode} from '@toon-format/toon'
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {default as InvoicesCreate} from '../../src/commands/invoices/create.js'
import {default as InvoicesGet} from '../../src/commands/invoices/get.js'
import {default as InvoicesList} from '../../src/commands/invoices/list.js'

/**
 * Command-boundary coverage for the AXI output contract (README "Output formats", "Next steps",
 * "Errors and exit codes"): with no format flag and no terminal, a command prints one TOON
 * document on stdout - rows with a count and paging, a definitive empty state, a cut detail view
 * with the command that shows it whole, next steps that carry --profile, and failures as an error
 * document with exit 2 for a wrong invocation and 1 for an intent that cannot be met.
 *
 * Offline and synthetic: Xero's accounting API is an injected fake.
 */

const PROFILE = 'synthetic-axi-profile'
const TENANT = 'synthetic-axi-tenant'

const api = vi.hoisted(() => ({
  getInvoices: vi.fn(),
  getInvoice: vi.fn(),
  createInvoices: vi.fn(),
}))

vi.mock('../../src/lib/profiles.js', () => ({
  getDefaultProfile: () => 'synthetic-axi-profile',
  getProfileClientId: () => 'synthetic-axi-client-id',
}))

vi.mock('../../src/lib/xero-client.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/lib/xero-client.js')>()
  const fakeCreateClient = async () => ({
    xero: {
      accountingApi: {getInvoices: api.getInvoices, getInvoice: api.getInvoice, createInvoices: api.createInvoices},
    },
    tenantId: TENANT,
  })
  return {
    ...actual,
    createXeroClient: fakeCreateClient,
    withRetry: (
      profile: string,
      clientId: string,
      operation: (client: unknown, tenantId: string) => Promise<unknown>,
    ) => actual.withRetry(profile, clientId, operation, 2, {createClient: fakeCreateClient}),
  }
})

const CLI_ROOT = mkdtempSync(join(tmpdir(), 'ledgerops-axi-output-cli-'))
writeFileSync(
  join(CLI_ROOT, 'package.json'),
  JSON.stringify({
    name: 'synthetic-ledgerops-cli-test',
    version: '1.0.0',
    type: 'module',
    oclif: {bin: 'ledgerops', commands: join(process.cwd(), 'dist', 'commands')},
  }),
)

const FIXTURES = mkdtempSync(join(tmpdir(), 'ledgerops-axi-output-fixtures-'))

afterAll(() => {
  rmSync(CLI_ROOT, {recursive: true, force: true})
  rmSync(FIXTURES, {recursive: true, force: true})
})

// The ids oclif gives these commands when it loads the command tree; a class run directly
// would otherwise be named after the class.
InvoicesList.id = 'invoices:list'
InvoicesGet.id = 'invoices:get'
InvoicesCreate.id = 'invoices:create'

const savedFormat = process.env.LEDGEROPS_FORMAT
const savedIsTTY = process.stdout.isTTY

beforeEach(() => {
  // The suite pins LEDGEROPS_FORMAT=table; these tests exercise the non-terminal default.
  delete process.env.LEDGEROPS_FORMAT
  Object.defineProperty(process.stdout, 'isTTY', {value: false, configurable: true})
  api.getInvoices.mockReset()
  api.getInvoice.mockReset()
  api.createInvoices.mockReset()
})

afterEach(() => {
  process.env.LEDGEROPS_FORMAT = savedFormat
  Object.defineProperty(process.stdout, 'isTTY', {value: savedIsTTY, configurable: true})
  vi.restoreAllMocks()
})

type Runnable = {run(argv: string[], opts: {root: string}): Promise<unknown>}

async function runCommand(command: Runnable, args: readonly string[]) {
  const stdout: string[] = []
  const stderr: string[] = []
  const previousExitCode = process.exitCode
  vi.spyOn(console, 'log').mockImplementation((...logged: unknown[]) => {
    stdout.push(`${logged.map(String).join(' ')}\n`)
  })
  vi.spyOn(console, 'error').mockImplementation((...logged: unknown[]) => {
    stderr.push(`${logged.map(String).join(' ')}\n`)
  })
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    stdout.push(String(chunk))
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    stderr.push(String(chunk))
    return true
  })
  let error: (Error & {oclif?: {exit?: number}}) | undefined
  try {
    await command.run([...args], {root: CLI_ROOT})
  } catch (caught) {
    error = caught instanceof Error ? caught : new Error(String(caught))
  } finally {
    vi.restoreAllMocks()
    process.exitCode = previousExitCode
  }
  return {error, exit: error?.oclif?.exit, stdout: stdout.join(''), stderr: stderr.join('')}
}

const INVOICES = [
  {
    invoiceID: '11111111-1111-1111-1111-111111111111',
    invoiceNumber: 'INV-0101',
    type: 'ACCREC',
    contact: {name: 'Harbour Cafe, Ltd'},
    date: '2026-08-01',
    total: 150,
    amountDue: 150,
    status: 'AUTHORISED',
    reference: 'PO 4471',
  },
  {
    invoiceID: '22222222-2222-2222-2222-222222222222',
    invoiceNumber: 'INV-0102',
    type: 'ACCREC',
    contact: {name: 'Ōtautahi Bikes'},
    date: '2026-08-03',
    total: 89.5,
    amountDue: 0,
    status: 'PAID',
    reference: '',
  },
]

describe('list in TOON', () => {
  it('prints the rows, the paging count and next steps that carry the profile and page size', async () => {
    api.getInvoices.mockResolvedValue({
      body: {invoices: INVOICES, pagination: {page: 1, pageSize: 2, pageCount: 3, itemCount: 5}},
    })

    const output = await runCommand(InvoicesList, ['--profile', PROFILE, '--page-size', '2'])

    expect(output.error).toBeUndefined()
    expect(decode(output.stdout)).toEqual({
      invoices: [
        {
          id: INVOICES[0]?.invoiceID,
          number: 'INV-0101',
          type: 'ACCREC',
          contact: 'Harbour Cafe, Ltd',
          date: '2026-08-01',
          total: 150,
          due: 150,
          status: 'AUTHORISED',
        },
        {
          id: INVOICES[1]?.invoiceID,
          number: 'INV-0102',
          type: 'ACCREC',
          contact: 'Ōtautahi Bikes',
          date: '2026-08-03',
          total: 89.5,
          due: 0,
          status: 'PAID',
        },
      ],
      count: '2 of 5 (page 1 of 3)',
      help: [
        `Run \`ledgerops invoices get --invoice-id <id> --profile ${PROFILE}\` for one invoice with its line items`,
        `Run \`ledgerops invoices list --page-size 2 --page 2 --profile ${PROFILE}\` for the next page`,
      ],
    })
  })

  it('adds the fields asked for with --fields', async () => {
    api.getInvoices.mockResolvedValue({body: {invoices: INVOICES.slice(0, 1)}})

    const output = await runCommand(InvoicesList, ['--profile', PROFILE, '--fields', 'reference'])

    const {invoices} = decode(output.stdout) as {invoices: Array<Record<string, unknown>>}
    expect(invoices[0]?.reference).toBe('PO 4471')
  })

  it('says definitively that nothing matched, naming the filter, and suggests creating one', async () => {
    api.getInvoices.mockResolvedValue({body: {invoices: []}})

    const output = await runCommand(InvoicesList, ['--profile', PROFILE, '--contact-id', 'c-404'])

    expect(decode(output.stdout)).toEqual({
      invoices: '0 invoices found matching --contact-id c-404',
      help: [
        `Run \`ledgerops invoices create --file <invoice.json> --profile ${PROFILE}\` to preview a new invoice; nothing is sent without --execute`,
      ],
    })
  })

  it('keeps --json output exactly as before', async () => {
    api.getInvoices.mockResolvedValue({body: {invoices: INVOICES}})

    const output = await runCommand(InvoicesList, ['--profile', PROFILE, '--json'])

    expect(JSON.parse(output.stdout)).toEqual(INVOICES)
  })
})

describe('detail view in TOON', () => {
  const longDescription = `${'Quarterly bookkeeping review. '.repeat(20)}End.`

  it('cuts long text and names the exact command that shows it whole', async () => {
    api.getInvoice.mockResolvedValue({
      body: {
        invoices: [
          {...INVOICES[0], lineItems: [{description: longDescription, quantity: 1, unitAmount: 150, lineAmount: 150}]},
        ],
      },
    })

    const invoiceId = INVOICES[0]?.invoiceID ?? ''
    const output = await runCommand(InvoicesGet, ['--invoice-id', invoiceId, '--profile', PROFILE])

    const doc = decode(output.stdout) as {invoice: {lineItems: Array<{description: string}>}; help: string[]}
    expect(doc.invoice.lineItems[0]?.description).toBe(
      `${longDescription.slice(0, 500)}... (truncated, ${longDescription.length} chars total)`,
    )
    expect(doc.help).toEqual([
      `Run \`ledgerops invoices get --invoice-id ${invoiceId} --profile ${PROFILE} --full\` to see the complete text`,
    ])
  })

  it('shows the whole text with --full and no next step', async () => {
    api.getInvoice.mockResolvedValue({
      body: {invoices: [{...INVOICES[0], lineItems: [{description: longDescription}]}]},
    })

    const output = await runCommand(InvoicesGet, [
      '--invoice-id',
      INVOICES[0]?.invoiceID ?? '',
      '--profile',
      PROFILE,
      '--full',
    ])

    const doc = decode(output.stdout) as {invoice: {lineItems: Array<{description: string}>}; help?: string[]}
    expect(doc.invoice.lineItems[0]?.description).toBe(longDescription)
    expect(doc.help).toBeUndefined()
  })
})

describe('errors in TOON', () => {
  it('answers a wrong invocation with a usage error on stdout and exit 2, calling nothing', async () => {
    const output = await runCommand(InvoicesGet, ['--profile', PROFILE])

    expect(output.exit).toBe(2)
    expect(api.getInvoice).not.toHaveBeenCalled()
    expect(decode(output.stdout)).toEqual({
      error: 'Provide exactly one of --invoice-id or --invoice-number.',
      code: 'USAGE_ERROR',
      help: ['Run `ledgerops schema invoices get` for every flag this command accepts'],
    })
  })

  it('answers an unknown flag by listing the valid ones, exit 2', async () => {
    const output = await runCommand(InvoicesGet, ['--invoice-idd', 'x', '--profile', PROFILE])

    expect(output.exit).toBe(2)
    const doc = decode(output.stdout) as {error: string; code: string; help: string[]}
    expect(doc.code).toBe('UNKNOWN_FLAG')
    expect(doc.error).toContain('--invoice-idd')
    expect(doc.help[0]).toContain('--invoice-id, --invoice-number')
  })

  it('answers a missing record with exit 1 and the list command that finds a real one', async () => {
    // xero-node rejects with the HTTP response serialised into the message.
    api.getInvoice.mockRejectedValue(new Error(JSON.stringify({response: {statusCode: 404}, body: ''})))

    const output = await runCommand(InvoicesGet, ['--invoice-id', 'no-such-invoice', '--profile', PROFILE])

    expect(output.exit).toBe(1)
    expect(decode(output.stdout)).toEqual({
      error: 'Resource not found.',
      code: 'NOT_FOUND',
      help: [`Run \`ledgerops invoices list --profile ${PROFILE}\` to find a valid ID`],
    })
  })

  it('keeps --json errors on stderr as before', async () => {
    const output = await runCommand(InvoicesGet, ['--profile', PROFILE, '--json'])

    expect(output.exit).toBe(2)
    expect(output.stdout).toBe('')
    expect(`${output.error?.message}${output.stderr}`).toContain(
      'Provide exactly one of --invoice-id or --invoice-number.',
    )
  })
})

describe('preview-gated write in TOON', () => {
  it('previews with zero dispatches and says how to send it', async () => {
    const file = join(FIXTURES, 'invoice.json')
    writeFileSync(
      file,
      JSON.stringify({
        type: 'ACCREC',
        contact: {contactID: '33333333-3333-3333-3333-333333333333'},
        lineItems: [{description: 'Consulting', quantity: 1, unitAmount: 150, accountCode: '200'}],
      }),
    )

    const output = await runCommand(InvoicesCreate, ['--file', file, '--profile', PROFILE])

    expect(output.error).toBeUndefined()
    expect(api.createInvoices).not.toHaveBeenCalled()
    const doc = decode(output.stdout) as {mutationPreview: Record<string, unknown>; help: string[]}
    expect(doc.mutationPreview).toMatchObject({
      schemaVersion: 'ledgerops.mutation-preview.v1',
      operation: 'create',
      resource: 'invoices',
      profile: PROFILE,
      willDispatch: false,
      summary: ['type ACCREC', '1 line item(s)'],
    })
    expect(doc.help).toEqual([
      'Re-run this exact command with --execute added to send this one mutation to Xero; nothing was sent',
    ])
  })
})
