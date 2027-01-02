import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {default as BankTransactionsGet} from '../../src/commands/bank-transactions/get.js'
import {default as BankTransactionsList} from '../../src/commands/bank-transactions/list.js'
import {default as ContactsGet} from '../../src/commands/contacts/get.js'
import {default as CreditNotesList} from '../../src/commands/credit-notes/list.js'
import {default as InvoicesGet} from '../../src/commands/invoices/get.js'
import {default as InvoicesList} from '../../src/commands/invoices/list.js'
import {default as QuotesGet} from '../../src/commands/quotes/get.js'
import {default as QuotesList} from '../../src/commands/quotes/list.js'
import {default as UsersList} from '../../src/commands/users/list.js'

/**
 * Bounded check over all 9 read commands that previously branched on raw
 * `flags.json` / `flags.csv` instead of `this.getOutputFormat(flags)`:
 * every `(command, format)` pair across `json`, `csv`, and `toon` (27 cases)
 * must produce identical stdout whether selected via `LEDGEROPS_FORMAT` or via
 * the matching CLI flag.
 *
 * Offline and synthetic: Xero's accounting API is replaced with injected fakes.
 */

const PROFILE = 'synthetic-format-profile'
const TENANT = 'synthetic-format-tenant'

const lineItems = [
  {
    description: 'Widget',
    quantity: 2,
    unitAmount: 12.5,
    taxType: 'OUTPUT',
    accountCode: '200',
    lineAmount: 25,
  },
]

const SAMPLE_INVOICE = {
  invoiceID: '11111111-1111-1111-1111-111111111111',
  invoiceNumber: 'INV-0001',
  type: 'ACCREC',
  contact: {name: 'Synthetic Cafe'},
  reference: 'REF-1',
  date: '2026-08-01',
  dueDate: '2026-08-15',
  total: 25,
  amountDue: 25,
  status: 'AUTHORISED',
  lineItems,
}

const SAMPLE_QUOTE = {
  quoteID: '22222222-2222-2222-2222-222222222222',
  quoteNumber: 'QU-0001',
  contact: {name: 'Synthetic Cafe'},
  title: 'Website refresh',
  reference: 'QREF-1',
  date: '2026-08-01',
  expiryDate: '2026-08-31',
  total: 25,
  status: 'SENT',
  lineItems,
}

const SAMPLE_BANK_TXN = {
  bankTransactionID: '33333333-3333-3333-3333-333333333333',
  type: 'SPEND',
  contact: {name: 'Synthetic Supplier'},
  bankAccount: {name: 'Business Account'},
  reference: 'BT-1',
  isReconciled: true,
  date: '2026-08-02',
  total: 25,
  status: 'AUTHORISED',
  lineItems,
}

const SAMPLE_CREDIT_NOTE = {
  creditNoteID: '44444444-4444-4444-4444-444444444444',
  creditNoteNumber: 'CN-0001',
  contact: {name: 'Synthetic Cafe'},
  date: '2026-08-03',
  total: 25,
  remainingCredit: 25,
  status: 'AUTHORISED',
  lineItems,
}

const SAMPLE_CONTACT = {
  contactID: '55555555-5555-5555-5555-555555555555',
  contactNumber: 'C-001',
  name: 'Synthetic Cafe',
  emailAddress: 'accounts@example.test',
  contactStatus: 'ACTIVE',
  isCustomer: true,
  isSupplier: false,
}

const SAMPLE_USER = {
  userID: '66666666-6666-6666-6666-666666666666',
  firstName: 'Sam',
  lastName: 'Ledger',
  emailAddress: 'sam@example.test',
  organisationRole: 'STANDARD',
  isSubscriber: false,
}

const api = vi.hoisted(() => ({
  getInvoices: vi.fn(),
  getInvoice: vi.fn(),
  getQuotes: vi.fn(),
  getQuote: vi.fn(),
  getBankTransactions: vi.fn(),
  getBankTransaction: vi.fn(),
  getCreditNotes: vi.fn(),
  getContact: vi.fn(),
  getUsers: vi.fn(),
  getUser: vi.fn(),
}))

vi.mock('../../src/lib/profiles.js', () => ({
  getDefaultProfile: () => 'synthetic-format-profile',
  getProfileClientId: () => 'synthetic-format-client-id',
}))

