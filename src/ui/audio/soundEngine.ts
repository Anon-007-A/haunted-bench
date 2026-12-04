// THE ARCHIVE'S SOUND: original, procedural, made in the browser with Web Audio. No files, no network, no samples.
//
// One AudioContext for the whole visit, created only on the client's first click or key press (browsers require a
// gesture, and nothing should ever start making noise on its own). Everything goes through one master gain, so mute
// and volume act on all of it at once. The ambience is a single set of nodes, started on the mission screen and
// stopped when it is left: it can never be running twice.
//
// The sound language: the archive is low and slow (a damp drone, air moving through stacks, wood settling far off);
// the agent is small and dry (soft footsteps, a tick when it reads); the Redactor's acts are physical (a shelf
// scraped, stone groaning as the corridor turns, a breath snatching something out of hands); the Solvability Guard is
// an impartial two-tone denial, dry and flat, unlike anything the archive makes. Long silences are deliberate.
//
// Jitter uses its own small generator, never Math.random (the app's seeds must not depend on it, and tests check that).

export type Cue = 'shove' | 'heartbeat' | 'whisper' | 'chapter' | 'footstep' | 'inspect' | 'arm' | 'confirm' | 'shuffle' | 'corridor' | 'take' | 'refused' | 'discovery' | 'voice' | 'escape' | 'failure'

interface Engine {
  ctx: AudioContext
  master: GainNode
  noise: AudioBuffer
  ambience: { stop: () => void } | null
}

let engine: Engine | null = null
let muted = false
let volume = 0.45
let lastStep = 0
let seed = 0x2f6e2b1
const stats = { contexts: 0, ambienceStarts: 0, ambienceStops: 0, cues: [] as Cue[] }

/** For tests: how many contexts were made, ambience starts and stops, and the cues played (most recent last). */
export function soundStats() {
  return { contexts: stats.contexts, ambienceStarts: stats.ambienceStarts, ambienceStops: stats.ambienceStops, ambienceRunning: engine?.ambience != null, cues: [...stats.cues], muted, volume, state: engine?.ctx.state ?? 'none' }
}

const jitter = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}
const level = () => (muted ? 0 : Math.pow(volume, 1.6) * 0.9)

/** Creates the audio context, once, on the first user gesture. Safe to call often. */
export function unlockSound(): void {
  if (engine) {
    if (engine.ctx.state === 'suspended') void engine.ctx.resume()
    return
  }
  const Ctor: typeof AudioContext | undefined = typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
  if (!Ctor) return
  const ctx = new Ctor()
  stats.contexts += 1
  const master = ctx.createGain()
  master.gain.value = level()
  master.connect(ctx.destination)
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = jitter() * 2 - 1
  engine = { ctx, master, noise, ambience: null }
}

export function setSound(prefs: { readonly muted: boolean; readonly volume: number }): void {
  muted = prefs.muted
  volume = Math.min(1, Math.max(0, prefs.volume))
  if (engine) engine.master.gain.setTargetAtTime(level(), engine.ctx.currentTime, 0.05)
}

const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}
function tone(e: Engine, type: OscillatorType, f0: number, f1: number, t: number, dur: number, peak: number, attack = 0.01, filter?: number) {
  const o = e.ctx.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur)
  const g = e.ctx.createGain()
  env(g, t, peak, attack, dur)
  if (filter) {
    const f = e.ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = filter
    o.connect(f).connect(g)
  } else o.connect(g)
  g.connect(e.master)
  o.start(t)
  o.stop(t + attack + dur + 0.05)
}
function burst(e: Engine, type: BiquadFilterType, f0: number, f1: number, q: number, t: number, dur: number, peak: number, attack = 0.005) {
  const s = e.ctx.createBufferSource()
  s.buffer = e.noise
  s.loop = true
  const f = e.ctx.createBiquadFilter()
  f.type = type
  f.Q.value = q
  f.frequency.setValueAtTime(f0, t)
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur)
  const g = e.ctx.createGain()
  env(g, t, peak, attack, dur)
  s.connect(f).connect(g).connect(e.master)
  s.start(t, jitter() * 1.5)
  s.stop(t + attack + dur + 0.05)
}

