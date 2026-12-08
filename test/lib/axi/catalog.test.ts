import {Config, settings} from '@oclif/core'
import {beforeAll, describe, expect, it} from 'vitest'
import {commandKind, commandPath, stepTable} from '../../../src/lib/axi/catalog.js'

/**
 * AXI next steps (README "Next steps"): every suggested command is complete and real - it names a
 * command this CLI has and only flags that command accepts - and every command declares whether
 * it reads or writes. Reads the built command tree, as the published CLI does.
 */

let config: Config

beforeAll(async () => {
  // Disable auto-transpile so oclif loads compiled dist/commands from the repo root rather than
  // a throwaway temp root in os.tmpdir(), which breaks on Windows when tmpdir and cwd span drives.
  const previousAutoTranspile = settings.enableAutoTranspile
  settings.enableAutoTranspile = false
  try {
    config = await Config.load(process.cwd())
  } finally {
    settings.enableAutoTranspile = previousAutoTranspile
  }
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
    expect(config.commands.length).toBeGreaterThan(0)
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
