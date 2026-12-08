import {Args, Flags} from '@oclif/core'
import {input} from '@inquirer/prompts'
import {BaseCommand} from '../../base-command.js'
import {maskClientId} from '../../lib/axi/profiles-view.js'
import {shellWord} from '../../lib/axi/catalog.js'
import {addProfile, getProfileClientId, profileExists} from '../../lib/profiles.js'

export default class ProfileAdd extends BaseCommand {
  static override args = {
    name: Args.string({description: 'Profile name', required: true}),
  }

  static override description = 'Add a new Xero connection profile'

  static override examples = [
    '<%= config.bin %> profile add acme-corp',
    '<%= config.bin %> profile add acme-corp --client-id xxx',
  ]

  static override flags = {
    'client-id': Flags.string({description: 'Xero client ID (required when no terminal is attached)'}),
    force: Flags.boolean({char: 'f', description: 'Overwrite existing profile', default: false}),
  }

  async run(): Promise<void> {
    const {args, flags} = await this.parse(ProfileAdd)
    const {name} = args
    const exists = profileExists(name)

    // Re-adding a profile with the client ID it already has changes nothing, so it succeeds
    // without touching the stored sign-in (an overwrite clears it).
    if (exists && !flags.force && flags['client-id'] !== undefined && getProfileClientId(name) === flags['client-id']) {
      this.report(name, flags['client-id'], false, flags)
      return
    }

    if (exists && !flags.force) {
      this.error(`Profile "${name}" already exists. Use --force to overwrite.`)
    }

    if (flags['client-id'] === undefined && !(process.stdin.isTTY === true && process.stdout.isTTY === true)) {
      this.error('--client-id is required when no terminal is attached: there is no one to answer the prompt.', {
        exit: 2,
      })
    }

    const clientId =
      flags['client-id'] ??
      (await input({
        message: 'Xero Client ID:',
        validate: v => v.length > 0 || 'Client ID is required',
      }))

    addProfile(name, clientId)
    this.report(name, clientId, true, flags)
  }

  private report(
    name: string,
    clientId: string,
    changed: boolean,
    flags: {json?: boolean; csv?: boolean; toon?: boolean},
  ): void {
    const format = this.getOutputFormat(flags)
    const profile = {name, clientId: maskClientId(clientId), changed}
    if (format === 'json') {
      this.log(JSON.stringify({profile}, null, 2))
      return
    }

    if (format !== 'toon') {
      this.log(
        changed
          ? `Profile "${name}" added successfully.`
          : `Profile "${name}" already exists with this client ID; nothing changed.`,
      )
      this.log('Run "ledgerops login" to authenticate with Xero.')
      return
    }

    const quoted = shellWord(name)
    this.outputDocument({profile}, [
      `Ask the user to run \`${this.axiBin} login --profile ${quoted}\` in a terminal: sign-in opens a browser only a person can complete`,
      `Run \`${this.axiBin} org details --profile ${quoted}\` after sign-in to confirm which organisation the profile reaches`,
    ])
  }
}
