import {EncryptionKeyError} from '../crypto.js'
import {MAY_BE_SAVED_EXIT} from '../ledgerops/uncertain-dispatch.js'
import {FormatEnvError, FORMAT_ENV} from './format.js'

/**
 * AXI exit codes: 1 when the intent cannot be satisfied, 2 when the invocation itself is wrong,
 * 3 when a write was sent and may be saved.
 */
export type AxiExitCode = 1 | 2 | 3

export interface AxiError {
  readonly code: string
  readonly message: string
  readonly exit: AxiExitCode
  readonly help: readonly string[]
}

export interface ErrorContext {
  /** The invoked binary name, `ledgerops` or `xero`. */
  readonly bin: string
  /** Space-separated command path, such as `invoices get`; empty when unknown. */
  readonly command: string
  /** ` --profile <name>` to carry into suggested commands, or empty. */
  readonly profileArg: string
  /** Every flag the command accepts, without dashes, for unknown-flag answers. */
  readonly validFlags: readonly string[]
  /** The noun's list command, such as `invoices list`, when one exists. */
  readonly listCommand?: string
}

interface ParseErrorShape {
  readonly parse?: unknown
  readonly flags?: unknown
  readonly args?: unknown
  readonly failed?: unknown
}

/** First line only, stripped of oclif's "See more help with --help" tail and of stack frames. */
function cleanMessage(message: string): string {
  return message
    .split('\n')
    .filter(line => !/^\s*at\s/.test(line) && !/^See more help with/i.test(line.trim()))
    .join('\n')
    .trim()
}

function flagList(flags: readonly string[]): string {
  return flags.map(flag => `--${flag}`).join(', ')
}

function usage(code: string, message: string, help: readonly string[]): AxiError {
  return {code, message, exit: 2, help}
}

function failure(code: string, message: string, help: readonly string[]): AxiError {
  return {code, message, exit: 1, help}
}

function schemaHint(ctx: ErrorContext): string {
  return ctx.command
    ? `Run \`${ctx.bin} schema ${ctx.command}\` for every flag this command accepts`
    : `Run \`${ctx.bin} schema\` to list every command`
}

function classifyParseError(error: Error & ParseErrorShape, ctx: ErrorContext): AxiError {
  const message = cleanMessage(error.message)
  const name = error.constructor?.name ?? ''
  if (name === 'NonExistentFlagsError' || /^Nonexistent flags?:/.test(message)) {
    const unknown = Array.isArray(error.flags)
      ? (error.flags as string[]).join(', ')
      : message.replace(/^Nonexistent flags?:\s*/, '')
    return usage('UNKNOWN_FLAG', `unknown flag ${unknown} for \`${ctx.command || ctx.bin}\``, [
      `Valid flags for \`${ctx.command || ctx.bin}\`: ${flagList(ctx.validFlags)} (--help always allowed)`,
    ])
  }
  if (name === 'UnexpectedArgsError' || /^Unexpected arguments?:/.test(message)) {
    return usage('UNEXPECTED_ARGUMENT', message, [
      `\`${ctx.command || ctx.bin}\` takes its values as flags: ${flagList(ctx.validFlags)}`,
    ])
  }
  if (name === 'RequiredArgsError' || /^Missing \d+ required args?/.test(message)) {
    return usage('MISSING_ARGUMENT', message.split('\n')[0] ?? message, [schemaHint(ctx)])
  }
  return usage('INVALID_FLAG', message, [schemaHint(ctx)])
}

/**
 * Translate any failure into one actionable AXI error: a stable code, the message without stack
 * frames, the exit code, and the command that fixes it with the caller's profile carried forward.
 * Unrecognised failures keep their own message and exit 1, never a stack trace.
 */
