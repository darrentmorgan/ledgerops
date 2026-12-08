import {defineConfig} from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globals: true,
    setupFiles: ['test/setup.ts'],
    // Test workers have no terminal, which the CLI treats as an agent and answers in TOON.
    // Suites written against the human table and stderr errors keep that context explicitly;
    // the AXI suites clear it to exercise the real non-terminal default.
    env: {LEDGEROPS_FORMAT: 'table'},
  },
})
