import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {Command, Flags} from '@oclif/core'
import type {XeroClient} from 'xero-node'
import type {z} from 'zod'
import {
  commandPath,
  type HintContext,
  listHints,
  nextPageHint,
  type StepValues,
  shellWord,
  writtenHints,
} from './lib/axi/catalog.js'
import {classifyError, type ErrorContext} from './lib/axi/errors.js'
import {type FormatFlags, resolveErrorFormat, resolveOutputFormat} from './lib/axi/format.js'
import {
  type Column,
  hasMorePages,
  type NestedView,
  type PageInfo,
  parseFields,
  projectRow,
  renderDocument,
  renderList,
  renderRecord,
} from './lib/axi/render.js'
import {dateProblem} from './lib/calendar-date.js'
import {
  type DownloadResult,
  outputsToStdout,
  resolveDownloadTarget,
  STDOUT_TARGET,
  writeDownload,
} from './lib/file-download.js'
import {type FileRecordType, unknownFileFields} from './lib/file-fields.js'
import {formatOutput, type OutputFormat} from './lib/formatters.js'
import {NumberTooLargeError, parseInputJson, repeatedNames} from './lib/input-json.js'
import {READ_COMMANDS} from './lib/inventory/scanner.js'
import {DirectMutationResultFailure} from './lib/ledgerops/direct-result.js'
import {
  type MutationDescriptor,
  type MutationDescriptorSnapshot,
  runMutationGate,
} from './lib/ledgerops/mutation-gate.js'
import {
  classifyDispatchFailure,
  MAY_BE_SAVED_EXIT,
  NotSentError,
  UncertainDispatchError,
} from './lib/ledgerops/uncertain-dispatch.js'
import {listsInPages, lookStep} from './lib/look-command.js'
import {getDefaultProfile, getProfileClientId} from './lib/profiles.js'
import {type FinancialReport, formatReport} from './lib/report-rows.js'
import {formatZodError} from './lib/validators.js'
import {withRetry, withSingleAttempt} from './lib/xero-client.js'

type ParsedFlags = FormatFlags & Record<string, unknown>

export interface AxiListOptions {
  /** Key the rows sit under; defaults to the command's noun, such as `invoices`. */
  readonly name?: string
  /** Plural noun for the empty state, such as `profiles`; defaults to the command's noun. */
  readonly label?: string
  /** Child records shown under each row, such as an invoice's line items. */
  readonly nested?: NestedView
  /** Paging metadata Xero returned; without it the `page` flag is the only paging fact. */
  readonly pagination?: PageInfo
  /** Values for the next-step placeholders, such as a profile `name`. */
  readonly values?: StepValues
}

export interface AxiRecordOptions {
  readonly name: string
  readonly nested?: readonly NestedView[]
}

export interface AxiWriteOptions {
  readonly name: string
  readonly columns: readonly Column[]
  readonly idKey: string
  readonly number?: string
  readonly link?: (id: string) => string
}

/** Flags that shape output or pick the target, never what a list is filtered by. */
const NON_FILTER_FLAGS = new Set(['profile', 'client-id', 'json', 'csv', 'toon', 'fields', 'full', 'page', 'page-size'])

function profileFromArgv(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token || token === '--') return undefined
    if (token === '--profile' || token === '-p') return argv[index + 1]
    if (token.startsWith('--profile=')) return token.slice('--profile='.length)
  }
  return undefined
}

export abstract class BaseCommand extends Command {
  static baseFlags = {
    profile: Flags.string({
      char: 'p',
      description: 'Xero profile name',
      env: 'XERO_PROFILE',
    }),
    'client-id': Flags.string({
      description: 'Xero client ID (overrides profile)',
      env: 'XERO_CLIENT_ID',
    }),
    json: Flags.boolean({
      description: 'Output as JSON',
      default: false,
    }),
    csv: Flags.boolean({
      description: 'Output as CSV',
      default: false,
    }),
    toon: Flags.boolean({
      description: 'Output as TOON (the default when stdout is not a terminal)',
      default: false,
    }),
  }

  static mutationFlags = {
    execute: Flags.boolean({description: 'Dispatch this mutation once (preview by default)', default: false}),
    yes: Flags.boolean({
      description: 'Answer an interactive confirmation; never dispatches without --execute',
      default: false,
    }),
  }

  /** Output controls for list commands' TOON view. */
  static listFlags = {
    fields: Flags.string({
      description: 'TOON output: extra Xero fields to add to each row, comma-separated (e.g. reference,dueDate)',
    }),
  }

