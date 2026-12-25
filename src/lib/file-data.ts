/**
 * Utility for normalizing file data for API consumption.
 * Handles flexible casing (camelCase vs PascalCase) for ID fields
 * that the Xero API uses (e.g., contactID vs contactId).
 */

type FileData = Record<string, unknown>

/** Two spellings of one ID that disagree. Picking either would drop the other, so leave both to be refused. */
function disagree(first: unknown, second: unknown): boolean {
  return first !== undefined && second !== undefined && first !== second
}

/** A shorthand that repeats its nested object's own ID says nothing new, so it is safe to leave out. */
function withoutRepeats(data: FileData, nested: unknown, idField: string, aliases: readonly string[]): FileData {
  const id = nested !== null && typeof nested === 'object' ? (nested as FileData)[idField] : undefined
  const repeats = aliases.filter(alias => id !== undefined && data[alias] === id)
  if (repeats.length === 0) return data
  return Object.fromEntries(Object.entries(data).filter(([name]) => !repeats.includes(name)))
}

/**
 * Extracts a contact ID from file data, accepting multiple casing conventions.
 * Looks for: contactID, contactId, or contact.contactID
 */
export function extractContactId(data: FileData): string | undefined {
  if (typeof data.contactID === 'string') return data.contactID
  if (typeof data.contactId === 'string') return data.contactId
  const contact = data.contact as FileData | undefined
  if (contact && typeof contact.contactID === 'string') return contact.contactID
  return undefined
}

/**
 * Extracts an invoice ID from file data, accepting multiple casing conventions.
 */
export function extractInvoiceId(data: FileData): string | undefined {
  if (typeof data.invoiceID === 'string') return data.invoiceID
  if (typeof data.invoiceId === 'string') return data.invoiceId
  const invoice = data.invoice as FileData | undefined
  if (invoice && typeof invoice.invoiceID === 'string') return invoice.invoiceID
  return undefined
}

/**
 * Extracts an account ID from file data, accepting multiple casing conventions.
 */
export function extractAccountId(data: FileData): string | undefined {
  if (typeof data.accountID === 'string') return data.accountID
  if (typeof data.accountId === 'string') return data.accountId
  const account = data.account as FileData | undefined
  if (account && typeof account.accountID === 'string') return account.accountID
  return undefined
}

/**
 * Ensures the file data has a contact nested object for the API.
 * If contactId/contactID is at top level, wraps it in { contact: { contactID } }.
 */
export function ensureContactNested(data: FileData): FileData {
  if (data.contact) return withoutRepeats(data, data.contact, 'contactID', ['contactID', 'contactId'])
  if (disagree(data.contactID, data.contactId)) return data
  const contactId = extractContactId(data)
  if (contactId) {
    const {contactID: _a, contactId: _b, ...rest} = data
    return {...rest, contact: {contactID: contactId}}
  }
  return data
}

/**
 * Ensures the file data has an invoice nested object for the API.
 */
export function ensureInvoiceNested(data: FileData): FileData {
  if (data.invoice) return withoutRepeats(data, data.invoice, 'invoiceID', ['invoiceID', 'invoiceId'])
  if (disagree(data.invoiceID, data.invoiceId)) return data
  const invoiceId = extractInvoiceId(data)
  if (invoiceId) {
    const {invoiceID: _a, invoiceId: _b, ...rest} = data
    return {...rest, invoice: {invoiceID: invoiceId}}
  }
  if (typeof data.invoiceNumber === 'string') {
    const {invoiceNumber, ...rest} = data
    return {...rest, invoice: {invoiceNumber}}
  }
  if (!data.creditNote && typeof data.creditNoteNumber === 'string') {
    const {creditNoteNumber, ...rest} = data
    return {...rest, creditNote: {creditNoteNumber}}
  }
  return data
}

/**
 * Ensures the file data has an account nested object for the API.
 */
export function ensureAccountNested(data: FileData): FileData {
  if (data.account) return withoutRepeats(data, data.account, 'accountID', ['accountID', 'accountId'])
  if (disagree(data.accountID, data.accountId)) return data
  const accountId = extractAccountId(data)
  if (accountId) {
    const {accountID: _a, accountId: _b, ...rest} = data
    return {...rest, account: {accountID: accountId}}
  }
  if (typeof data.code === 'string') {
    const {code, ...rest} = data
    return {...rest, account: {code}}
  }
  return data
}

/**
 * Ensures the file data has a bankAccount nested object for the API.
 */
export function ensureBankAccountNested(data: FileData): FileData {
  if (data.bankAccount) return withoutRepeats(data, data.bankAccount, 'accountID', ['bankAccountID', 'bankAccountId'])
  if (disagree(data.bankAccountID, data.bankAccountId)) return data
  const id = (data.bankAccountId ?? data.bankAccountID) as string | undefined
  if (id) {
    const {bankAccountId: _a, bankAccountID: _b, ...rest} = data
    return {...rest, bankAccount: {accountID: id}}
  }
  return data
}
