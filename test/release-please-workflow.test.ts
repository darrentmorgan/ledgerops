import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {describe, expect, it} from 'vitest'

interface WorkflowContext {
  github: {
    event_name: string
    ref: string
  }
  vars: Record<string, string | undefined>
}

interface ParsedStep {
  name?: string
  uses?: string
  run?: string
  env: Record<string, string>
  with: Record<string, string>
}

interface ParsedReleasePleaseWorkflow {
  triggers: string[]
  topPermissions: string | undefined
  jobPermissions: string | undefined
  jobIf: string | undefined
  steps: ParsedStep[]
}

function parseReleasePleaseWorkflow(source: string): ParsedReleasePleaseWorkflow {
  const lines = source.split(/\r?\n/)
  const triggers: string[] = []
  let topPermissions: string | undefined
  let jobPermissions: string | undefined
  let jobIf: string | undefined
  const steps: ParsedStep[] = []

  let section: 'root' | 'on' | 'jobs' | 'job' | 'steps' = 'root'
  let currentStep: ParsedStep | undefined
  let stepSubBlock: 'none' | 'env' | 'with' | 'run' = 'none'
  let runIndent = 0
  let runLines: string[] = []

  const flushRun = () => {
    if (currentStep && stepSubBlock === 'run') {
      currentStep.run = runLines.join('\n')
      runLines = []
      stepSubBlock = 'none'
    }
  }

  for (const rawLine of lines) {
    if (stepSubBlock === 'run') {
      if (rawLine.trim() === '') {
        runLines.push('')
        continue
      }
      const indent = rawLine.length - rawLine.trimStart().length
      if (indent >= runIndent) {
        runLines.push(rawLine.slice(runIndent))
        continue
      }
      flushRun()
    }

    const trimmed = rawLine.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length

    if (indent === 0) {
      stepSubBlock = 'none'
      if (trimmed === 'on:') {
        section = 'on'
      } else if (trimmed === 'jobs:') {
        section = 'jobs'
      } else if (trimmed.startsWith('permissions:')) {
        topPermissions = trimmed.slice('permissions:'.length).trim()
        section = 'root'
      } else {
        section = 'root'
      }
      continue
    }

    if (section === 'on' && indent === 2) {
      const colon = trimmed.indexOf(':')
      if (colon > 0) triggers.push(trimmed.slice(0, colon))
      continue
    }

    if (section === 'jobs' && indent === 2 && trimmed === 'release-please:') {
      section = 'job'
      continue
    }

    if (section === 'job' && indent === 4) {
      if (trimmed.startsWith('if:')) {
        jobIf = trimmed.slice('if:'.length).trim()
      } else if (trimmed.startsWith('permissions:')) {
        jobPermissions = trimmed.slice('permissions:'.length).trim()
      } else if (trimmed === 'steps:') {
        section = 'steps'
      }
      continue
    }

    if (section === 'steps') {
      if (indent === 6 && trimmed.startsWith('- ')) {
        currentStep = {env: {}, with: {}}
        steps.push(currentStep)
        stepSubBlock = 'none'
        const rest = trimmed.slice(2).trim()
        if (rest.startsWith('name:')) currentStep.name = rest.slice('name:'.length).trim()
        else if (rest.startsWith('uses:')) currentStep.uses = rest.slice('uses:'.length).trim()
        continue
      }

      if (!currentStep) continue

      if (indent === 8) {
        stepSubBlock = 'none'
        if (trimmed.startsWith('name:')) {
          currentStep.name = trimmed.slice('name:'.length).trim()
        } else if (trimmed.startsWith('uses:')) {
          currentStep.uses = trimmed.slice('uses:'.length).trim()
        } else if (trimmed === 'env:') {
          stepSubBlock = 'env'
        } else if (trimmed === 'with:') {
          stepSubBlock = 'with'
        } else if (trimmed === 'run: |') {
          stepSubBlock = 'run'
          runIndent = 10
          runLines = []
        } else if (trimmed.startsWith('run:')) {
          currentStep.run = trimmed.slice('run:'.length).trim()
        }
        continue
      }

      if (indent === 10 && (stepSubBlock === 'env' || stepSubBlock === 'with')) {
        const colon = trimmed.indexOf(':')
        if (colon > 0) {
          const key = trimmed.slice(0, colon).trim()
          const value = trimmed.slice(colon + 1).trim()
          currentStep[stepSubBlock][key] = value
        }
      }
    }
  }

  flushRun()
  return {triggers, topPermissions, jobPermissions, jobIf, steps}
}

type Token =
  | {kind: 'lparen' | 'rparen' | 'and' | 'or' | 'not' | 'eq' | 'neq'}
  | {kind: 'string' | 'ident'; value: string}

