import {shellWord} from './axi/catalog.js'

type Payload = Readonly<Record<string, unknown>>

/** Records whose own ID can be looked up, for a write that named one. */
const BY_OWN_ID: Readonly<Record<string, readonly [idField: string, look: string]>> = {
  invoices: ['invoiceID', 'invoices get --invoice-id'],
  contacts: ['contactID', 'contacts get --contact-id'],
  quotes: ['quoteID', 'quotes get --quote-id'],
  'bank-transactions': ['bankTransactionID', 'bank-transactions get --bank-transaction-id'],
  'manual-journals': ['manualJournalID', 'manual-journals list --manual-journal-id'],
}

/** For a new record, the narrowest list that must contain it: [nested object, its ID field, list]. */
const BY_RELATION: Readonly<Record<string, readonly [relation: string, idField: string, look: string]>> = {
  invoices: ['contact', 'contactID', 'invoices list --contact-id'],
  'credit-notes': ['contact', 'contactID', 'credit-notes list --contact-id'],
  quotes: ['contact', 'contactID', 'quotes list --contact-id'],
  payments: ['invoice', 'invoiceID', 'payments list --invoice-id'],
  'bank-transactions': ['bankAccount', 'accountID', 'bank-transactions list --bank-account-id'],
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * The read that best shows whether a write reached Xero, without the binary name or profile.
 * An update is looked up by its own ID. A create has none, so it uses the filter that narrows the
 * list most, and falls back to the plain list. `topic` is the command path without its verb.
 */
export function lookStep(topic: string, payload: Payload = {}): string {
  const own = BY_OWN_ID[topic]
  const ownId = own && text(payload[own[0]])
  if (own && ownId) return `${own[1]} ${shellWord(ownId)}`

  const related = BY_RELATION[topic]
  const object = related && payload[related[0]]
  const relatedId =
    related && object !== null && typeof object === 'object' ? text((object as Payload)[related[1]]) : undefined
  if (related && relatedId) return `${related[2]} ${shellWord(relatedId)}`

  const name = topic === 'contacts' ? text(payload.name) : undefined
  if (name) return `contacts list --search ${shellWord(name)}`
  // Only the JSON output of this list shows each category's options.
  return topic === 'tracking options' ? 'tracking categories list --json' : `${topic} list`
}