  /** Output controls for single-record commands' TOON view. */
  static recordFlags = {
    fields: Flags.string({
      description: 'TOON output: extra Xero fields to add, comma-separated (e.g. reference,dueDate)',
    }),
    full: Flags.boolean({
      description: 'TOON output: show long text in full instead of cutting it at 500 characters',
      default: false,
    }),
  }

  private axiProfileName?: string
  private axiInlineClient = false

  /** Commands describe and dispatch; this helper owns execution and output policy. */
  protected async runGatedMutation(
    flags: {execute?: boolean; yes?: boolean; json?: boolean; csv?: boolean; toon?: boolean},
    descriptor: MutationDescriptor,
    dispatch: (
      xero: XeroClient,
      tenantId: string,
      snapshot: MutationDescriptorSnapshot,
    ) => Promise<{
      resource: Record<string, unknown>
      resultLine: string
      link?: string
    }>,
    axi?: AxiWriteOptions,
  ): Promise<void> {
    try {
      const outcome = await runMutationGate(
        descriptor,
        {execute: flags.execute ?? false, yes: flags.yes ?? false},
        {
          log: line => this.log(line),
          promptLog: line => this.logToStderr(line),
          outputFormat: this.getOutputFormat(flags),
          dispatchOnce: snapshot =>
            this.xeroMutationCall(snapshot.target, (xero, tenantId) => dispatch(xero, tenantId, snapshot)),
        },
      )
      if (!outcome.dispatched || !outcome.response) return
      const {resource, resultLine, link} = outcome.response
      const format = this.getOutputFormat(flags)
      if (format === 'table') this.log(resultLine)
      else if (format === 'json') this.log(JSON.stringify(resource, null, 2))
      else if (format === 'toon' && axi) {
        this.outputWriteResult(axi.name, resource, axi.columns, axi.idKey, {
          number: axi.number,
          link: link ? () => link : axi.link,
        })
      } else {
        this.outputFormatted(
          [resource],
          Object.keys(resource).map(key => ({key, header: key})),
          flags,
        )
      }
    } catch (caught) {
      this.mutationError(caught, flags, descriptor.payload)
    }
  }

  protected resolveCredentials(flags: {profile?: string; 'client-id'?: string}): {
    profileName: string
    clientId: string
  } {
    // Priority 1: Explicit client-id flag
    if (flags['client-id']) {
      this.axiInlineClient = true
      this.axiProfileName = flags.profile
      return {
        profileName: flags.profile ?? '_inline',
        clientId: flags['client-id'],
      }
    }

    // Priority 2: Named profile or default
    const profileName = flags.profile ?? getDefaultProfile()
    if (!profileName) {
      this.error('No profile configured. Run "ledgerops profile add <name>" to set up a profile.')
    }

    this.axiProfileName = profileName
    const clientId = getProfileClientId(profileName)
    return {profileName, clientId}
  }

  protected async xeroCall<T>(
    flags: {profile?: string; 'client-id'?: string},
    operation: (xero: XeroClient, tenantId: string) => Promise<T>,
  ): Promise<T> {
    const {profileName, clientId} = this.resolveCredentials(flags)
    return withRetry(profileName, clientId, operation)
  }

  protected async xeroMutationCall<T>(
    credentials: {profileName: string; clientId: string},
    operation: (xero: XeroClient, tenantId: string) => Promise<T>,
  ): Promise<T> {
    // The transport sanitizes provider errors, which would lose whether the write may
    // have been saved. Classify the raw failure here and preserve it across that boundary.
    let classified: Error | undefined
    try {
      return await withSingleAttempt(credentials.profileName, credentials.clientId, async (xero, tenantId) => {
        try {
          return await operation(xero, tenantId)
        } catch (caught) {
          if (caught instanceof DirectMutationResultFailure) {
            classified = caught
            throw caught
          }
          const failure = classifyDispatchFailure(caught)
          if (failure instanceof UncertainDispatchError || failure instanceof NotSentError) classified = failure
          throw failure
        }
      })
    } catch (caught) {
      throw classified ?? caught
    }
  }

  protected mutationError(caught: unknown, flags: {json?: boolean}, payload?: Record<string, unknown>): never {
    // Sent, but not confirmed: no clear answer came back, or an answer that fails our own checks.
    if (caught instanceof DirectMutationResultFailure || caught instanceof UncertainDispatchError) {
      if (flags.json) this.log('null')
      const look = this.lookCommand(payload)
      const pages = listsInPages(this.lookTopicStep(payload))
        ? '. It may list more than one page: check every page'
        : ''
      // The unverified message already says not to retry.
      const lead = caught instanceof UncertainDispatchError ? 'Do not send it again until you have looked:' : 'To look:'
      this.error(`${caught.message} ${lead} ${look}${pages}`, {
        exit: MAY_BE_SAVED_EXIT,
      })
    }
    this.error(caught instanceof Error ? caught.message : String(caught))
  }

