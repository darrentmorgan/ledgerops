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

/** The SDK rejects with its HTTP error serialised as a JSON string; status 0 means no response arrived. */
function providerFailure(caught: unknown): ProviderFailure {
  let value: unknown = caught
  const text = caught instanceof Error ? caught.message : caught
  if (typeof text === 'string') {
    try {
      value = JSON.parse(text)
    } catch {
      return {statusCode: 0, detail: text}
    }
  }
  const {response, body} = (value ?? {}) as {
    response?: {statusCode?: unknown; status?: unknown}
    body?: unknown
  }
  const status = response?.statusCode ?? response?.status
  return {statusCode: typeof status === 'number' ? status : 0, detail: typeof body === 'string' ? body : ''}
}

/**
 * Decide what a failed write means. Only an answer that proves nothing was saved keeps its own error:
 * a 4xx refusal (except 408, a timeout), a connection that never opened, or an SDK argument check that
 * runs before the request. Everything else, including a dropped connection, a 5xx and an unreadable
 * success, may have been saved.
 */
export function classifyDispatchFailure(caught: unknown): unknown {
  const {statusCode, detail} = providerFailure(caught)
  if (statusCode >= 400 && statusCode < 500 && statusCode !== 408) return caught
  if (statusCode === 0) {
    if (/^(connect ECONNREFUSED|getaddrinfo (ENOTFOUND|EAI_AGAIN))\b/.test(detail)) return new NotSentError()
    if (/^Required parameter \w+ was null or undefined/.test(detail)) return caught
    return new UncertainDispatchError('no answer came back from Xero.')
  }
  return new UncertainDispatchError(`Xero's answer (HTTP ${statusCode}) does not say whether it was saved.`)
}
