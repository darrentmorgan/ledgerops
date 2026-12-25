import {describe, expect, it} from 'vitest'
import {lookStep} from '../../src/lib/look-command.js'

describe('the read that shows whether a write reached Xero', () => {
  it.each([
    ['invoices', {invoiceID: 'i', contact: {contactID: 'c'}}, 'invoices get --invoice-id i'],
    ['invoices', {contact: {contactID: 'c'}}, 'invoices list --contact-id c'],
    ['invoices', {contact: {name: 'Synthetic'}}, 'invoices list'],
    ['payments', {invoice: {invoiceID: 'i'}}, 'payments list --invoice-id i'],
    ['payments', {invoice: {invoiceNumber: 'n'}}, 'payments list'],
    ['bank-transactions', {bankAccount: {accountID: 'a'}}, 'bank-transactions list --bank-account-id a'],
    ['contacts', {name: 'Synthetic Co'}, "contacts list --search 'Synthetic Co'"],
    ['accounts', {accountID: 'a'}, 'accounts list'],
    ['tracking options', {}, 'tracking categories list --json'],
  ])('%s %j', (topic, payload, expected) => {
    expect(lookStep(topic, payload)).toBe(expected)
  })
})