  /** The read that shows whether this command's write reached Xero, with the caller's profile. */
  protected lookCommand(payload?: Record<string, unknown>): string {
    return `${this.axiBin} ${this.lookTopicStep(payload)}${this.axiProfileArg()}`
  }

  private lookTopicStep(payload?: Record<string, unknown>): string {
    return lookStep(this.axiCommand.split(' ').slice(0, -1).join(' '), payload)
  }

  protected getOutputFormat(flags: FormatFlags): OutputFormat {
    return resolveOutputFormat(flags)
  }

  protected outputFormatted(
    data: Record<string, unknown>[],
    columns: {key: string; header: string; format?: (value: unknown) => string}[],
    flags: FormatFlags & {fields?: string},
    options: AxiListOptions = {},
  ): void {
    const format = this.getOutputFormat(flags)
    if (format === 'toon') {
      this.log(this.renderAxiList(data, columns, flags as ParsedFlags, options))
      return
    }
    this.log(formatOutput(data, columns, format))
  }

  /**
   * One record as an AXI detail view: default columns, nested children, long text cut. A detail
   * view answers the query, so it suggests no next step beyond `--full` when text was cut.
   */
  protected outputRecord(
    record: Record<string, unknown>,
    columns: readonly Column[],
    flags: FormatFlags & {fields?: string; full?: boolean},
    options: AxiRecordOptions,
  ): void {
    this.log(
      renderRecord({
        name: options.name,
        record,
        columns,
        fields: parseFields(flags.fields),
        nested: options.nested,
        full: flags.full === true,
        fullCommand: this.rerunWith('--full'),
      }),
    )
  }

  /**
   * A write's result as an AXI record, or list of records, with the step that reads it back.
   * `record` is what Xero returned; `columns` names the fields worth showing; `values` fills the
   * read-back step's placeholders, such as the new record's `id`.
   */
  protected outputWritten(
    name: string,
    record: Record<string, unknown> | readonly Record<string, unknown>[] | undefined,
    columns: readonly Column[],
    options: {extra?: Record<string, unknown>; values?: StepValues} = {},
  ): void {
    const value = Array.isArray(record)
      ? {[name]: record.map(row => projectRow(row, columns)), count: record.length}
      : {[name]: record ? projectRow(record as Record<string, unknown>, columns) : null}
    this.log(
      renderDocument({...value, ...options.extra}, writtenHints(this.axiCommand, this.hintContext(), options.values)),
    )
  }

  /**
   * The TOON result of a command that writes to Xero as soon as it runs: the record under `name`,
   * a Xero link when one can be built, and the read-back step filled with the record's own ID.
   */
  protected outputWriteResult(
    name: string,
    result: unknown,
    columns: readonly Column[],
    idKey: string,
    options: {number?: string; link?: (id: string) => string} = {},
  ): void {
    const record = result as Record<string, unknown> | undefined
    const text = (key: string | undefined) => {
      const value = key === undefined ? undefined : record?.[key]
      return typeof value === 'string' && value !== '' ? value : undefined
    }
    const id = text(idKey)
    const link = id && options.link ? options.link(id) : undefined
    this.outputWritten(name, record, columns, {extra: link ? {link} : {}, values: {id, number: text(options.number)}})
  }

  /** Any document in TOON with optional next steps, for commands whose answer is not a list or record. */
  protected outputDocument(doc: Record<string, unknown>, help: readonly string[] = []): void {
    this.log(renderDocument(doc, help))
  }

  /** --json preserves the raw provider report; LEDGEROPS_FORMAT=json returns flattened column rows. */
  protected outputReport(result: unknown, fallbackHeaders: string[], flags: FormatFlags): void {
    if (!result) this.error('No report data returned.')

    if (flags.json) {
      this.log(JSON.stringify(result, null, 2))
      return
    }

    const report = result as FinancialReport
    const format = this.getOutputFormat(flags)
    if (format === 'table') {
      if (report.reportName) this.log(`\n${report.reportName}`)
      if (report.reportDate) this.log(report.reportDate)
      this.log('')
    }
    this.log(formatReport(report, fallbackHeaders, format))
  }