/** Plays one cue (nothing before the first gesture, nothing while muted). Footsteps are thinned out. */
export function playCue(cue: Cue): void {
  const e = engine
  if (!e || muted || e.ctx.state !== 'running') return
  const t = e.ctx.currentTime + 0.01
  if (cue === 'footstep') {
    const now = performance.now()
    if (now - lastStep < 230) return
    lastStep = now
  }
  stats.cues.push(cue)
  if (stats.cues.length > 60) stats.cues.shift()
  switch (cue) {
    case 'footstep':
      burst(e, 'bandpass', 700 + jitter() * 300, 500, 2.5, t, 0.06, 0.05)
      tone(e, 'sine', 90, 60, t, 0.05, 0.03)
      break
    case 'inspect':
      tone(e, 'sine', 1250, 900, t, 0.07, 0.05)
      tone(e, 'sine', 1870, 1400, t + 0.06, 0.06, 0.025)
      break
    case 'arm':
      tone(e, 'triangle', 220, 210, t, 0.12, 0.05, 0.01, 900)
      break
    case 'confirm':
      tone(e, 'sine', 110, 55, t, 0.5, 0.12, 0.01)
      burst(e, 'lowpass', 400, 120, 0.7, t, 0.4, 0.05)
      break
    case 'shuffle':
      // Wood dragged across wood, then set down.
      burst(e, 'bandpass', 380, 1500, 3, t, 0.55, 0.16, 0.05)
      burst(e, 'bandpass', 1100, 600, 5, t + 0.12, 0.35, 0.06, 0.03)
      tone(e, 'sine', 140, 70, t + 0.6, 0.25, 0.16)
      break
    case 'corridor':
      // Stone grinding as the wing turns: a low groan, a rumble, a sub-bass thud as it locks.
      tone(e, 'sawtooth', 72, 44, t, 1.6, 0.12, 0.25, 260)
      tone(e, 'sawtooth', 75, 46, t + 0.05, 1.6, 0.08, 0.3, 200)
      burst(e, 'lowpass', 220, 90, 0.8, t, 1.7, 0.18, 0.2)
      tone(e, 'sine', 48, 30, t + 1.5, 0.9, 0.3, 0.005)
      break
    case 'shove':
      // A blow with nothing behind it: a rush of air, a crack and a low thud.
      burst(e, 'bandpass', 3200, 400, 1.2, t, 0.28, 0.14, 0.02)
      tone(e, 'square', 180, 40, t + 0.06, 0.22, 0.14, 0.003, 600)
      tone(e, 'sine', 60, 36, t + 0.08, 0.5, 0.22, 0.004)
      break
    case 'heartbeat':
      tone(e, 'sine', 62, 48, t, 0.16, 0.2, 0.004)
      tone(e, 'sine', 58, 44, t + 0.22, 0.2, 0.14, 0.004)
      break
    case 'whisper':
      burst(e, 'bandpass', 2400 + jitter() * 1200, 1800, 5, t, 1.4, 0.05, 0.5)
      burst(e, 'bandpass', 3100, 2000, 6, t + 0.35, 1.0, 0.035, 0.4)
      break
    case 'chapter':
      tone(e, 'sine', 98, 96, t, 3.2, 0.1, 0.6)
      tone(e, 'sine', 147, 145, t + 0.05, 3.0, 0.06, 0.7)
      tone(e, 'sine', 196, 194, t + 0.1, 2.8, 0.04, 0.8)
      break
    case 'take':
      // A breath drawn in, and something snatched away.
      burst(e, 'highpass', 2500, 5200, 0.8, t, 0.32, 0.09, 0.25)
      tone(e, 'sine', 900, 180, t + 0.3, 0.3, 0.1, 0.005)
      burst(e, 'bandpass', 900, 300, 4, t + 0.3, 0.18, 0.06)
      break
    case 'refused':
      // The Guard: impartial, dry, flat. Two tones, nothing else.
      tone(e, 'square', 330, 330, t, 0.12, 0.05, 0.004, 1600)
      tone(e, 'square', 247, 247, t + 0.16, 0.16, 0.05, 0.004, 1600)
      break
    case 'discovery':
      for (const [i, f] of [660, 990, 1320].entries()) tone(e, 'sine', f, f * 0.998, t + i * 0.09, 1.8, 0.06 / (i + 1), 0.01)
      break
    case 'voice':
      tone(e, 'sine', 196, 194, t, 2.2, 0.07, 0.4)
      tone(e, 'sine', 293, 291, t + 0.1, 2.0, 0.04, 0.5)
      burst(e, 'bandpass', 600, 300, 6, t, 1.8, 0.03, 0.6)
      break
    case 'escape':
      // The record leaves: a long open chord rising out of the dark, and the air rushing in.
      for (const f of [110, 165, 220, 330]) tone(e, 'sawtooth', f, f * 1.5, t, 3.2, 0.035, 0.8, 900)
      burst(e, 'lowpass', 300, 2400, 0.7, t + 0.4, 3, 0.08, 1)
      break
    case 'failure':
      tone(e, 'sine', 320, 55, t, 2.6, 0.12, 0.05)
      tone(e, 'triangle', 160, 40, t + 0.1, 2.6, 0.06, 0.05, 500)
      burst(e, 'lowpass', 500, 80, 0.7, t, 2.4, 0.07, 0.3)
      break
  }
}

