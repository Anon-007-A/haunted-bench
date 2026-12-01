// For tests only: reads a PNG (as Vite's ?inline data URL) into RGBA pixels, with the platform's own
// DecompressionStream (no dependency, no Node-only import). Handles 8-bit RGBA without interlacing, which is what the
// sprite generators write; anything else is refused rather than misread.

export interface Pixels {
  readonly width: number
  readonly height: number
  /** 4 bytes per pixel, row by row. */
  readonly rgba: Uint8Array
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function readPng(dataUrl: string): Promise<Pixels> {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1] ?? ''), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (!signature.every((b, i) => bytes[i] === b)) throw new Error('not a PNG')
  let offset = 8
  let width = 0
  let height = 0
  const parts: Uint8Array[] = []
  while (offset < bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8))
    const body = bytes.slice(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8)
      height = view.getUint32(offset + 12)
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error(`unsupported PNG (bit depth ${body[8]}, colour type ${body[9]}, interlace ${body[12]})`)
    } else if (type === 'IDAT') parts.push(body)
    else if (type === 'IEND') break
    offset += 12 + length
  }
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => (joined.set(p, at), at + p.length), 0)
  const raw = await inflate(joined)
  const stride = width * 4
  const rgba = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i] ?? 0
      const left = i >= 4 ? (rgba[y * stride + i - 4] ?? 0) : 0
      const up = y > 0 ? (rgba[(y - 1) * stride + i] ?? 0) : 0
      const upLeft = y > 0 && i >= 4 ? (rgba[(y - 1) * stride + i - 4] ?? 0) : 0
      let out: number
      if (filter === 0) out = value
      else if (filter === 1) out = value + left
      else if (filter === 2) out = value + up
      else if (filter === 3) out = value + ((left + up) >> 1)
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        out = value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)
      } else throw new Error(`unknown PNG filter ${filter}`)
      rgba[y * stride + i] = out & 0xff
    }
  }
  return { width, height, rgba }
}

/** The pixel at (x, y) as "r,g,b,a". */
export const pixelAt = (p: Pixels, x: number, y: number): string => Array.from(p.rgba.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)).join(',')

/** A colour such as #1a1e21 as "r,g,b,255". */
export const opaque = (hex: string): string => `${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},255`
