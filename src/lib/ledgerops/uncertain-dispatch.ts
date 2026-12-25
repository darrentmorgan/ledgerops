/** Exit code for a write that left this machine without a clear answer: look before sending it again. */
export const MAY_BE_SAVED_EXIT = 3

/** Every message that means "this may be saved" starts with this, so callers and tests can match it. */
export const MAY_BE_SAVED_PREFIX = 'MAY BE SAVED:'

/** A write was sent and no trustworthy answer came back. The record may or may not exist in Xero. */
export class UncertainDispatchError extends Error {
  constructor(readonly reason: string) {
    super(`${MAY_BE_SAVED_PREFIX} the write was sent, but ${reason}`)
    this.name = 'UncertainDispatchError'
  }
}

/** The connection never opened, so nothing can have been saved. */
export class NotSentError extends Error {
  constructor() {
    super('Could not connect to Xero. Nothing was sent.')
    this.name = 'NotSentError'
  }
}

interface ProviderFailure {
  readonly statusCode: number
  readonly detail: string
}

/**
 * The SDK rejects with its HTTP error serialised as a JSON string; status 0 means no response
 * arrived. `undefined` means a plain error, which the SDK raises only before it makes a request.
 */
function providerFailure(caught: unknown): ProviderFailure | undefined {
  let value: unknown = caught
  const text = caught instanceof Error ? caught.message : caught
  if (typeof text === 'string') {
    try {
      value = JSON.parse(text)
    } catch {
      return caught instanceof Error ? undefined : {statusCode: 0, detail: text}
    }
  }
  const {response, body} = (value ?? {}) as {
    response?: {statusCode?: unknown; status?: unknown}
    body?: unknown
  }
  const status = response?.statusCode ?? response?.status
  return {statusCode: typeof status === 'number' ? status : 0, detail: typeof body === 'string' ? body : ''}
}

function isRefusal(statusCode: number): boolean {
  return statusCode >= 400 && statusCode < 500 && statusCode !== 408
}

/**
 * True only when the SDK's own answer proves nothing was saved: Xero refused the write, or the
 * connection never opened. A plain error proves nothing here, so it stays false.
 */
export function provesNothingSaved(caught: unknown): boolean {
  const failure = providerFailure(caught)
  if (!failure) return false
  return isRefusal(failure.statusCode) || classifyDispatchFailure(caught) instanceof NotSentError
}

/** The TCP connection, name lookup or TLS handshake failed, so no request was ever written. */
const NEVER_CONNECTED = /^(connect|getaddrinfo) E[A-Z_]+\b|certificate|before secure TLS connection was established/i

/**
 * Decide what a failed write means. Only a failure that proves nothing was saved keeps its own error:
 * a 4xx refusal (except 408, a timeout), a connection that never opened, or an error raised while
 * the request was still being built. Everything else, including a dropped connection, a 5xx and a
 * reply cut short, may have been saved.
 */
export function classifyDispatchFailure(caught: unknown): unknown {
  const failure = providerFailure(caught)
  if (!failure) return caught
  const {statusCode, detail} = failure
  if (isRefusal(statusCode)) return caught
  if (statusCode !== 0) {
    return new UncertainDispatchError(`Xero's answer (HTTP ${statusCode}) does not say whether it was saved.`)
  }
  return NEVER_CONNECTED.test(detail)
    ? new NotSentError()
    : new UncertainDispatchError('no answer came back from Xero.')
}