function tokenizeExpression(expr: string): Token[] {
  const inner = expr.startsWith('${{') && expr.endsWith('}}') ? expr.slice(3, -2).trim() : expr.trim()
  const tokens: Token[] = []
  let i = 0

  while (i < inner.length) {
    const ch = inner[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '(') {
      tokens.push({kind: 'lparen'})
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({kind: 'rparen'})
      i += 1
      continue
    }
    if (inner.startsWith('&&', i)) {
      tokens.push({kind: 'and'})
      i += 2
      continue
    }
    if (inner.startsWith('||', i)) {
      tokens.push({kind: 'or'})
      i += 2
      continue
    }
    if (inner.startsWith('==', i)) {
      tokens.push({kind: 'eq'})
      i += 2
      continue
    }
    if (inner.startsWith('!=', i)) {
      tokens.push({kind: 'neq'})
      i += 2
      continue
    }
    if (ch === '!') {
      tokens.push({kind: 'not'})
      i += 1
      continue
    }
    if (ch === "'") {
      let value = ''
      i += 1
      while (i < inner.length) {
        if (inner[i] === "'" && inner[i + 1] === "'") {
          value += "'"
          i += 2
          continue
        }
        if (inner[i] === "'") {
          i += 1
          break
        }
        value += inner[i]
        i += 1
      }
      tokens.push({kind: 'string', value})
      continue
    }
    const identMatch = /^[A-Za-z0-9_.-]+/.exec(inner.slice(i))
    if (!identMatch) throw new Error(`Unsupported token in workflow expression at ${i}: ${inner.slice(i)}`)
    tokens.push({kind: 'ident', value: identMatch[0]})
    i += identMatch[0].length
  }

  return tokens
}

// GitHub Actions evaluates missing context properties as "" and compares strings case-insensitively.
function evaluateWorkflowIf(expr: string | undefined, ctx: WorkflowContext): boolean {
  if (expr === undefined) return true
  const tokens = tokenizeExpression(expr)
  let pos = 0

  const peek = () => tokens[pos]
  const consume = () => tokens[pos++]

  const resolveIdent = (name: string): string | boolean => {
    if (name === 'true') return true
    if (name === 'false') return false
    const parts = name.split('.')
    if (parts[0] === 'github' && parts.length === 2) {
      return ctx.github[parts[1] as keyof WorkflowContext['github']] ?? ''
    }
    if (parts[0] === 'vars' && parts.length === 2) {
      return ctx.vars[parts[1]] ?? ''
    }
    throw new Error(`Unexpected context reference in workflow expression: ${name}`)
  }

  const toBool = (value: string | boolean): boolean => (typeof value === 'boolean' ? value : value.length > 0)

  const equals = (left: string | boolean, right: string | boolean): boolean => {
    if (typeof left === 'string' && typeof right === 'string') {
      return left.toLowerCase() === right.toLowerCase()
    }
    return left === right
  }

  const parsePrimary = (): string | boolean => {
    const token = consume()
    if (!token) throw new Error('Unexpected end of workflow expression')
    if (token.kind === 'lparen') {
      const value = parseOr()
      const close = consume()
      if (close?.kind !== 'rparen') throw new Error('Missing closing parenthesis in workflow expression')
      return value
    }
    if (token.kind === 'not') return !toBool(parsePrimary())
    if (token.kind === 'string') return token.value
    if (token.kind === 'ident') return resolveIdent(token.value)
    throw new Error(`Unexpected token in workflow expression: ${token.kind}`)
  }

  const parseComparison = (): string | boolean => {
    const left = parsePrimary()
    const next = peek()
    if (next?.kind === 'eq') {
      consume()
      return equals(left, parsePrimary())
    }
    if (next?.kind === 'neq') {
      consume()
      return !equals(left, parsePrimary())
    }
    return left
  }

  const parseAnd = (): string | boolean => {
    let left = parseComparison()
    while (peek()?.kind === 'and') {
      consume()
      const right = parseComparison()
      left = toBool(left) && toBool(right)
    }
    return left
  }

  const parseOr = (): string | boolean => {
    let left = parseAnd()
    while (peek()?.kind === 'or') {
      consume()
      const right = parseAnd()
      left = toBool(left) || toBool(right)
    }
    return left
  }

  const result = toBool(parseOr())
  if (pos !== tokens.length) throw new Error(`Trailing tokens in workflow expression starting at ${pos}`)
  return result
}

