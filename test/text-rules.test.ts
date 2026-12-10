import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {describe, expect, it} from 'vitest'

describe('installed text rules', () => {
  it('replaces a single em dash between commit subject words with a spaced hyphen', () => {
    const folder = mkdtempSync(join(tmpdir(), 'text-rules-'))
    try {
      const message = join(folder, 'message')
      const words = ['fix', 'update', 'invoice', 'report', 'payment', 'draft', 'account', 'receipt']
      for (const left of words) {
        for (const right of words) {
          writeFileSync(message, `${left}\u2014${right}\n`)
          execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
            '-I',
            resolve('.text-rules/text_rules.py'),
            'fix-message',
            message,
          ])
          expect(readFileSync(message, 'utf8')).toBe(`${left} - ${right}\n`)
        }
      }
    } finally {
      rmSync(folder, {force: true, recursive: true})
    }
  }, 30_000)
})