  protected outputDownload(bytes: Buffer, defaultFilename: string, flags: FormatFlags & {out?: string}): void {
    const target = resolveDownloadTarget(flags.out, defaultFilename)

    let result: DownloadResult
    try {
      result = writeDownload(bytes, target)
    } catch (caught) {
      this.error(caught instanceof Error ? caught.message : String(caught))
    }

    // A PDF stream has no receipt, so even an invalid receipt format must not interrupt it.
    if (target === STDOUT_TARGET) return
    if (this.getOutputFormat(flags) === 'toon') {
      this.outputDocument({file: {path: result.path, bytes: result.bytesWritten}})
    } else {
      this.log(`Wrote ${result.path} (${result.bytesWritten} bytes)`)
    }
  }

  protected get axiCommand(): string {
    return commandPath(this.id)
  }

  protected get axiBin(): string {
    return this.config?.bin ?? 'ledgerops'
  }

  protected hintContext(): HintContext {
    return {bin: this.axiBin, profileArg: this.axiProfileArg()}
  }

  /** ` --profile <name>` for suggested commands, so a next step never falls back to a default. */
  protected axiProfileArg(): string {
    // With both flags the profile still picks the sign-in, so a next step must keep it.
    const name = this.axiProfileName ?? profileFromArgv(this.argv)
    const profile = name ? ` --profile ${shellWord(name)}` : ''
    return this.axiInlineClient ? `${profile} --client-id <client-id>` : profile
  }

  /** The command exactly as invoked plus one more flag, for an escape-hatch suggestion. */
  protected rerunWith(flag: string): string {
    const words = [this.axiBin, this.axiCommand, ...this.argv.map(shellWord)]
    if (!this.argv.some(token => token === '--profile' || token === '-p' || token.startsWith('--profile='))) {
      const profileArg = this.axiProfileArg().trim()
      if (profileArg) words.push(profileArg)
    }
    return [...words.filter(Boolean), flag].join(' ')
  }

  /** The filter flags this list ran with, as `--flag value`, for empty states and next-page steps. */
  protected axiFilters(flags: ParsedFlags): string[] {
    const definitions = (this.ctor.flags ?? {}) as Record<string, {default?: unknown}>
    const filters: string[] = []
    for (const [name, value] of Object.entries(flags)) {
      if (NON_FILTER_FLAGS.has(name) || value === undefined || value === false) continue
      if (definitions[name]?.default === value) continue
      if (value === true) {
        filters.push(`--${name}`)
        continue
      }
      const text = Array.isArray(value) ? value.join(',') : String(value)
      filters.push(`--${name} ${shellWord(text)}`)
    }
    return filters
  }

  private renderAxiList(
    data: Record<string, unknown>[],
    columns: readonly Column[],
    flags: ParsedFlags,
    options: AxiListOptions,
  ): string {
    const command = this.axiCommand
    const noun = command.split(' ').slice(0, -1).join(' ')
    const label = options.label ?? (noun.replaceAll('-', ' ') || 'rows')
    const name = options.name ?? label.replace(/ ([a-z])/g, (_match, letter: string) => letter.toUpperCase())
    const filters = this.axiFilters(flags)
    const pageFlag = typeof flags.page === 'number' ? flags.page : undefined
    const pageSizeFlag = typeof flags['page-size'] === 'number' ? flags['page-size'] : undefined
    const page: PageInfo | undefined = options.pagination
      ? {page: pageFlag, pageSize: pageSizeFlag, ...options.pagination}
      : pageFlag === undefined
        ? undefined
        : {page: pageFlag, pageSize: pageSizeFlag ?? 100}
    const ctx = this.hintContext()
    const help = listHints(command, data.length === 0 ? 'empty' : 'listed', ctx, options.values)
    if (data.length > 0 && page?.page !== undefined && hasMorePages(data.length, page)) {
      const keep = [
        ...filters,
        ...(pageSizeFlag !== undefined && pageSizeFlag !== this.flagDefault('page-size')
          ? [`--page-size ${pageSizeFlag}`]
          : []),
      ]
      help.push(nextPageHint(command, page.page + 1, ctx, keep))
    }
    return renderList({
      name,
      label,
      rows: data,
      columns,
      fields: parseFields(flags.fields as string | undefined),
      nested: options.nested,
      filters,
      page,
      help,
    })
  }

  private flagDefault(name: string): unknown {
    return ((this.ctor.flags ?? {}) as Record<string, {default?: unknown}>)[name]?.default
  }

