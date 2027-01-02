import {expect, it} from 'vitest'
import {repeatedNames} from '../../src/lib/input-json.js'

it('scans a long unclosed quote without slowing down', () => {
  const attack = `"${'!'.repeat(24)}`
  const started = performance.now()
  expect(repeatedNames(attack)).toEqual([])
  expect(performance.now() - started).toBeLessThan(50)
})
