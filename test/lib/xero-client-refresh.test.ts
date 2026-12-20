import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

let home: string
vi.mock('node:os', async importActual => ({...(await importActual<typeof import('node:os')>()), homedir: () => home}))

const fault = vi.hoisted(() => ({step: undefined as 'read' | 'write' | 'rename' | undefined}))
vi.mock('node:fs', async importActual => {
  const fs = await importActual<typeof import('node:fs')>()
  const fail = (code: string): never => {
    throw Object.assign(new Error('sensitive filesystem detail'), {code})
  }
  const tokenFile = (path: unknown) => String(path).includes('tokens.json')
  return {
    ...fs,
    readFileSync(path: string, encoding: BufferEncoding) {
      if (fault.step === 'read' && tokenFile(path)) fail('EIO')
      return fs.readFileSync(path, encoding)
    },
    writeFileSync(path: string, data: string, options: import('node:fs').WriteFileOptions) {
      if (fault.step !== 'write' || !tokenFile(path)) return fs.writeFileSync(path, data, options)
      // A full disk can leave partial data before reporting the error.
      fs.writeFileSync(path, data.slice(0, 20), options)
      fail('ENOSPC')
    },
    renameSync(from: string, to: string) {
      if (fault.step === 'rename' && tokenFile(to)) fail('EPERM')
      fs.renameSync(from, to)
    },
  }
})

const {cacheTokenSet, getCachedTokenSet} = await import('../../src/lib/auth.js')
const {createXeroClient, withRetry} = await import('../../src/lib/xero-client.js')
const client = 'synthetic-client'
const expired = 'Session expired. Run "ledgerops login" to re-authenticate.'
const paths = [
  {path: 'expired token', expiresIn: -60, run: () => createXeroClient('demo', client)},
  {
    path: 'read 401',
    expiresIn: 1800,
    run: () => {
      const read = vi
        .fn()
        .mockRejectedValueOnce(new Error(JSON.stringify({response: {statusCode: 401}})))
        .mockResolvedValue('ok')
      return withRetry('demo', client, read)
    },
  },
]
const granted = () => Response.json({access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 1800})
const tokenFile = () => join(home, '.config', 'ledgerops', 'tokens.json')
const contents = () => readFileSync(tokenFile(), 'utf8')
const refreshToken = async (profile: string) => (await getCachedTokenSet(profile, client))?.refreshToken

describe.each(paths)('session survival on refresh: $path', ({expiresIn, run}) => {
  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'ledgerops-refresh-'))
    vi.stubEnv('XERO_KEY_STORAGE', 'file')
    vi.stubEnv('XERO_TOKEN_PASSPHRASE', '')
    for (const profile of ['demo', 'other']) {
      await cacheTokenSet(
        profile,
        {access_token: 'access', refresh_token: `${profile}-refresh`, expires_in: expiresIn},
        'tenant',
        'Synthetic Org',
        client,
      )
    }
  })

  afterEach(() => {
    fault.step = undefined
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    rmSync(home, {recursive: true, force: true})
  })

  it('removes only the rejected profile and only on HTTP 400 invalid_grant', async () => {
    const original = contents()
    const bodies = [
      '{"error":"invalid_grant"}',
      '{"error":"invalid_client"}',
      '{"error_description":"invalid_grant"}',
      '<html>invalid_grant</html>',
      'null',
      '',
    ]
    for (let status = 300; status < 600; status++) {
      for (const body of status === 304 ? [null] : bodies) {
        vi.stubGlobal('fetch', async () => new Response(body, {status}))
        const message = await run().then(
          () => 'resolved',
          (error: Error) => error.message,
        )
        const context = `${status} ${body}`
        if (status === 400 && body === bodies[0]) {
          expect(message, context).toBe(expired)
          expect(await refreshToken('demo')).toBeUndefined()
          expect(await refreshToken('other')).toBe('other-refresh')
          writeFileSync(tokenFile(), original)
        } else {
          expect(contents() === original, context).toBe(true)
          expect(message, context).toContain(`failed (${status})`)
        }
      }
    }
  }, 60_000)

  it.each([
    ['offline', () => Promise.reject(new TypeError('sensitive network detail')), /network/i],
    ['timeout', () => Promise.reject(new DOMException('timed out', 'TimeoutError')), /network/i],
    ['truncated JSON', () => new Response('{"access_to'), /Invalid OAuth token response/],
    ['missing refresh token', () => Response.json({access_token: 'partial'}), /Invalid OAuth token response/],
  ])('keeps the session on %s', async (_name, fetch, message) => {
    vi.stubGlobal('fetch', async () => fetch())
    await expect(run()).rejects.toThrow(message)
    expect(await refreshToken('demo')).toBe('demo-refresh')
  })

  it.each([
    ['read', 'EIO'],
    ['write', 'ENOSPC'],
    ['rename', 'EPERM'],
  ] as const)('keeps every session on %s failure during save', async (step, code) => {
    const original = contents()
    vi.stubGlobal('fetch', async () => {
      fault.step = step
      return granted()
    })
    await expect(run()).rejects.toThrow(`Could not save refreshed tokens (${code})`)
    fault.step = undefined
    expect(contents() === original).toBe(true)
    expect(readdirSync(join(home, '.config', 'ledgerops')).sort()).toEqual(['.encryption-key', 'tokens.json'])
  })

  it('saves the rotated token and continues on success', async () => {
    vi.stubGlobal('fetch', async () => granted())
    await expect(run()).resolves.toBeDefined()
    expect(await refreshToken('demo')).toBe('new-refresh')
    expect(await refreshToken('other')).toBe('other-refresh')
  })
})
