import {homedir} from 'node:os'
import {resolve, sep} from 'node:path'
import {BaseCommand} from '../base-command.js'
import {shellWord} from '../lib/axi/catalog.js'
import {profileSummaries} from '../lib/axi/profiles-view.js'

export const HOME_DESCRIPTION =
  'Read and change Xero accounting data through the Xero API; writes preview first where the CLI gates them'

/** The running executable with the home folder shown as `~`, so the path names no person. */
export function displayBinPath(script: string | undefined, home: string = homedir()): string | null {
  if (!script) return null
  const path = resolve(script)
  return path === home || path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path
}

export default class Home extends BaseCommand {
  static override description =
    'Show this CLI, its version, the configured profiles and where to start (runs when no command is given)'

  static override examples = ['<%= config.bin %>', '<%= config.bin %> home --json']

  static override flags = {
    ...BaseCommand.baseFlags,
  }

  async run(): Promise<void> {
    const {flags} = await this.parse(Home)
    const {profiles, defaultProfile} = profileSummaries()
    const doc = {
      bin: displayBinPath(process.argv[1]),
      description: HOME_DESCRIPTION,
      version: this.config.version,
      defaultProfile: defaultProfile ?? null,
      profiles: profiles.length > 0 ? profiles : '0 profiles configured',
    }

    if (this.getOutputFormat(flags) === 'json') {
      this.log(JSON.stringify(doc, null, 2))
      return
    }

    this.outputDocument(doc, this.nextSteps(profiles, defaultProfile))
  }

  private nextSteps(
    profiles: ReturnType<typeof profileSummaries>['profiles'],
    defaultProfile: string | undefined,
  ): string[] {
    const bin = this.axiBin
    const steps: string[] = []
    if (profiles.length === 0) {
      steps.push(`Run \`${bin} profile add <name> --client-id <client-id>\` to add a profile for a Xero app`)
    } else {
      const chosen = profiles.find(profile => profile.name === defaultProfile) ?? profiles[0]
      const name = profiles.length === 1 && chosen ? shellWord(chosen.name) : '<name>'
      if (profiles.some(profile => profile.session === 'none')) {
        steps.push(`Ask the user to run \`${bin} login --profile ${name}\` in a terminal for a profile with no session`)
      }
      steps.push(
        `Run \`${bin} org details --profile ${name}\` to confirm which organisation a profile reaches before any other call`,
      )
    }
    steps.push(
      `Run \`${bin} schema\` to list every command and whether it reads or writes`,
      `Run \`${bin} <command> --help\` for one command's flags and examples`,
    )
    return steps
  }
}
