import {describe, expect, it} from 'vitest'
import {classifyError, suggestCommands, unknownCommandError, type ErrorContext} from '../../../src/lib/axi/errors.js'
import {FormatEnvError} from '../../../src/lib/axi/format.js'
import {EncryptionKeyError} from '../../../src/lib/crypto.js'

/**
 * AXI errors (README "Errors and exit codes"): every failure names a stable code, keeps its
 * message without stack frames, exits 2 for a wrong invocation and 1 for an intent that cannot be
 * met, and suggests the command that fixes it with the caller's profile carried forward.
 * The messages below are the ones the CLI's own Xero client and commands throw.
 */

const ctx: ErrorContext = {
  bin: 'ledgerops',
  command: 'invoices get',
  profileArg: ' --profile acme',
  validFlags: ['invoice-id', 'invoice-number', 'json', 'profile'],
  listCommand: 'invoices list',
}

describe('classifyError', () => {
  it('sends a missing record to its list command with the profile carried', () => {
    expect(classifyError(new Error('Resource not found.'), ctx)).toEqual({
      code: 'NOT_FOUND',
      message: 'Resource not found.',
      exit: 1,
      help: ['Run `ledgerops invoices list --profile acme` to find a valid ID'],
    })
  })

  it('asks for a person to sign in when the session is gone, since login opens a browser', () => {
    const answer = classifyError(new Error('Session expired. Run "ledgerops login" to re-authenticate.'), ctx)
    expect(answer.code).toBe('SESSION_EXPIRED')
    expect(answer.exit).toBe(1)
    expect(answer.help).toEqual([
      'Ask the user to run `ledgerops login --profile acme` in a terminal; sign-in opens a browser',
    ])
  })

  it('reads the wait out of a rate limit', () => {
    const answer = classifyError(new Error('Rate limited. Retry after 37 seconds.'), ctx)
    expect(answer).toMatchObject({
      code: 'RATE_LIMITED',
      exit: 1,
      help: ['Wait 37 seconds, then run the same command again'],
    })
  })

  it('treats invalid input as a wrong invocation that sent nothing', () => {
    const answer = classifyError(new Error('Validation errors:\n  - lineItems: Required'), ctx)
    expect(answer.code).toBe('VALIDATION_ERROR')
    expect(answer.exit).toBe(2)
    expect(answer.message).toBe('Validation errors:\n  - lineItems: Required')
  })

  it('points a bad LEDGEROPS_FORMAT at the fix', () => {
    expect(classifyError(new FormatEnvError('yaml'), ctx)).toMatchObject({
      code: 'INVALID_FORMAT',
      exit: 2,
      help: ['Unset LEDGEROPS_FORMAT, or pass --json, --toon or --csv'],
    })
  })

  it('names the headless key-storage setting when cached tokens cannot be decrypted', () => {
    const answer = classifyError(new EncryptionKeyError('Could not read the encryption key for cached tokens.'), ctx)
    expect(answer.code).toBe('TOKEN_KEY_UNAVAILABLE')
    expect(answer.help[0]).toContain('XERO_KEY_STORAGE=file')
  })

  it('keeps an unknown failure as exit 1 without its stack frames', () => {
    const error = new Error(
      'socket hang up\n    at TLSSocket.onConnectEnd (node:_tls_wrap:1:1)\n    at Object.onceWrapper (node:events:1:1)',
    )
    expect(classifyError(error, ctx)).toEqual({code: 'ERROR', message: 'socket hang up', exit: 1, help: []})
  })
})

describe('unknown commands', () => {
  const commands = ['invoices list', 'invoices get', 'invoices create', 'invoices pdf', 'contacts list', 'schema']

  it('suggests the nearest commands first', () => {
    expect(suggestCommands('invoices lst', commands)[0]).toBe('invoices list')
    expect(suggestCommands('contcts list', commands)).toEqual(['contacts list'])
  })

  it('suggests nothing for a word far from every command, and always offers the full list', () => {
    expect(unknownCommandError('frobnicate', commands, 'ledgerops')).toEqual({
      code: 'UNKNOWN_COMMAND',
      message: 'unknown command `frobnicate`',
      exit: 2,
      help: ['Run `ledgerops schema` to list every command'],
    })
  })
})