vi.mock('../../src/lib/xero-client.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/lib/xero-client.js')>()
  const fakeCreateClient = async () => ({
    xero: {accountingApi: api},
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

const CLI_ROOT = mkdtempSync(join(tmpdir(), 'ledgerops-read-format-env-'))
writeFileSync(
  join(CLI_ROOT, 'package.json'),
  JSON.stringify({
    name: 'synthetic-ledgerops-format-test',
    version: '1.0.0',
    type: 'module',
    oclif: {bin: 'ledgerops', commands: join(process.cwd(), 'dist', 'commands')},
  }),
)

afterAll(() => {
  rmSync(CLI_ROOT, {recursive: true, force: true})
})

InvoicesList.id = 'invoices:list'
InvoicesGet.id = 'invoices:get'
QuotesList.id = 'quotes:list'
QuotesGet.id = 'quotes:get'
BankTransactionsList.id = 'bank-transactions:list'
BankTransactionsGet.id = 'bank-transactions:get'
CreditNotesList.id = 'credit-notes:list'
ContactsGet.id = 'contacts:get'
UsersList.id = 'users:list'

type Runnable = {run(argv: string[], opts: {root: string}): Promise<unknown>}

async function runCommand(command: Runnable, args: readonly string[], envFormat?: string) {
  const savedFormat = process.env.LEDGEROPS_FORMAT
  const savedIsTTY = process.stdout.isTTY
  if (envFormat === undefined) {
    delete process.env.LEDGEROPS_FORMAT
  } else {
    process.env.LEDGEROPS_FORMAT = envFormat
  }
  Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true})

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
    if (savedFormat === undefined) {
      delete process.env.LEDGEROPS_FORMAT
    } else {
      process.env.LEDGEROPS_FORMAT = savedFormat
    }
    Object.defineProperty(process.stdout, 'isTTY', {value: savedIsTTY, configurable: true})
  }
  return {error, stdout: stdout.join(''), stderr: stderr.join('')}
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.getInvoices.mockResolvedValue({
    body: {invoices: [SAMPLE_INVOICE], pagination: {page: 1, pageCount: 1, itemCount: 1}},
  })
  api.getInvoice.mockResolvedValue({body: {invoices: [SAMPLE_INVOICE]}})
  api.getQuotes.mockResolvedValue({body: {quotes: [SAMPLE_QUOTE]}})
  api.getQuote.mockResolvedValue({body: {quotes: [SAMPLE_QUOTE]}})
  api.getBankTransactions.mockResolvedValue({
    body: {bankTransactions: [SAMPLE_BANK_TXN], pagination: {page: 1, pageCount: 1, itemCount: 1}},
  })
  api.getBankTransaction.mockResolvedValue({body: {bankTransactions: [SAMPLE_BANK_TXN]}})
  api.getCreditNotes.mockResolvedValue({
    body: {creditNotes: [SAMPLE_CREDIT_NOTE], pagination: {page: 1, pageCount: 1, itemCount: 1}},
  })
  api.getContact.mockResolvedValue({body: {contacts: [SAMPLE_CONTACT]}})
  api.getUsers.mockResolvedValue({body: {users: [SAMPLE_USER]}})
  api.getUser.mockResolvedValue({body: {users: [SAMPLE_USER]}})
})

afterEach(() => {
  vi.restoreAllMocks()
})

const COMMANDS: ReadonlyArray<{name: string; command: Runnable; args: readonly string[]}> = [
  {
    name: 'invoices list --invoice-number',
    command: InvoicesList,
    args: ['--profile', PROFILE, '--invoice-number', 'INV-0001'],
  },
  {name: 'invoices get', command: InvoicesGet, args: ['--profile', PROFILE, '--invoice-id', SAMPLE_INVOICE.invoiceID]},
  {name: 'quotes list --quote-number', command: QuotesList, args: ['--profile', PROFILE, '--quote-number', 'QU-0001']},
  {name: 'quotes get', command: QuotesGet, args: ['--profile', PROFILE, '--quote-id', SAMPLE_QUOTE.quoteID]},
  {
    name: 'bank-transactions list --bank-transaction-id',
    command: BankTransactionsList,
    args: ['--profile', PROFILE, '--bank-transaction-id', SAMPLE_BANK_TXN.bankTransactionID],
  },
  {
    name: 'bank-transactions get',
    command: BankTransactionsGet,
    args: ['--profile', PROFILE, '--bank-transaction-id', SAMPLE_BANK_TXN.bankTransactionID],
  },
  {
    name: 'credit-notes list --credit-note-number',
    command: CreditNotesList,
    args: ['--profile', PROFILE, '--credit-note-number', 'CN-0001'],
  },
  {name: 'contacts get', command: ContactsGet, args: ['--profile', PROFILE, '--contact-id', SAMPLE_CONTACT.contactID]},
  {name: 'users list', command: UsersList, args: ['--profile', PROFILE]},
]

const FORMATS = ['json', 'csv', 'toon'] as const

describe('LEDGEROPS_FORMAT matches explicit format flags across read commands', () => {
  for (const {name, command, args} of COMMANDS) {
    for (const format of FORMATS) {
      it(`${name} with LEDGEROPS_FORMAT=${format} matches --${format}`, async () => {
        const byFlag = await runCommand(command, [...args, `--${format}`], undefined)
        const byEnv = await runCommand(command, args, format)

        expect(byFlag.error).toBeUndefined()
        expect(byEnv.error).toBeUndefined()
        expect(byEnv.stdout).toBe(byFlag.stdout)
      })
    }
  }
})

describe('explicit format flags take precedence over LEDGEROPS_FORMAT', () => {
  it('invoices list --json overrides LEDGEROPS_FORMAT=csv', async () => {
    const byFlag = await runCommand(
      InvoicesList,
      ['--profile', PROFILE, '--invoice-number', 'INV-0001', '--json'],
      'csv',
    )
    const plainFlag = await runCommand(
      InvoicesList,
      ['--profile', PROFILE, '--invoice-number', 'INV-0001', '--json'],
      undefined,
    )

    expect(byFlag.error).toBeUndefined()
    expect(byFlag.stdout).toBe(plainFlag.stdout)
  })

  it('users list --csv overrides LEDGEROPS_FORMAT=json', async () => {
    const byFlag = await runCommand(UsersList, ['--profile', PROFILE, '--csv'], 'json')
    const plainFlag = await runCommand(UsersList, ['--profile', PROFILE, '--csv'], undefined)

    expect(byFlag.error).toBeUndefined()
    expect(byFlag.stdout).toBe(plainFlag.stdout)
  })
})
