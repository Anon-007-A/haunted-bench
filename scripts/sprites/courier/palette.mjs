// The Hooded Archive Courier's colours (visual stage V4). One letter per colour, used by the pixel grids in frames.mjs.
// The body colours are the V1 simulation palette (src/styles/palette.css) plus the few shades a figure needs; each is
// documented. The accents are the five saved appearance colours, exactly as palette.css defines them (--hb-agent-*),
// each with one darker shade for its shadowed side. A unit test checks the accents against palette.css.

/** Body colours: the same on every courier, whatever its appearance. */
export const BODY = {
  o: '#090b0b', // the outline: near-black, so the figure separates from the stone floor
  K: '#010202', // the face inside the hood: a void, no features
  H: '#5a6e61', // the hood and cape's lit rim, on the lantern side
  h: '#2c3730', // the hood and cape, damp dark green
  g: '#1d2520', // the hood and cape in shadow
  r: '#36433b', // the hood and cape's dim back-rim, on the far side (so that side does not vanish into the dark)
  C: '#46524c', // the coat's lit rim, on the lantern side
  c: '#262e2b', // the coat, charcoal lifted toward green (lighter than the V4a coat, apart from the floor)
  d: '#181d1b', // the coat in shadow, its folds and the waist sash
  e: '#303935', // the coat's dim back-rim
  u: '#4a4436', // the worn under-layer showing where the coat splits
  s: '#22272a', // trousers
  S: '#30373a', // trousers, lit side
  b: '#0e1012', // boots
  B: '#2e3437', // the boots' toe caps, catching the light
  n: '#121416', // gloves
  t: '#6b5034', // the leather strap and satchel
  T: '#47352a', // the leather in shadow
  l: '#75593b', // the satchel's flap, lit
  k: '#9c7b3c', // the satchel's brass clasp
  p: '#c9bea0', // the paper file tag
  P: '#8f856c', // the tag's string and the writing on it
  L: '#4a4030', // the lantern's cage, cap and base: dark iron
  R: '#6e624c', // the lantern's ring
  F: '#d9a54e', // --sim-lamp  the lantern's glass, glowing
  W: '#fff2c4', // the lantern's flame: the brightest pixel on the courier, always
}

/** The accent for each saved appearance colour: A is the colour itself, a its shadowed side. */
export const ACCENTS = {
  paper: { A: '#d8ceb2', a: '#a39a80' },
  brass: { A: '#b08a45', a: '#7d6230' },
  verdigris: { A: '#4f8f86', a: '#35635d' },
  slate: { A: '#7f909c', a: '#56636c' },
  rust: { A: '#a35a3a', a: '#723e28' },
}

/** The neutral courier (appearance unknown): the accent pixels take the coat's own colours, so no colour is claimed. */
export const NEUTRAL = { A: BODY.c, a: BODY.d }

/** The insignia: a tarnished brass-grey pin, always on the plain cape. Darker than the paper file tag, so the pin stays
 *  secondary and the tag is the only pale mark on the chest; 3.38:1 against the cape (at least 3:1 is required). */
export const INSIGNIA_COLOUR = '#8f856c'
