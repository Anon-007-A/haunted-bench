import { describe, expect, it } from 'vitest'

// Proves that the test runner itself is wired up correctly.
describe('test runner', () => {
  it('runs a basic test', () => {
    expect(1 + 1).toBe(2)
  })
})
