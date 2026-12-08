import {Args} from '@oclif/core'
import {BaseCommand} from '../../base-command.js'
import {profileExists, removeProfile} from '../../lib/profiles.js'

export default class ProfileRemove extends BaseCommand {
  static override args = {
    name: Args.string({description: 'Profile name to remove', required: true}),
  }

  static override description = 'Remove a Xero connection profile'

  static override examples = ['<%= config.bin %> profile remove acme-corp']

  async run(): Promise<void> {
    const {args, flags} = await this.parse(ProfileRemove)
    const {name} = args

    if (!profileExists(name)) {
      this.error(`Profile "${name}" not found. Run "ledgerops profile list" to see available profiles.`)
    }

    removeProfile(name)
    const format = this.getOutputFormat(flags)
    if (format === 'json') {
      this.log(JSON.stringify({removed: name}, null, 2))
    } else if (format === 'toon') {
      this.outputDocument({removed: name})
    } else {
      this.log(`Profile "${name}" removed.`)
    }
  }
}