/** The archive breathing: a damp drone, air in the stacks, wood settling far off, with long silences. Once only. */
export function startAmbience(): void {
  const e = engine
  if (!e || e.ambience) return
  stats.ambienceStarts += 1
  const { ctx } = e
  const out = ctx.createGain()
  out.gain.value = 0.0001
  out.gain.setTargetAtTime(1, ctx.currentTime, 2)
  out.connect(e.master)
  // Air: filtered noise, its colour drifting slowly.
  const air = ctx.createBufferSource()
  air.buffer = e.noise
  air.loop = true
  const airF = ctx.createBiquadFilter()
  airF.type = 'bandpass'
  airF.frequency.value = 320
  airF.Q.value = 0.6
  const airG = ctx.createGain()
  airG.gain.value = 0.05
  const lfo = ctx.createOscillator()
  lfo.frequency.value = 0.05
  const lfoG = ctx.createGain()
  lfoG.gain.value = 140
  lfo.connect(lfoG).connect(airF.frequency)
  air.connect(airF).connect(airG).connect(out)
  // The drone: two low tones a few cents apart, beating slowly, breathing in and out.
  const drones = [55, 55.4, 82.6].map((f) => {
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.value = f
    return o
  })
  const droneG = ctx.createGain()
  droneG.gain.value = 0.06
  const breath = ctx.createOscillator()
  breath.frequency.value = 0.07
  const breathG = ctx.createGain()
  breathG.gain.value = 0.03
  breath.connect(breathG).connect(droneG.gain)
  for (const o of drones) o.connect(droneG)
  droneG.connect(out)
  const sources = [air, lfo, breath, ...drones]
  for (const s of sources) s.start()
  // Wood settling, far off, every so often; sometimes nothing for a long while.
  let timer: number | null = null
  const creak = () => {
    const now = ctx.currentTime + 0.05
    if (!muted && jitter() < 0.7) {
      const f = 180 + jitter() * 120
      const o = ctx.createOscillator()
      o.type = 'sawtooth'
      o.frequency.setValueAtTime(f, now)
      o.frequency.linearRampToValueAtTime(f * (0.85 + jitter() * 0.3), now + 0.6)
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 700
      bp.Q.value = 9
      const g = ctx.createGain()
      env(g, now, 0.025, 0.15, 0.5)
      o.connect(bp).connect(g).connect(out)
      o.start(now)
      o.stop(now + 0.8)
    }
    timer = window.setTimeout(creak, 7000 + jitter() * 11000)
  }
  timer = window.setTimeout(creak, 4000)
  e.ambience = {
    stop: () => {
      if (timer !== null) window.clearTimeout(timer)
      out.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.3)
      for (const s of sources) s.stop(ctx.currentTime + 1.5)
      window.setTimeout(() => out.disconnect(), 1700)
    },
  }
}

export function stopAmbience(): void {
  if (!engine?.ambience) return
  engine.ambience.stop()
  engine.ambience = null
  stats.ambienceStops += 1
}

// For the browser checks: the same numbers, read from the page (no effect on sound).
if (typeof window !== 'undefined') (window as unknown as { __hbSound?: typeof soundStats }).__hbSound = soundStats
