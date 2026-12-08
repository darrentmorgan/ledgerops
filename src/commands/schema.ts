import {Args, type Command} from '@oclif/core'
import {BaseCommand} from '../base-command.js'
import {commandKind, commandPath} from '../lib/axi/catalog.js'
import {unknownCommandError} from '../lib/axi/errors.js'

interface FlagView {
  name: string
  char: string | null
  type: 'boolean' | 'value'
  required: boolean
  multiple: boolean
  default: string | number | boolean | null
  options: string | null
  env: string | null
  description: string
}

/** Fill oclif's help-text placeholders, which some plugin commands (such as `help`) keep in their descriptions. */
function expand(text: string, bin: string, path: string): string {
  return text.replaceAll('<%= config.bin %>', bin).replaceAll('<%= command.id %>', path)
}

function defaultValue(value: unknown): FlagView['default'] {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return null
}

export default class Schema extends BaseCommand {
  static override description =
    "Describe commands for agents: every command with whether it reads or writes, or one command's flags, arguments and examples"

  static override strict = false

  static override args = {
    command: Args.string({description: 'Command path, such as "invoices list"; omit to list every command'}),
  }

  static override examples = [
    '<%= config.bin %> schema',
    '<%= config.bin %> schema invoices list',
    '<%= config.bin %> schema invoices create --json',
  ]

  static override flags = {
    ...BaseCommand.baseFlags,
  }

  async run(): Promise<void> {
    const {argv, flags} = await this.parse(Schema)
    const words = (argv as string[]).flatMap(word => word.split(/[\s:]+/)).filter(Boolean)
    const commands = this.config.commands.filter(command => !command.hidden).sort((a, b) => a.id.localeCompare(b.id))
    const json = this.getOutputFormat(flags) === 'json'

    if (words.length === 0) {
      const rows = commands.map(command => ({
        command: commandPath(command.id),
        kind: commandKind(commandPath(command.id)),
        description: expand(
          command.summary ?? command.description?.split('\n')[0] ?? '',
          this.axiBin,
          commandPath(command.id),
        ),
      }))
      if (json) {
        this.log(JSON.stringify({commands: rows}, null, 2))
        return
      }

      this.outputDocument({commands: rows, count: rows.length}, [
        `Run \`${this.axiBin} schema <command>\` for one command's flags, arguments and examples`,
      ])
      return
    }

    const id = words.join(':')
    const command = commands.find(candidate => candidate.id === id)
    if (!command) {
      const answer = unknownCommandError(
        id,
        commands.map(candidate => commandPath(candidate.id)),
        this.axiBin,
      )
      if (json) this.error(`${answer.message}. Run "${this.axiBin} schema" to list every command.`, {exit: answer.exit})
      this.outputDocument({error: answer.message, code: answer.code}, answer.help)
      this.exit(answer.exit)
    }

    const view = this.describe(command)
    if (json) {
      this.log(JSON.stringify(view, null, 2))
      return
    }

    this.outputDocument(view)
  }

  private describe(command: Command.Loadable): Record<string, unknown> {
    const path = commandPath(command.id)
    const bin = this.axiBin
    const flags: FlagView[] = Object.entries(command.flags ?? {})
      .filter(([, flag]) => !flag.hidden)
      .map(
        ([name, flag]): FlagView => ({
          name,
          char: flag.char ?? null,
          type: flag.type === 'boolean' ? 'boolean' : 'value',
          required: flag.required === true,
          multiple: flag.type === 'option' && flag.multiple === true,
          default: defaultValue(flag.default),
          options: flag.type === 'option' && flag.options ? flag.options.join('|') : null,
          env: typeof flag.env === 'string' ? flag.env : null,
          description: expand(flag.summary ?? flag.description ?? '', bin, path),
        }),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    const args = Object.entries(command.args ?? {}).map(([name, arg]) => ({
      name,
      required: arg.required === true,
      description: expand(arg.description ?? '', bin, path),
    }))
    const examples = (command.examples ?? [])
      .map(example => (typeof example === 'string' ? example : example.command))
      .map(example => expand(example, bin, path))

    return {
      command: path,
      kind: commandKind(path),
      description: expand(command.description ?? command.summary ?? '', bin, path),
      usage: `${bin} ${path}${args.map(arg => (arg.required ? ` <${arg.name}>` : ` [${arg.name}]`)).join('')} [flags]`,
      args: args.length > 0 ? args : 'none',
      flags,
      examples,
    }
  }
}
