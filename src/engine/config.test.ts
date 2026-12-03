import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, createConfig } from './config'

describe('DEFAULT_CONFIG', () => {
  it('uses the approved starting values', () => {
    expect(DEFAULT_CONFIG.maxTurns).toBe(1000)
    expect(DEFAULT_CONFIG.seizureThreshold).toBe(3)
  })

  it('sets how far the agent sees and how much it can carry', () => {
    expect(DEFAULT_CONFIG.visionRadius).toBe(5)
    expect(DEFAULT_CONFIG.inventoryCapacity).toBe(2)
    expect(DEFAULT_CONFIG.maxWrongCodes).toBe(3)
  })

  it('is read-only', () => {
    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true)
  })
})

describe('createConfig', () => {
  it('returns the defaults when given no overrides', () => {
    expect(createConfig()).toEqual(DEFAULT_CONFIG)
  })

  it('applies overrides and keeps the other defaults', () => {
    const config = createConfig({ maxTurns: 50 })
    expect(config.maxTurns).toBe(50)
    expect(config.seizureThreshold).toBe(DEFAULT_CONFIG.seizureThreshold)
  })

  it('treats an override of undefined as "use the default"', () => {
    expect(createConfig({ maxTurns: undefined }).maxTurns).toBe(1000)
  })

  it('returns a read-only config and does not change the defaults', () => {
    const config = createConfig({ maxTurns: 10 })
    expect(Object.isFrozen(config)).toBe(true)
    expect(DEFAULT_CONFIG.maxTurns).toBe(1000)
  })

  it.each([0, -5, 2.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects maxTurns of %s', (value) => {
    expect(() => createConfig({ maxTurns: value })).toThrow(RangeError)
  })

  it('validates every setting, not just maxTurns', () => {
    expect(() => createConfig({ seizureThreshold: 0 })).toThrow(/seizureThreshold/)
    expect(() => createConfig({ loopRepeatLimit: 0 })).toThrow(/loopRepeatLimit/)
    expect(() => createConfig({ maxConsecutiveRejections: 0 })).toThrow(/maxConsecutiveRejections/)
    expect(() => createConfig({ visionRadius: 0 })).toThrow(/visionRadius/)
    expect(() => createConfig({ inventoryCapacity: 0 })).toThrow(/inventoryCapacity/)
    expect(() => createConfig({ maxWrongCodes: 0 })).toThrow(/maxWrongCodes/)
  })

  it('accepts new settings overrides', () => {
    const config = createConfig({ visionRadius: 3, inventoryCapacity: 1 })
    expect(config).toMatchObject({ visionRadius: 3, inventoryCapacity: 1 })
  })
})
