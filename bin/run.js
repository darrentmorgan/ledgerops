#!/usr/bin/env node

import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

// Agents probe the version constantly, so a lone version flag is answered from package.json
// before oclif and the command graph load; any other argv goes through oclif as usual.
if (argv.length === 1 && ['--version', '-v', '-V'].includes(argv[0])) {
  const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  process.stdout.write(`${version}\n`)
} else {
  const {execute} = await import('@oclif/core')
  // No command opens the home view: what this CLI is, its profiles and where to start.
  const args = argv.length === 0 ? ['home'] : argv
  await execute({args, dir: import.meta.url})
}