  private errorContext(): ErrorContext {
    const command = this.axiCommand
    const topic = command.split(' ').slice(0, -1).join(' ')
    const listCommand = topic && READ_COMMANDS.has(`${topic} list`) ? `${topic} list` : undefined
    const validFlags = Object.keys({...(this.ctor.baseFlags ?? {}), ...(this.ctor.flags ?? {})}).sort()
    return {bin: this.axiBin, command, profileArg: this.axiProfileArg(), validFlags, listCommand}
  }

  /**
   * AXI error path: when output is TOON, a failure prints one structured document on stdout -
   * error, code and the command that fixes it - and exits 2 for a wrong invocation, 1 for an
   * intent that cannot be met or 3 for a write that may be saved. Other formats keep their established stderr behavior, and so does
   * a download sent to stdout with `--out -`: there stdout is usually redirected into the file,
   * and an error document would become that file's contents.
   */
  override async catch(err: Error & {exitCode?: number}): Promise<unknown> {
    const isExit = (err as {code?: unknown}).code === 'EEXIT'
    const downloadOnStdout = 'out' in (this.ctor.flags ?? {}) && outputsToStdout(this.argv)
    if (isExit || downloadOnStdout || resolveErrorFormat(this.argv) !== 'toon') return super.catch(err)
    const axi = classifyError(err, this.errorContext())
    this.log(renderDocument({error: axi.message, code: axi.code}, axi.help))
    return this.exit(axi.exit)
  }

  protected async getOrgShortCode(xero: XeroClient, tenantId: string): Promise<string | undefined> {
    try {
      const response = await xero.accountingApi.getOrganisations(tenantId)
      const org = response.body.organisations?.[0]
      const shortCode = (org as Record<string, unknown>)?.shortCode
      return typeof shortCode === 'string' && shortCode.trim() !== '' ? shortCode : undefined
    } catch {
      return undefined
    }
  }

  /**
   * The one way a mutation reads its `--file`. It refuses data flags beside the file, which would be
   * ignored, and any name in the file that would not reach Xero. `normalize` runs first, so what is
   * checked is what would be sent.
   */
  protected readMutationFile(
    flags: Record<string, unknown> & {file?: string},
    schema: z.ZodType,
    type: FileRecordType,
    normalize: (data: Record<string, unknown>) => Record<string, unknown> = data => data,
  ): Record<string, unknown> {
    const shared = new Set(['file', ...Object.keys(BaseCommand.baseFlags), ...Object.keys(BaseCommand.mutationFlags)])
    const ignored = Object.keys(flags).filter(name => !shared.has(name) && flags[name] !== undefined)
    if (ignored.length > 0) {
      const names = ignored.map(name => `--${name}`).join(', ')
      this.error(`Validation errors:\n  ${names}: cannot be used with --file. Put the value in the file instead.`)
    }

    const data = this.readJsonFile(flags.file as string)
    const parsed = schema.safeParse(data)
    const isObject = data !== null && typeof data === 'object' && !Array.isArray(data)
    const payload = isObject ? normalize(data as Record<string, unknown>) : {}
    const problems = unknownFileFields(payload, type)
    if (!parsed.success) problems.push(formatZodError(parsed.error))
    if (problems.length > 0) this.error(`Validation errors:\n${problems.join('\n')}`)
    return payload
  }

  /** Stops a read when a date flag is not a real day written YYYY-MM-DD. Every date flag of a read goes through here. */
  protected checkDates<F extends Record<string, unknown>>(flags: F, ...names: (keyof F & string)[]): void {
    this.refuseProblems(
      names.flatMap(name => {
        const problem = flags[name] === undefined ? undefined : dateProblem(flags[name])
        return problem ? [`  --${name}: ${problem}`] : []
      }),
    )
  }

  private refuseProblems(problems: readonly string[]): void {
    if (problems.length > 0) this.error(`Validation errors:\n${[...new Set(problems)].join('\n')}`)
  }

  protected readJsonFile(filePath: string): unknown {
    try {
      const content = readFileSync(resolve(filePath), 'utf-8')
      const value = parseInputJson(content)
      this.refuseProblems(
        repeatedNames(content).map(path => `  ${path}: This name is in the file twice. Keep one of them`),
      )
      return value
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.error(`File not found: ${filePath}`)
      }
      if (error instanceof SyntaxError) {
        this.error(`Invalid JSON in file: ${filePath}`)
      }
      if (error instanceof NumberTooLargeError) {
        this.error(`Validation errors:\n${error.paths.map(path => `  ${path}: ${error.message}`).join('\n')}`)
      }
      throw error
    }
  }
}
