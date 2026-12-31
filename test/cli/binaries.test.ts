import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {decode} from '@toon-format/toon'
import {afterAll, describe, expect, it} from 'vitest'
import {isolatedEnvironment} from '../../scripts/release-check/checks.mjs'

const REPO_ROOT = process.cwd()
const RUN_ENTRY = join(REPO_ROOT, 'bin', 'run.js')

const HOMES: string[] = []
const BIN_DIRS: string[] = []

afterAll(() => {
  for (const dir of [...HOMES, ...BIN_DIRS]) {
    rmSync(dir, {recursive: true, force: true})
  }
})

function fakeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'ledgerops-cli-home-'))
  HOMES.push(home)
  return home
}

function binLinkDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ledgerops-cli-bins-'))
  symlinkSync(RUN_ENTRY, join(dir, 'ledgerops'))
  BIN_DIRS.push(dir)
  return dir
}

function childEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of ['PATH', 'TMPDIR', 'TEMP', 'TMP']) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  env.HOME = home
  env.NODE_ENV = 'production'
  return env
}

function cli(binDir: string, home: string, name: string, args: readonly string[]): string {
  return execFileSync(process.execPath, [join(binDir, name), ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    env: childEnv(home),
  })
}

function cliResult(binDir: string, home: string, name: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [join(binDir, name), ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    env: childEnv(home),
  })
  return {status: result.status, stdout: result.stdout, stderr: result.stderr}
}

function medianMs(run: () => void, times = 5): number {
  const samples: number[] = []
  for (let index = 0; index < times; index++) {
    const start = performance.now()
    run()
    samples.push(performance.now() - start)
  }
  return samples.sort((a, b) => a - b)[Math.floor(times / 2)] ?? 0
}

describe('public executable', () => {
  it('declares only the ledgerops executable and no aliases', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
    expect(pkg.name).toBe('ledgerops')
    expect(pkg.bin).toEqual({ledgerops: 'bin/run.js'})
    expect(pkg.oclif.bin).toBe('ledgerops')
    expect(pkg.oclif.binAliases).toBeUndefined()
  })

  it('prints help without ambient credentials', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ledgerops-help-'))
    try {
      // Preserve reviewed Windows execution plumbing, including ComSpec-derived
      // SHELL, so Oclif does not probe the parent through PowerShell/CIM.
      const env = isolatedEnvironment(process.env, directory, directory)
      for (const path of [env.HOME, env.XDG_CONFIG_HOME, env.LOCALAPPDATA]) mkdirSync(path)
      const networkReport = join(directory, 'network.json')
      const output = execFileSync(
        process.execPath,
        ['--require', './scripts/release-check/network-forbidden.cjs', 'bin/run.js', '--help'],
        {
          encoding: 'utf8',
          timeout: 60_000,
          env: {...env, NODE_ENV: 'production', RELEASE_NETWORK_REPORT: networkReport},
        },
      )
      expect(output).toContain('ledgerops')
      expect(JSON.parse(readFileSync(networkReport, 'utf8'))).toEqual({attempts: 0})
    } finally {
      rmSync(directory, {recursive: true, force: true})
    }
  }, 65_000)
})

/**
 * AXI entry points (README "For agents"): no command opens a home view, -v/-V/--version print the
 * bare version before the command tree loads, `schema` describes commands, and an unknown command
 * answers with the closest real ones. Piped, so TOON is the default.
 */
