# The Hooded Archive Courier (sprite sheets)

The client's agent as it appears inside the simulation (visual stage V4). Original artwork, drawn for this project as
text pixel grids in `scripts/sprites/courier/` and written to these files by
`scripts/sprites/make-courier-sprites.mjs`. Nothing is copied from another source.

**Status:** V4a style frame only (south, idle). Every other cell of the sheets is transparent until it is drawn.

## Layers

The browser stacks two sheets in the same box: one body, then one insignia.

| File | What it is |
| --- | --- |
| `body-paper.png`, `body-brass.png`, `body-verdigris.png`, `body-slate.png`, `body-rust.png` | The figure, with that saved appearance colour as thin dyed trim (cape edge, coat front edges, cuffs, hem) |
| `body-neutral.png` | The figure with no accent: used when a run's appearance is unknown (a restored run) |
| `insignia-circle.png`, `insignia-square.png`, `insignia-diamond.png`, `insignia-triangle.png` | The saved symbol alone, as a small pin on the shoulder cape; transparent everywhere else |

All six bodies have exactly the same silhouette (the same opaque pixels); they differ only in the accent pixels.
The neutral courier has no insignia.

## Sheet layout

- 160 × 192 pixels: 5 columns by 4 rows of 32 × 48 frames.
- Rows: 0 south (facing the viewer), 1 north, 2 east, 3 west (west is east mirrored).
- Columns: 0 idle, 1–4 walk.
- The figure stands on the bottom of its frame, centred: on a 32-pixel archive tile it is one tile wide and its hood
  rises half a tile above.
- Pixels are fully opaque or fully transparent. PNG, 8-bit RGBA, no colour-profile chunk.

## Regenerate or check

- Regenerate: `node scripts/sprites/make-courier-sprites.mjs`
- Check that the files still match the grids: `node scripts/sprites/make-courier-sprites.mjs --check`

Hand-drawn replacements may be dropped in, as long as they keep this layout, the identical silhouette across the six
bodies, and the opaque-or-transparent rule (the unit tests in `src/ui/sprites/courierArt.test.ts` check all three).
