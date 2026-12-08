import chalk from 'chalk'
import {BaseCommand} from '../../base-command.js'
import {profileSummaries} from '../../lib/axi/profiles-view.js'

export default class ProfileList extends BaseCommand {
  static override description = 'List all configured profiles'

  static override examples = ['<%= config.bin %> profile list', '<%= config.bin %> profile list --json']

  static override flags = {
    ...BaseCommand.baseFlags,
  }

  // Headers match the JSON field names so TOON, CSV and JSON name each field the same way.
  private readonly columns = [
    {key: 'name', header: 'name'},
    {key: 'isDefault', header: 'isDefault'},
    {key: 'clientId', header: 'clientId'},
    {key: 'session', header: 'session'},
    {key: 'organisation', header: 'organisation'},
  ]

  async run(): Promise<void> {
    const {flags} = await this.parse(ProfileList)
    const {profiles, defaultProfile} = profileSummaries()
    const format = this.getOutputFormat(flags)

    if (format === 'json') {
      this.log(JSON.stringify({profiles, defaultProfile: defaultProfile ?? null}, null, 2))
      return
    }

    if (format === 'toon' || format === 'csv') {
      const only = defaultProfile ?? (profiles.length === 1 ? profiles[0]?.name : undefined)
      this.outputFormatted(profiles as unknown as Record<string, unknown>[], this.columns, flags, {
        name: 'profiles',
        label: 'profiles',
        values: {name: only},
      })
      return
    }

    if (profiles.length === 0) {
      this.log('No profiles configured. Run "ledgerops profile add <name>" to add one.')
      return
    }

    this.log('')
    for (const profile of profiles) {
      const marker = profile.isDefault ? chalk.green(' (default)') : ''
      this.log(`  ${chalk.bold(profile.name)}${marker}`)
      this.log(`    Client ID: ${profile.clientId}`)
    }
    this.log('')
  }
}
