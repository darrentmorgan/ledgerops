import {Flags} from '@oclif/core'
import {BaseCommand} from '../../base-command.js'
import {checkDirectMutationResult} from '../../lib/ledgerops/direct-result.js'
import {creditNoteCreateSchema, creditNoteFileCreateSchema, formatZodError} from '../../lib/validators.js'
import {creditNoteDeepLink} from '../../lib/deeplinks.js'
import {ensureContactNested} from '../../lib/file-data.js'
import {CreditNote} from 'xero-node'
import type {LineItem} from 'xero-node'

export default class CreditNotesCreate extends BaseCommand {
  static override description = 'Create a credit note in Xero (preview by default; pass --execute to dispatch)'

  static override examples = [
    '<%= config.bin %> credit-notes create --file credit-note.json',
    '<%= config.bin %> credit-notes create --file credit-note.json --execute',
    '<%= config.bin %> credit-notes create --type ACCRECCREDIT --contact-id abc-123 --description "Refund" --quantity 1 --unit-amount 50 --account-code 200 --tax-type OUTPUT2',
  ]

  static override flags = {
    ...BaseCommand.baseFlags,
    ...BaseCommand.mutationFlags,
    file: Flags.string({description: 'JSON file with credit note data'}),
    type: Flags.string({
      description:
        'Credit note type, required without --file: ACCRECCREDIT (you credit a customer) or ACCPAYCREDIT (a supplier credits you)',
      options: ['ACCRECCREDIT', 'ACCPAYCREDIT'],
      exclusive: ['file'],
    }),
    'contact-id': Flags.string({description: 'Contact ID'}),
    reference: Flags.string({description: 'Credit note reference'}),
    description: Flags.string({description: 'Line item description'}),
    quantity: Flags.string({description: 'Line item quantity'}),
    'unit-amount': Flags.string({description: 'Line item unit amount'}),
    'account-code': Flags.string({description: 'Line item account code'}),
    'tax-type': Flags.string({description: 'Line item tax type'}),
  }

  async run(): Promise<void> {
    const {flags} = await this.parse(CreditNotesCreate)
    const target = this.resolveCredentials(flags)
    let creditNote: CreditNote

    if (flags.file) {
      const fileData = this.readJsonFile(flags.file) as Record<string, unknown>
      const parsed = creditNoteFileCreateSchema.safeParse(fileData)
      if (!parsed.success) {
        this.error(`Validation errors:\n${formatZodError(parsed.error)}`)
      }

      creditNote = ensureContactNested(fileData) as CreditNote
    } else {
      const data = {
        type: flags.type,
        contactId: flags['contact-id'],
        reference: flags.reference,
        lineItems: [
          {
            description: flags.description,
            quantity: flags.quantity ? Number(flags.quantity) : undefined,
            unitAmount: flags['unit-amount'] ? Number(flags['unit-amount']) : undefined,
            accountCode: flags['account-code'],
            taxType: flags['tax-type'],
          },
        ],
      }

      const parsed = creditNoteCreateSchema.safeParse(data)
      if (!parsed.success) {
        this.error(`Validation errors:\n${formatZodError(parsed.error)}`)
      }

      const lineItems: LineItem[] = parsed.data.lineItems.map(li => ({
        description: li.description,
        quantity: li.quantity,
        unitAmount: li.unitAmount,
        accountCode: li.accountCode,
        taxType: li.taxType,
      }))

      creditNote = {
        type: CreditNote.TypeEnum[parsed.data.type],
        contact: {contactID: parsed.data.contactId},
        lineItems,
        reference: parsed.data.reference,
      }
    }

    await this.runGatedMutation(
      flags,
      {
        operation: 'create',
        resource: 'credit-notes',
        target,
        summary: [
          `type ${creditNote.type ?? '(unspecified)'}`,
          `${Array.isArray(creditNote.lineItems) ? creditNote.lineItems.length : 0} line item(s)`,
          ...(creditNote.status ? [`status ${creditNote.status}`] : []),
        ],
        payload: creditNote as unknown as Record<string, unknown>,
      },
      async (xero, tenantId, snapshot) => {
        const response = await xero.accountingApi.createCreditNotes(tenantId, {
          creditNotes: [snapshot.payload as unknown as CreditNote],
        })
        const resource = checkDirectMutationResult(response, 'credit-notes')
        // The only known link opens the supplier page, so a customer credit gets none rather than a wrong one.
        const isSupplierCredit = (snapshot.payload as unknown as CreditNote).type === CreditNote.TypeEnum.ACCPAYCREDIT
        const shortCode = isSupplierCredit ? await this.getOrgShortCode(xero, tenantId) : undefined
        const url =
          shortCode && resource?.creditNoteID
            ? creditNoteDeepLink(shortCode, resource.creditNoteID as string)
            : undefined
        const link = url ? `\nView in Xero: ${url}` : ''
        return {
          resource,
          link: url,
          resultLine: `Credit note created: ${resource?.creditNoteNumber ?? 'Draft'} (${resource?.creditNoteID})${link}`,
        }
      },
      {
        name: 'creditNote',
        columns: [
          {key: 'creditNoteID', header: 'creditNoteID'},
          {key: 'creditNoteNumber', header: 'creditNoteNumber'},
          {key: 'status', header: 'status'},
          {key: 'total', header: 'total'},
        ],
        idKey: 'creditNoteID',
        number: 'creditNoteNumber',
      },
    )
  }
}