// Intent: GitHub issue #44 and docs/release.md - keep automatic Release Please runs off until
// RELEASE_PLEASE_ENABLED is opted in, while preserving the fail-closed RELEASE_PLEASE_TOKEN check.
describe('release-please workflow gate and prerequisite contract', () => {
  const workflowPath = resolve('.github/workflows/release-please.yml')
  const workflowSource = readFileSync(workflowPath, 'utf8')
  const workflow = parseReleasePleaseWorkflow(workflowSource)

  it('grants GITHUB_TOKEN no permissions and runs the token check before release-please-action', () => {
    const releaseTokenExpr = ['$', '{{ secrets.RELEASE_PLEASE_TOKEN }}'].join('')
    expect(workflow.triggers).toEqual(['push', 'workflow_dispatch'])
    expect(workflow.topPermissions).toBe('{}')
    expect(workflow.jobPermissions).toBeUndefined()
    expect(workflow.steps.length).toBeGreaterThanOrEqual(2)

    const tokenStepIndex = workflow.steps.findIndex(step => step.name === 'Require repository-scoped release token')
    const actionStepIndex = workflow.steps.findIndex(step => step.uses?.startsWith('googleapis/release-please-action@'))

    expect(tokenStepIndex).toBe(0)
    expect(actionStepIndex).toBeGreaterThan(tokenStepIndex)

    const tokenStep = workflow.steps[tokenStepIndex]
    expect(tokenStep.env.RELEASE_PLEASE_TOKEN).toBe(releaseTokenExpr)
    expect(tokenStep.run).toBeTruthy()

    const actionStep = workflow.steps[actionStepIndex]
    expect(actionStep.uses).toMatch(/^googleapis\/release-please-action@[0-9a-f]{40}(\s+#.*)?$/)
    expect(actionStep.with.token).toBe(releaseTokenExpr)
    expect(actionStep.with['target-branch']).toBe('main')
    expect(workflowSource).not.toMatch(/\bgithub\.token\b|\bsecrets\.GITHUB_TOKEN\b/)
  })

  it('matches the opt-in and main-only trigger rule across all 84 bounded trigger states', () => {
    const events = ['push', 'workflow_dispatch', 'pull_request', 'schedule'] as const
    const refs = ['refs/heads/main', 'refs/heads/feature', 'refs/tags/v0.1.0'] as const
    const enabledValues = [undefined, '', 'false', 'true', 'TRUE', ' true ', '1'] as const

    let checked = 0
    for (const eventName of events) {
      for (const ref of refs) {
        for (const enabled of enabledValues) {
          const expectedRuns =
            ref === 'refs/heads/main' &&
            (eventName === 'workflow_dispatch' || (enabled !== undefined && enabled.toLowerCase() === 'true'))

          const actualRuns = evaluateWorkflowIf(workflow.jobIf, {
            github: {event_name: eventName, ref},
            vars: {RELEASE_PLEASE_ENABLED: enabled},
          })

          expect(actualRuns, `event=${eventName} ref=${ref} enabled=${String(enabled)}`).toBe(expectedRuns)
          checked += 1
        }
      }
    }

    expect(checked).toBe(84)
  })

  it.skipIf(process.platform === 'win32')(
    'fails closed on missing or empty RELEASE_PLEASE_TOKEN when executing the workflow step script',
    () => {
      const tokenStep = workflow.steps.find(step => step.name === 'Require repository-scoped release token')
      expect(tokenStep?.run).toBeTruthy()

      const cases: Array<{label: string; token: string | undefined; expectedStatus: number}> = [
        {label: 'unset token', token: undefined, expectedStatus: 1},
        {label: 'empty token', token: '', expectedStatus: 1},
        {label: 'non-empty synthetic token', token: 'synthetic-release-token', expectedStatus: 0},
      ]

      for (const testCase of cases) {
        // Use system /bin/bash without startup files and a minimal PATH so
        // runner-installed shims (such as Homebrew on macOS) cannot write to stderr when HOME is absent.
        const env: NodeJS.ProcessEnv = {PATH: '/usr/bin:/bin'}
        if (testCase.token !== undefined) env.RELEASE_PLEASE_TOKEN = testCase.token

        const result = spawnSync('/bin/bash', ['--noprofile', '--norc', '-e', '-c', tokenStep?.run ?? ''], {
          env,
          encoding: 'utf8',
        })

        expect(result.error, testCase.label).toBeUndefined()
        expect(result.status, testCase.label).toBe(testCase.expectedStatus)
        expect(result.stdout, testCase.label).toBe('')
        if (testCase.expectedStatus === 1) {
          expect(result.stderr, testCase.label).toBe(
            'Configure RELEASE_PLEASE_TOKEN before enabling release automation.\n',
          )
        } else {
          expect(result.stderr, testCase.label).toBe('')
        }
      }
    },
  )
})
