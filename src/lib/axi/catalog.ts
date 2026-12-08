import {CREATE_COMMANDS, KERNEL_COMMANDS, READ_COMMANDS, UPDATE_COMMANDS} from '../inventory/scanner.js'

/**
 * What running a command can do, so an agent can tell a read from a write before it runs one.
 *
 * - read: reads Xero, changes nothing
 * - write-preview: previews by default with zero API calls; dispatches one mutation only with --execute
 * - write: creates or updates Xero data as soon as it runs
 * - guarded: the target identity/plan/apply policy (offline unless --live/--live-demo)
 * - offline: plans from local evidence, no Xero call
 * - local: changes only local configuration or prints local state
 * - auth: browser sign-in or sign-out a person completes
 */
export type CommandKind = 'read' | 'write-preview' | 'write' | 'guarded' | 'offline' | 'local' | 'auth'

/** Mutations behind the shared preview-by-default gate (ADR-0013). */
export const GATED_COMMANDS: ReadonlySet<string> = new Set(['invoices create', 'payments create', 'invoices batch'])

const LOCAL_COMMANDS: ReadonlySet<string> = new Set(['home', 'schema'])

export function commandKind(command: string): CommandKind {
  const topic = command.split(' ')[0]
  if (GATED_COMMANDS.has(command) || CREATE_COMMANDS.has(command) || UPDATE_COMMANDS.has(command))
    return 'write-preview'
  if (topic === 'target' || KERNEL_COMMANDS.has(command)) return 'guarded'
  if (topic === 'sws') return 'offline'
  if (command === 'login' || command === 'logout') return 'auth'
  if (topic === 'profile' || LOCAL_COMMANDS.has(command)) return 'local'
  if (READ_COMMANDS.has(command)) return 'read'
  return 'local'
}

/** Space-separated command path from an oclif id (`invoices:list` -> `invoices list`). */
export function commandPath(id: string | undefined): string {
  return (id ?? '').replaceAll(':', ' ').trim()
}

interface Step {
  /** Command after the binary name, with <placeholders> for runtime values. */
  readonly run: string
  /** What running it does, completing "Run `...` <purpose>". */
  readonly purpose: string
}

interface CommandSteps {
  /** After a list with rows. */
  readonly listed?: readonly Step[]
  /** After a list that came back empty. */
  readonly empty?: readonly Step[]
  /** After a write or preview succeeded. */
  readonly written?: readonly Step[]
}

const PREVIEW = '(preview by default; nothing is sent without --execute)'

