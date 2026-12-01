// The Hooded Archive Courier's frames (visual stage V4), as pixel grids: one letter per pixel (palette.mjs), '.' is
// transparent, A and a are the appearance accent. Original artwork, drawn for this project.
//
// The sheet: 5 columns by 4 rows of 32 × 48 frames (160 × 192 pixels).
//   rows:    0 south (facing the viewer), 1 north, 2 east, 3 west (west will be east mirrored by the generator)
//   columns: 0 idle, 1-4 walk
// V4a draws only the style frame, south idle (row 0, column 0). Every other cell of the sheet stays transparent until
// it is drawn and approved.
export const FRAME_WIDTH = 32
export const FRAME_HEIGHT = 48
export const SHEET_COLUMNS = 5
export const SHEET_ROWS = 4
export const FACING_ROWS = { south: 0, north: 1, east: 2, west: 3 }

// South, idle. A tall, adult figure (about 6.5 heads) standing on the bottom of the frame, centred. Drawn on a 32-pixel
// archive tile it is one tile wide and its hood rises half a tile above. Layers, outside in: a stiff forward-leaning hood
// over a black void; a shoulder cape with a dyed edge; a long coat, sashed at the waist and split below it over a worn
// under-layer, with dyed front edges, cuffs and hem; trousers and boots. Equipment: a strap across the chest with a
// paper file tag, a satchel on the hip, and a caged lantern hanging from the hand on its ring.
// Light: the lantern is low on the viewer's left, so that side of the hood, cape and coat carries a lit rim; the far
// side has a dim back-rim, and a near-black outline separates the figure from the stone floor.
const SOUTH_IDLE = [
  //01234567890123456789012345678901
  '................................', //  0
  '..................oo............', //  1 the hood's stiff peak, leaning forward
  '.................oHo............', //  2
  '................oHro............', //  3
  '...............oHhro............', //  4
  '..............oHhhro............', //  5
  '.............oHhhhro............', //  6
  '............oHhhhhgro...........', //  7
  '...........oHhhhhhhgro..........', //  8
  '...........oHhKKKKKhro..........', //  9 the face: a void, no features
  '...........oHhKKKKKKro..........', // 10
  '...........oHKKKKKKKro..........', // 11
  '...........oHKKKKKKKro..........', // 12
  '...........oHhKKKKKhro..........', // 13
  '...........oHhhKKKhhro..........', // 14
  '.........oHhhhhhhhhhhhgro.......', // 15 the shoulder cape; the pin sits on it at (18, 16)
  '.......oHhtThhhhhhhhhhhgro......', // 16 the strap, over the right shoulder
  '......oHhhhtThhhhhhhhhhhgro.....', // 17
  '......oHhhhtThhhhhhhhhhhgro.....', // 18
  '......oHhhhhtThhhhhhhhhhgro.....', // 19
  '......oHhhhhhtThhhhhhhhhgro.....', // 20
  '......oHhhhhhhtThhhhhhhhgro.....', // 21
  '......oaAAAAAAtTAAAAAAAAAao.....', // 22 the cape's dyed edge (accent)
  '......oCcdoCccctTcccccdodeo.....', // 23
  '......oCcdoCcccPtTccccdodeo.....', // 24
  '......oCcdoCcppptTccccdodeo.....', // 25 the paper file tag, tied to the strap
  '......oCcdoCcpPpctTcccdodeo.....', // 26
  '......oCcdoCcpppcctTccdodeo.....', // 27
  '......oCcdoddddddddtTddodeo.....', // 28 the waist sash
  '......oAAaoCccccccctTcdoAAo.....', // 29 cuffs (accent)
  '.......nn.oCcccccccctTdnn.......', // 30
  '.......nn.oCccAuuuottttto.......', // 31 the satchel on the hip, flap and brass clasp; the skirt splits over the under-layer
  '.....RR...oCccAuuuolllllo.......', // 32
  '....LLL...oCccAuuuotlklto.......', // 33 the lantern on its ring: cap, caged glass, base
  '...LLLLL..oCccAuuuoTTTTTo.......', // 34
  '...LFWFL..oCccAuuuottttto.......', // 35
  '...LFWFL.oCcccAuuuooooooo.......', // 36
  '...LFFFL.oCcccAuuuAcccceo.......', // 37
  '...LLLLL.oCcccAuuuAcccceo.......', // 38
  '....LLL..oCcccAuuuAcccceo.......', // 39
  '.........oaAAAAuuuAAAAAao.......', // 40 the coat's hem (accent)
  '...........oSsso.oSsso..........', // 41 legs
  '...........oSsso.oSsso..........', // 42
  '...........obbbo.obbbo..........', // 43
  '..........obBbbo.obBbbo.........', // 44 boots
  '..........obbbbo.obbbbo.........', // 45
  '..........oooooo.oooooo.........', // 46
  '................................', // 47
]

/** The frames drawn so far: where each sits on the sheet, and where its insignia goes (top-left, in frame pixels). */
export const FRAMES = [{ facing: 'south', pose: 'idle', frame: 0, column: 0, row: FACING_ROWS.south, grid: SOUTH_IDLE, insignia: { x: 18, y: 16 } }]
