import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, relative} from 'node:path'
import {Config} from '@oclif/core'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {commandKind, commandPath, stepTable} from '../../../src/lib/axi/catalog.js'

/**
 * AXI next steps (README "Next steps"): every suggested command is complete and real - it names a
 * command this CLI has and only flags that command accepts - and every command declares whether
 * it reads or writes. Reads the built command tree, as the published CLI does.
 */

let config: Config

// A throwaway package root pointing at the built commands, so oclif loads the compiled tree
// rather than TypeScript sources. oclif joins the commands path to the root, so it is relative.
const CLI_ROOT = mkdtempSync(join(tmpdir(), 'ledgerops-axi-catalog-'))
writeFileSync(
  join(CLI_ROOT, 'package.json'),
  JSON.stringify({
    name: 'synthetic-ledgerops-cli-test',
    version: '1.0.0',
    type: 'module',
    oclif: {bin: 'ledgerops', commands: relative(CLI_ROOT, join(process.cwd(), 'dist', 'commands'))},
  }),
)

beforeAll(async () => {
  config = await Config.load(CLI_ROOT)
})

afterAll(() => {
  rmSync(CLI_ROOT, {recursive: true, force: true})
})

function resolveCommand(run: string) {
  const words = run.split(' ')
  for (let length = words.length; length > 0; length--) {
    const id = words.slice(0, length).join(':')
    const command = config.findCommand(id)
    if (command) return command
  }
  return undefined
}

describe('next-step table', () => {
  it('follows only commands that exist', () => {
    const missing = stepTable()
      .map(([command]) => command)
      .filter(command => !config.findCommand(command.replaceAll(' ', ':')))
    expect(missing).toEqual([])
  })

  it('suggests only real commands with flags they accept', () => {
    const problems: string[] = []
    for (const [, run] of stepTable()) {
      const command = resolveCommand(run)
      if (!command) {
        problems.push(`${run}: no such command`)
        continue
      }
      const accepted = new Set(Object.keys(command.flags))
      for (const flag of run.match(/--[a-z][a-z0-9-]*/g) ?? []) {
        if (!accepted.has(flag.slice(2))) problems.push(`${run}: ${commandPath(command.id)} has no ${flag}`)
      }
    }
    expect(problems).toEqual([])
  })
})

describe('command kinds', () => {
  it('marks the preview-gated writes as previews and every create or update as a write', () => {
    const kinds = Object.fromEntries(
      config.commands.map(command => [commandPath(command.id), commandKind(commandPath(command.id))]),
    )
    expect(kinds['invoices create']).toBe('write-preview')
    expect(kinds['payments create']).toBe('write-preview')
    expect(kinds['invoices batch']).toBe('write-preview')
    const unmarkedWrites = Object.entries(kinds)
      .filter(([command]) => /\b(create|update)$/.test(command))
      .filter(([, kind]) => kind !== 'write' && kind !== 'write-preview')
    expect(unmarkedWrites).toEqual([])
  })

  it('classifies every Xero command, so a new one cannot fall through as local', () => {
    const local = new Set([
      'help',
      'home',
      'schema',
      'profile add',
      'profile list',
      'profile remove',
      'profile set-default',
    ])
    const unclassified = config.commands
      .map(command => commandPath(command.id))
      .filter(command => commandKind(command) === 'local' && !local.has(command))
    expect(unclassified).toEqual([])
  })
})
