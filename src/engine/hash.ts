// Stable text form and short fingerprints ("hashes") for data.
//
// Why this exists: to prove two runs are identical we compare fingerprints of their
// logs. A fingerprint is only trustworthy if the same data ALWAYS turns into the
// same text, so we write objects with their keys in sorted order.
//
// The hash is a quick fingerprint for spotting differences. It is not secure
// and must not be used for passwords or anything security related.

/**
 * Turns data into one canonical string:
 *  - object keys are sorted, so key order never changes the result
 *  - properties whose value is `undefined` are left out (exactly as JSON does)
 *  - NaN, Infinity, functions, symbols and bigints are rejected
 */
export function canonicalStringify(value: unknown): string {
  return write(value, 'value')
}

function write(value: unknown, where: string): string {
  if (value === null) return 'null'

  switch (typeof value) {
    case 'string':
      return JSON.stringify(value)
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      if (!Number.isFinite(value)) {
        throw new TypeError(`Cannot serialise a non-finite number at ${where}`)
      }
      // JSON.stringify prints -0 as "0", which keeps -0 and 0 identical.
      return JSON.stringify(value)
    case 'object': {
      if (Array.isArray(value)) {
        const items = value.map((item, index) => (item === undefined ? 'null' : write(item, `${where}[${index}]`)))
        return `[${items.join(',')}]`
      }
      const record = value as Record<string, unknown>
      const parts: string[] = []
      for (const key of Object.keys(record).sort()) {
        const item = record[key]
        if (item === undefined) continue
        parts.push(`${JSON.stringify(key)}:${write(item, `${where}.${key}`)}`)
      }
      return `{${parts.join(',')}}`
    }
    default:
      throw new TypeError(`Cannot serialise a ${typeof value} at ${where}`)
  }
}

// A small, well-known public-domain string hash ("cyrb53"). It works on the
// text's UTF-16 code units, so it needs no browser or Node features.
function mix(text: string): { h1: number; h2: number } {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return { h1, h2 }
}

/** A 14-character hexadecimal fingerprint of some text. */
export function hashString(text: string): string {
  const { h1, h2 } = mix(text)
  const value = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return value.toString(16).padStart(14, '0')
}

/** A whole number from 0 to 4,294,967,295 derived from some text. Used to derive seeds. */
export function hashToUint32(text: string): number {
  return mix(text).h1 >>> 0
}

/** A fingerprint of any JSON-like data. Key order does not matter. */
export function hashJson(value: unknown): string {
  return hashString(canonicalStringify(value))
}
