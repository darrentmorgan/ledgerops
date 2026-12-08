import {Flags} from '@oclif/core'
import {BaseCommand} from '../base-command.js'
import {cacheTokenSet} from '../lib/auth.js'
import {performLogin, sanitizeTerminalText} from '../lib/oauth.js'

export default class Login extends BaseCommand {
  static override description = 'Log in to Xero via browser (PKCE OAuth)'

  static override examples = [
    '<%= config.bin %> login',
    '<%= config.bin %> login -p acme-corp',
    '<%= config.bin %> login --scope "accounting.transactions.read accounting.contacts.read accounting.reports.read"',
  ]

  static override flags = {
    profile: Flags.string({
      char: 'p',
      description: 'Xero profile name',
      env: 'XERO_PROFILE',
    }),
    'client-id': Flags.string({
      description: 'Xero client ID (overrides profile)',
      env: 'XERO_CLIENT_ID',
    }),
    scope: Flags.string({
      description: 'Override OAuth scopes (space-separated). openid/profile/email/offline_access auto-prepended.',
      env: 'XERO_SCOPES',
    }),
  }

  async run(): Promise<void> {
    const {flags} = await this.parse(Login)
    const {profileName, clientId} = this.resolveCredentials(flags)

    const toon = this.getOutputFormat(flags) === 'toon'
    // Progress goes to stderr in TOON mode so stdout stays one document.
    if (toon) this.logToStderr('Opening browser for Xero login...')
    else this.log('Opening browser for Xero login...')

    const {tokenSet, tenantId, tenantName} = await performLogin(clientId, flags.scope)
    await cacheTokenSet(profileName, tokenSet, tenantId, tenantName, clientId)

    if (toon) {
      this.outputDocument({loggedIn: {profile: profileName, organisation: sanitizeTerminalText(tenantName)}}, [
        `Run \`${this.axiBin} org details${this.axiProfileArg()}\` to confirm the organisation before any other call`,
      ])
      return
    }

    this.log(`Logged in to ${sanitizeTerminalText(tenantName)}`)
  }
}
