import {Args} from '@oclif/core'
import {BaseCommand} from '../../base-command.js'
import {setDefaultProfile} from '../../lib/profiles.js'
import {shellWord} from '../../lib/axi/catalog.js'

export default class ProfileSetDefault extends BaseCommand {
  static override args = {
    name: Args.string({description: 'Profile name to set as default', required: true}),
  }

  static override description = 'Set the default Xero profile'

  static override examples = ['<%= config.bin %> profile set-default acme-corp']

  async run(): Promise<void> {
    const {args, flags} = await this.parse(ProfileSetDefault)
    const {name} = args

    setDefaultProfile(name)
    const format = this.getOutputFormat(flags)
    if (format === 'json') {
      this.log(JSON.stringify({defaultProfile: name}, null, 2))
    } else if (format === 'toon') {
      this.outputDocument({defaultProfile: name}, [
        `Run \`${this.axiBin} org details --profile ${shellWord(name)}\` to confirm which organisation it reaches`,
      ])
    } else {
      this.log(`Default profile set to "${name}".`)
    }
  }
}