export function classifyError(caught: unknown, ctx: ErrorContext): AxiError {
  const error = caught instanceof Error ? caught : new Error(String(caught))
  const p = ctx.profileArg
  const bin = ctx.bin

  if ((error as ParseErrorShape).parse !== undefined) return classifyParseError(error, ctx)
  if (error instanceof FormatEnvError) {
    return usage('INVALID_FORMAT', error.message, [`Unset ${FORMAT_ENV}, or pass --json, --toon or --csv`])
  }
  if (error instanceof EncryptionKeyError) {
    return failure('TOKEN_KEY_UNAVAILABLE', cleanMessage(error.message), [
      `Ask the user to run \`${bin} login${p}\` in a terminal; on a headless machine set XERO_KEY_STORAGE=file first`,
    ])
  }

  const message = cleanMessage(error.message)
  const login = `Ask the user to run \`${bin} login${p}\` in a terminal; sign-in opens a browser`
  const find = ctx.listCommand ? `Run \`${bin} ${ctx.listCommand}${p}\` to find a valid ID` : schemaHint(ctx)

  const rules: ReadonlyArray<[RegExp, () => AxiError]> = [
    [
      /^MAY BE SAVED:/,
      () => ({
        code: 'MAY_BE_SAVED',
        message,
        exit: MAY_BE_SAVED_EXIT,
        help: [
          'Look in Xero with the command above, and at every page if it lists more than one',
          'Send the write again only when you are sure Xero does not have it',
        ],
      }),
    ],
    [
      /^No profile configured/,
      () =>
        failure('NO_PROFILE', message, [
          `Run \`${bin} profile add <name> --client-id <client-id>\` to add a profile`,
          `Then ask the user to run \`${bin} login --profile <name>\` in a terminal`,
        ]),
    ],
    [
      /^Profile "[^"]*" not found/,
      () => usage('PROFILE_NOT_FOUND', message, [`Run \`${bin} profile list\` to see configured profiles`]),
    ],
    [
      /^Profile "[^"]*" already exists/,
      () =>
        usage('PROFILE_EXISTS', message, [
          `Run \`${bin} profile list\` to see it, or add --force to replace its client ID`,
        ]),
    ],
    [/^Not logged in/, () => failure('NOT_LOGGED_IN', message, [login])],
    [/^Session expired/, () => failure('SESSION_EXPIRED', message, [login])],
    [
      /^Rate limited\. Retry after (\d+) seconds/,
      () => {
        const seconds = /Retry after (\d+)/.exec(message)?.[1] ?? '60'
        return failure('RATE_LIMITED', message, [`Wait ${seconds} seconds, then run the same command again`])
      },
    ],
    [/^Resource not found/, () => failure('NOT_FOUND', message, [find])],
    [
      /^Xero API error \(400\)/,
      () =>
        failure('XERO_VALIDATION', message, [
          'Fix the fields Xero named and run the command again; nothing was changed',
        ]),
    ],
    [
      /^Xero API error \(40[13]\)/,
      () =>
        failure('XERO_FORBIDDEN', message, [
          `Check the scopes granted at sign-in; ask the user to run \`${bin} login${p} --scope "<scopes>"\``,
        ]),
    ],
    [/^Xero API error/, () => failure('XERO_API_ERROR', message, [])],
    [
      /^Validation errors:/,
      () =>
        usage('VALIDATION_ERROR', message, [
          'Fix the fields named above and run the command again; nothing was sent to Xero',
          schemaHint(ctx),
        ]),
    ],
    [
      /^File not found:/,
      () => usage('FILE_NOT_FOUND', message, ['Check the path; relative paths resolve from the current directory']),
    ],
    [
      /^Invalid JSON in file:/,
      () => usage('INVALID_JSON', message, ['Fix the file so it holds one JSON object, then run the command again']),
    ],
    [
      /are not supported for [a-z-]+ pdf/,
      () =>
        usage('UNSUPPORTED_FORMAT', message, [
          `Run \`${bin} ${ctx.command}\` without --json, --csv or --toon; add --out <file> to choose where the PDF goes`,
        ]),
    ],
    [/^Confirmation declined/, () => failure('CONFIRMATION_DECLINED', message, [])],
    [
      /^(Provide exactly one of|Exactly one of|--[a-z-]+ (is|are) required|--[a-z-]+ must be|--[a-z-]+ requires)/,
      () => usage('USAGE_ERROR', message, [schemaHint(ctx)]),
    ],
  ]
  for (const [pattern, build] of rules) {
    if (pattern.test(message)) return build()
  }

  const oclifExit = (error as {oclif?: {exit?: unknown}}).oclif?.exit
  const exit: AxiExitCode =
    oclifExit === 2 && /required|must|exactly one|invalid|unknown|not supported/i.test(message) ? 2 : 1
  return {
    code: exit === 2 ? 'USAGE_ERROR' : 'ERROR',
    message: message || 'Command failed',
    exit,
    help: exit === 2 ? [schemaHint(ctx)] : [],
  }
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({length: b.length + 1}, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[b.length] ?? 0
}

/**
 * Closest command paths to an unknown one, for the not-found answer: each command's leading words,
 * as many as were typed, compared by edit distance, keeping those within a third of the typed
 * length (at least 2), nearest first.
 */
export function suggestCommands(unknown: string, commands: readonly string[], limit = 3): string[] {
  const words = unknown.split(/[\s:]+/).filter(Boolean)
  if (words.length === 0) return []
  const asked = words.join(' ')
  const tolerance = Math.max(2, Math.floor(asked.length / 3))
  return commands
    .map(command => ({command, distance: editDistance(asked, command.split(' ').slice(0, words.length).join(' '))}))
    .filter(candidate => candidate.distance <= tolerance)
    .sort((a, b) => a.distance - b.distance || a.command.localeCompare(b.command))
    .slice(0, limit)
    .map(candidate => candidate.command)
}

/** The answer to a command path that does not exist: the closest real commands, then the full list. */
export function unknownCommandError(input: string, commands: readonly string[], bin: string): AxiError {
  const asked = input
    .split(/[\s:]+/)
    .filter(Boolean)
    .join(' ')
  const close = suggestCommands(asked, commands)
  return usage('UNKNOWN_COMMAND', `unknown command \`${asked}\``, [
    ...close.map(command => `Run \`${bin} ${command} --help\` if you meant ${command}`),
    `Run \`${bin} schema\` to list every command`,
  ])
}