const STEPS: Readonly<Record<string, CommandSteps>> = {
  'bank-transactions list': {
    listed: [
      {run: 'bank-transactions get --bank-transaction-id <id>', purpose: 'for one transaction with its line items'},
    ],
    empty: [{run: 'accounts list', purpose: 'to find a bank account ID to filter by'}],
  },
  'contact-groups list': {
    listed: [{run: 'contact-groups list --group-id <id>', purpose: 'for one group with its contacts'}],
  },
  'contacts list': {
    listed: [{run: 'contacts get --contact-id <id>', purpose: 'for one contact in full'}],
    empty: [{run: 'contacts create --name "<name>"', purpose: `to preview adding a contact ${PREVIEW}`}],
  },
  'credit-notes list': {
    listed: [
      {run: 'credit-notes list --credit-note-number <number>', purpose: 'for one credit note with its line items'},
    ],
  },
  'currencies list': {},
  'invoices list': {
    listed: [{run: 'invoices get --invoice-id <id>', purpose: 'for one invoice with its line items'}],
    empty: [
      {
        run: 'invoices create --file <invoice.json>',
        purpose: 'to preview a new invoice; nothing is sent without --execute',
      },
    ],
  },
  'items list': {
    empty: [{run: 'items create --code <code> --name "<name>"', purpose: `to preview adding an item ${PREVIEW}`}],
  },
  'manual-journals list': {
    listed: [{run: 'manual-journals list --manual-journal-id <id>', purpose: 'for one journal'}],
  },
  'payments list': {
    listed: [{run: 'payments list --payment-id <id>', purpose: 'for one payment'}],
    empty: [
      {
        run: 'payments create --file <payment.json>',
        purpose: 'to preview a payment; nothing is sent without --execute',
      },
    ],
  },
  'quotes list': {
    listed: [{run: 'quotes get --quote-id <id>', purpose: 'for one quote with its line items'}],
  },
  'tax-rates list': {},
  'tracking categories list': {
    empty: [{run: 'tracking categories create --name "<name>"', purpose: `to preview adding a category ${PREVIEW}`}],
  },
  'users list': {
    listed: [{run: 'users list --user-id <id>', purpose: 'for one user'}],
  },
  'profile list': {
    listed: [
      {
        run: 'org details --profile <name>',
        purpose: 'to confirm which organisation a profile reaches before any live call',
      },
    ],
    empty: [{run: 'profile add <name> --client-id <client-id>', purpose: 'to add a profile'}],
  },
  'contacts create': {written: [{run: 'contacts get --contact-id <id>', purpose: 'to read it back'}]},
  'contacts update': {written: [{run: 'contacts get --contact-id <id>', purpose: 'to read it back'}]},
  'invoices update': {written: [{run: 'invoices get --invoice-id <id>', purpose: 'to read it back'}]},
  'invoices create': {written: [{run: 'invoices get --invoice-id <id>', purpose: 'to read it back'}]},
  'payments create': {written: [{run: 'payments list --payment-id <id>', purpose: 'to read it back'}]},
  'quotes create': {written: [{run: 'quotes get --quote-id <id>', purpose: 'to read it back'}]},
  'quotes update': {written: [{run: 'quotes get --quote-id <id>', purpose: 'to read it back'}]},
  'bank-transactions create': {
    written: [{run: 'bank-transactions get --bank-transaction-id <id>', purpose: 'to read it back'}],
  },
  'bank-transactions update': {
    written: [{run: 'bank-transactions get --bank-transaction-id <id>', purpose: 'to read it back'}],
  },
  'credit-notes create': {
    written: [{run: 'credit-notes list --credit-note-number <number>', purpose: 'to read it back'}],
  },
  'credit-notes update': {
    written: [{run: 'credit-notes list --credit-note-number <number>', purpose: 'to read it back'}],
  },
  'manual-journals create': {
    written: [{run: 'manual-journals list --manual-journal-id <id>', purpose: 'to read it back'}],
  },
  'manual-journals update': {
    written: [{run: 'manual-journals list --manual-journal-id <id>', purpose: 'to read it back'}],
  },
  'items create': {written: [{run: 'items list', purpose: 'to see it among your items'}]},
  'items update': {written: [{run: 'items list', purpose: 'to see it among your items'}]},
  'accounts update': {written: [{run: 'accounts list', purpose: 'to see it among your accounts'}]},
  'tracking categories create': {
    written: [
      {
        run: 'tracking options create --category-id <id> --name "<option>"',
        purpose: `to preview adding an option to it ${PREVIEW}`,
      },
    ],
  },
  'tracking categories update': {
    written: [{run: 'tracking categories list', purpose: 'to see it among your categories'}],
  },
  'tracking options create': {
    written: [{run: 'tracking categories list', purpose: 'to see the category with its options'}],
  },
  'tracking options update': {
    written: [{run: 'tracking categories list', purpose: 'to see the category with its options'}],
  },
}

/** Every step in the table as [command it follows, step to run], for the test that keeps it true. */
export function stepTable(): Array<[command: string, run: string]> {
  return Object.entries(STEPS).flatMap(([command, steps]) =>
    [...(steps.listed ?? []), ...(steps.empty ?? []), ...(steps.written ?? [])].map(
      step => [command, step.run] as [string, string],
    ),
  )
}

export interface HintContext {
  readonly bin: string
  readonly profileArg: string
}

/** Runtime values for a step's placeholders, such as the `id` of the record just shown or written. */
export type StepValues = Readonly<Record<string, string | undefined>>

const SHELL_SAFE = /^[\w.@%+=:,/-]+$/

/** A value as one shell word, quoted only when it needs to be, so a suggested command pastes as-is. */
export function shellWord(value: string): string {
  return SHELL_SAFE.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

function fill(run: string, values: StepValues): string {
  return run.replace(/<([a-z][\w.-]*)>/g, (placeholder, key: string) => {
    const value = values[key]
    return value === undefined || value === '' ? placeholder : shellWord(value)
  })
}

function render(steps: readonly Step[] | undefined, ctx: HintContext, values: StepValues = {}): string[] {
  return (steps ?? []).map(
    step => `Run \`${ctx.bin} ${withProfile(fill(step.run, values), ctx.profileArg)}\` ${step.purpose}`,
  )
}

/** Carry the caller's profile into a suggestion that does not name one already. */
function withProfile(run: string, profileArg: string): string {
  if (!profileArg || run.includes('--profile') || run.startsWith('profile ')) return run
  return `${run}${profileArg}`
}

export function listHints(
  command: string,
  outcome: 'listed' | 'empty',
  ctx: HintContext,
  values: StepValues = {},
): string[] {
  return render(STEPS[command]?.[outcome], ctx, values)
}

export function writtenHints(command: string, ctx: HintContext, values: StepValues = {}): string[] {
  return render(STEPS[command]?.written, ctx, values)
}

export function nextPageHint(
  command: string,
  nextPage: number,
  ctx: HintContext,
  keep: readonly string[] = [],
): string {
  const args = [...keep, `--page ${nextPage}`].join(' ')
  return `Run \`${ctx.bin} ${withProfile(`${command} ${args}`, ctx.profileArg)}\` for the next page`
}