describe.skipIf(process.platform === 'win32')('AXI entry points', () => {
  it('opens the home view with no command, showing the binary under ~', () => {
    const home = fakeHome()
    const binDir = join(home, 'bin')
    mkdirSync(binDir)
    symlinkSync(RUN_ENTRY, join(binDir, 'ledgerops'))
    const {version} = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {version: string}

    const doc = decode(cli(binDir, home, 'ledgerops', [])) as Record<string, unknown>

    expect(doc).toMatchObject({
      bin: '~/bin/ledgerops',
      version,
      defaultProfile: null,
      profiles: '0 profiles configured',
    })
    expect(doc.help).toContain(
      'Run `ledgerops profile add <name> --client-id <client-id>` to add a profile for a Xero app',
    )
  })

  it('lists profiles on the home view with no keychain access and no session yet', () => {
    const home = fakeHome()
    const configDir = join(home, '.config', 'ledgerops')
    mkdirSync(configDir, {recursive: true})
    writeFileSync(
      join(configDir, 'config.json'),
      JSON.stringify({
        defaultProfile: 'synthetic-profile',
        profiles: {'synthetic-profile': {clientId: 'synthetic-client-id'}},
      }),
    )

    const doc = decode(cli(binLinkDir(), home, 'ledgerops', [])) as {profiles: unknown; help: string[]}

    expect(doc.profiles).toEqual([
      {name: 'synthetic-profile', isDefault: true, clientId: 'syntheti...', session: 'none', organisation: null},
    ])
    expect(doc.help[0]).toBe(
      'Ask the user to run `ledgerops login --profile synthetic-profile` in a terminal for a profile with no session',
    )
  })

  it('prints the bare version for -v, -V and --version', () => {
    const home = fakeHome()
    const binDir = binLinkDir()
    const {version} = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {version: string}
    for (const flag of ['-v', '-V', '--version']) {
      expect(cli(binDir, home, 'ledgerops', [flag])).toBe(`${version}\n`)
    }
  })

  // Fifteen sequential child processes: the five full `schema` runs alone take about 0.8 s each
  // on a hosted macOS runner under parallel test files, past Vitest's 5 s default. The relative
  // comparison is the performance check; this budget only bounds a hung child.
  it('answers the version before loading the command tree: nearer a bare node start than a full command', () => {
    const home = fakeHome()
    const binDir = binLinkDir()
    const env = childEnv(home)
    const floor = medianMs(() => execFileSync(process.execPath, ['-e', 'console.log(1)'], {env}))
    const version = medianMs(() => cli(binDir, home, 'ledgerops', ['--version']))
    const full = medianMs(() => cli(binDir, home, 'ledgerops', ['schema']))
    expect(version).toBeLessThan((floor + full) / 2)
  }, 30_000)

  it('describes every command with whether it reads or writes, and one command in full', () => {
    const home = fakeHome()
    const binDir = binLinkDir()

    const all = decode(cli(binDir, home, 'ledgerops', ['schema'])) as {
      commands: Array<{command: string; kind: string; description: string}>
      count: number
    }
    expect(all.commands.find(row => row.command === 'invoices create')?.kind).toBe('write-preview')
    expect(all.commands.find(row => row.command === 'help')?.description).toBe('Display help for ledgerops.')
    expect(all.commands.find(row => row.command === 'contacts create')?.kind).toBe('write-preview')
    expect(all.commands.find(row => row.command === 'invoices list')?.kind).toBe('read')
    expect(all.count).toBe(all.commands.length)

    const one = decode(cli(binDir, home, 'ledgerops', ['schema', 'invoices', 'list'])) as {
      flags: Array<{name: string; default: unknown}>
    }
    expect(one.flags.find(flag => flag.name === 'page-size')?.default).toBe(10)
  })

  it('answers an unknown command with the nearest real ones and exit 2', () => {
    const result = cliResult(binLinkDir(), fakeHome(), 'ledgerops', ['invoices', 'lst'])

    expect(result.status).toBe(2)
    const doc = decode(result.stdout) as {error: string; code: string; help: string[]}
    expect(doc.code).toBe('UNKNOWN_COMMAND')
    expect(doc.help[0]).toBe('Run `ledgerops invoices list --help` if you meant invoices list')
  })

  it('keeps an unknown command on stderr with --json', () => {
    const result = cliResult(binLinkDir(), fakeHome(), 'ledgerops', ['invoices', 'lst', '--json'])

    expect(result.status).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('unknown command `invoices lst`')
  })
})

describe.skipIf(process.platform === 'win32')('a reader that closes the pipe early', () => {
  function exitAfterClose(args: readonly string[]): Promise<{status: number | null; stderr: string}> {
    const child = spawn(process.execPath, [join(binLinkDir(), 'ledgerops'), ...args], {
      env: childEnv(fakeHome()),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.destroy()
    let stderr = ''
    child.stderr.on('data', chunk => {
      stderr += String(chunk)
    })
    return new Promise(done => child.on('close', status => done({status, stderr})))
  }

  it('ends cleanly instead of with an unsettled-await warning and exit 13', async () => {
    expect(await exitAfterClose(['schema', '--json'])).toEqual({status: 0, stderr: ''})
  }, 30_000)

  it('keeps the exit code of a command that failed', async () => {
    expect((await exitAfterClose(['schema', 'no-such-command', '--toon'])).status).toBe(2)
  }, 30_000)
})

/**
 * `--out -` streams a PDF's raw bytes to stdout, which the caller redirects into a file, as each
 * PDF command's help example shows (`... --out - > invoice.pdf`). A failure must leave that file
 * empty and explain itself on stderr, although piped stdout otherwise answers errors in TOON.
 */
describe.skipIf(process.platform === 'win32')('PDF download to stdout', () => {
  const PROFILE = 'synthetic-profile'
  const RECORD_ID = '00000000-0000-0000-0000-000000000001'

  function homeWithSignedOutProfile(): string {
    const home = fakeHome()
    const configDir = join(home, '.config', 'ledgerops')
    mkdirSync(configDir, {recursive: true})
    writeFileSync(
      join(configDir, 'config.json'),
      JSON.stringify({defaultProfile: PROFILE, profiles: {[PROFILE]: {clientId: 'synthetic-client-id'}}}),
    )
    return home
  }

  it.each([
    ['invoices', '--invoice-id'],
    ['quotes', '--quote-id'],
    ['credit-notes', '--credit-note-id'],
    ['purchase-orders', '--purchase-order-id'],
  ])('%s pdf with no session leaves stdout empty and reports on stderr', (noun, idFlag) => {
    const result = cliResult(binLinkDir(), homeWithSignedOutProfile(), 'ledgerops', [
      noun,
      'pdf',
      idFlag,
      RECORD_ID,
      '--profile',
      PROFILE,
      '--out',
      '-',
    ])

    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('Not logged in. Run "ledgerops login" to authenticate.')
  })

  it('keeps a refused invocation off stdout as well', () => {
    const result = cliResult(binLinkDir(), homeWithSignedOutProfile(), 'ledgerops', [
      'invoices',
      'pdf',
      '--invoice-id',
      RECORD_ID,
      '--profile',
      PROFILE,
      '--out=-',
      '--toon',
    ])

    expect(result.status).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('--json, --csv, and --toon are not supported for invoices pdf')
  })
})
