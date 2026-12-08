import {Errors, type Hook} from '@oclif/core'
import {commandPath} from '../lib/axi/catalog.js'
import {unknownCommandError} from '../lib/axi/errors.js'
import {resolveErrorFormat} from '../lib/axi/format.js'
import {renderDocument} from '../lib/axi/render.js'

/**
 * An unknown command answers with the closest real commands. In TOON mode the answer is one
 * document on stdout and exit 2; otherwise oclif's own stderr error, with the suggestions added.
 * The hook must end by throwing: oclif treats a hook that returns as the command having run.
 */
const hook: Hook.CommandNotFound = async function (options) {
  const commands = options.config.commands.filter(command => !command.hidden).map(command => commandPath(command.id))
  const answer = unknownCommandError(options.id, commands, options.config.bin)
  if (resolveErrorFormat(options.argv ?? []) === 'toon') {
    process.stdout.write(`${renderDocument({error: answer.message, code: answer.code}, answer.help)}\n`)
    this.exit(answer.exit)
  }

  throw new Errors.CLIError(`${answer.message}\n${answer.help.join('\n')}`, {exit: answer.exit})
}

export default hook
