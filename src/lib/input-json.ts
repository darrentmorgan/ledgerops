export const NUMBER_TOO_LARGE = 'Number is too large to represent'

export class NumberTooLargeError extends Error {
  /** `paths` name the fields, such as `lineItems.0.unitAmount`. */
  constructor(readonly paths: readonly string[]) {
    super(NUMBER_TOO_LARGE)
    this.name = 'NumberTooLargeError'
  }
}

/**
 * JSON.parse for a file the user supplies. JSON.parse reads 1e999 as Infinity, which
 * JSON.stringify would then send as null.
 */
export function parseInputJson(text: string): unknown {
  const value: unknown = JSON.parse(text)
  const paths: string[] = []
  // A list rather than recursion: JSON.parse accepts nesting deeper than the call stack.
  const pending: [path: string, value: unknown][] = [['', value]]
  for (const [path, item] of pending) {
    if (item === Infinity || item === -Infinity) paths.push(path)
    if (item === null || typeof item !== 'object') continue
    for (const [key, child] of Object.entries(item)) pending.push([path === '' ? key : `${path}.${key}`, child])
  }

  if (paths.length > 0) throw new NumberTooLargeError(paths)
  return value
}

/**
 * Where valid JSON gives one object the same name twice, such as `lineItems.0.unitAmount`. JSON.parse keeps only the
 * last, so the value before it would be lost.
 */
export function repeatedNames(text: string): string[] {
  const repeated: string[] = []
  const open: {path: string; at: string; names?: Set<string>}[] = []
  const join = (path: string, at: string) => (path === '' ? at : `${path}.${at}`)
  let previous = ''
  // One character per repeat. A plus here makes a long unclosed quote scan exponentially.
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],]/g)) {
    const inside = open.at(-1)
    if (token === '{' || token === '[') {
      open.push({
        path: inside ? join(inside.path, inside.at) : '',
        at: '0',
        ...(token === '{' ? {names: new Set<string>()} : {}),
      })
    } else if (token === '}' || token === ']') {
      open.pop()
    } else if (inside && !inside.names) {
      if (token === ',') inside.at = String(Number(inside.at) + 1)
    } else if (inside?.names && token !== ',' && (previous === '{' || previous === ',')) {
      inside.at = JSON.parse(token) as string
      if (inside.names.has(inside.at)) repeated.push(join(inside.path, inside.at))
      inside.names.add(inside.at)
    }

    previous = token
  }

  return repeated
}
