import {BaseCommand} from '../../base-command.js'
import {formatPrice, UNIT_PRICE_DECIMALS} from '../../lib/formatters.js'

export default class ItemsList extends BaseCommand {
  static override description = 'List items in Xero'

  static override examples = ['<%= config.bin %> items list']

  static override flags = {
    ...BaseCommand.baseFlags,
    ...BaseCommand.listFlags,
  }

  async run(): Promise<void> {
    const {flags} = await this.parse(ItemsList)

    const result = await this.xeroCall(flags, async (xero, tenantId) => {
      const response = await xero.accountingApi.getItems(tenantId, undefined, undefined, undefined, UNIT_PRICE_DECIMALS)
      return response.body.items ?? []
    })

    this.outputFormatted(
      result as unknown as Record<string, unknown>[],
      [
        {key: 'itemID', header: 'ID'},
        {key: 'code', header: 'Code'},
        {key: 'name', header: 'Name'},
        {key: 'description', header: 'Description'},
        {key: 'salesDetails.unitPrice', header: 'Sale Price', format: v => formatPrice(v)},
        {key: 'purchaseDetails.unitPrice', header: 'Purchase Price', format: v => formatPrice(v)},
      ],
      flags,
    )
  }
}
