import type {OutputFormat} from '../formatters.js'

/** Environment override for the default output format, for humans who pipe and agents who want tables. */
export const FORMAT_ENV = 'LEDGEROPS_FORMAT'

export const OUTPUT_FORMATS: readonly OutputFormat[] = ['table', 'toon', 'json', 'csv']

export interface FormatFlags {
  readonly json?: boolean
  readonly csv?: boolean
  readonly toon?: boolean
}

export class FormatEnvError extends Error {
  constructor(value: string) {
    super(`${FORMAT_ENV}=${value} is not a supported output format. Use one of: ${OUTPUT_FORMATS.join(', ')}.`)
    this.name = 'FormatEnvError'
  }
}

/**
 * The output format a command renders in. Explicit flags decide first (json, then toon, then
 * csv, the order the flags have always had); then LEDGEROPS_FORMAT; then the stream: a terminal
 * gets the human table and anything else - a pipe, a file, an agent's shell - gets TOON.
 *
 * An unsupported LEDGEROPS_FORMAT value throws rather than falling back, so a typo never
 * silently changes what a script receives.
 */
export function resolveOutputFormat(
  flags: FormatFlags,
  env: NodeJS.ProcessEnv = process.env,
  stdoutIsTTY: boolean = process.stdout.isTTY === true,
): OutputFormat {
  if (flags.json) return 'json'
  if (flags.toon) return 'toon'
  if (flags.csv) return 'csv'
  const requested = env[FORMAT_ENV]?.trim().toLowerCase()
  if (requested) {
    if ((OUTPUT_FORMATS as readonly string[]).includes(requested)) return requested as OutputFormat
    throw new FormatEnvError(env[FORMAT_ENV] ?? '')
  }
  return stdoutIsTTY ? 'table' : 'toon'
}

/**
 * Format for rendering an error, where flags may not have parsed and the environment may be the
 * very thing that failed: read the raw argv, and fall back to the stream default instead of
 * throwing a second time.
 */
export function resolveErrorFormat(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  stdoutIsTTY: boolean = process.stdout.isTTY === true,
): OutputFormat {
  const beforePassThrough = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv
  const flags: FormatFlags = {
    json: beforePassThrough.includes('--json'),
    toon: beforePassThrough.includes('--toon'),
    csv: beforePassThrough.includes('--csv'),
  }
  try {
    return resolveOutputFormat(flags, env, stdoutIsTTY)
  } catch {
    return resolveOutputFormat(flags, {}, stdoutIsTTY)
  }
}
