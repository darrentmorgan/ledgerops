#!/usr/bin/env node

import {execute} from '@oclif/core'

const argv = process.argv.slice(2)
// No command opens the home view, as in bin/run.js.
await execute({args: argv.length === 0 ? ['home'] : argv, development: true, dir: import.meta.url})
