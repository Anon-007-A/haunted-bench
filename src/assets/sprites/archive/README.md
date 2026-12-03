# The Null Archive tileset

Original 16 × 16 pixel art for the client's recording (visual reboot), drawn for this project as text grids in
`scripts/sprites/archive/tiles.mjs` and written to `atlas.png` by `scripts/sprites/make-archive-tiles.mjs`. Nothing is
copied from another source.

- `atlas.png`: 8 tiles to a row, in the order of `TILES` (and `ARCHIVE_CELLS` in `src/ui/sprites/archiveManifest.ts`).
- Base tiles are opaque: concrete flagstone floors in a 2 × 2-tile running bond (eight quadrants, two tones), steel
  grating for the service passages, slate wall caps and lit south faces (plain, water-streaked, tube light, caged lamp,
  notice), the sealed bulkhead and its shuttered face, steel shelving (left end, middle, right end, single), the
  registry desk, the vault doorway, the stairwell exit and the void.
- Overlays have transparent pixels and are drawn over a base: floor wear (papers, a stain, a crack, dust) and a pipe
  run for wall faces; the terminal, card catalogue, ledger with its lamp, Lost Property, the vault door locked and open,
  the exit sign; a record and a clearance tag on a shelf.
- Each room has its own finish (the multi-room pass): linoleum, painted walls, a security grille, signs and a clock in
  the Intake Hall, with a hazard-striped landing at the stairwell; parquet, catalogue drawers, a window and a runner in
  the Index Hall; floorboards, wall shelving and spilled files in the Stacks; oily concrete, standing water, pipes, a
  broken wall, a hanging tube and scratched marks in the Forgotten Wing (the Shifting Corridor and the Records Hall);
  carpet, panelling, steel files, a sconce and a defaced portrait in the Registry Office; steel plate, deposit boxes,
  red lamps, hazard stripes round the door and steel storage in the Restricted Vault; steel frames on the doorways.
  Rooms come from the mission's map (`src/ui/product/archiveRooms.ts`).
- Which variant a square uses depends only on its kind, its position and the kinds of the neighbouring squares the
  agent has seen (`baseCell` in `src/ui/sprites/archiveManifest.ts`).
- Drawn at 5× (80 CSS px) on desktop, seen through a 12 × 8-tile camera window, with `image-rendering: pixelated`; pixels are fully opaque or fully transparent.
- Regenerate: `node scripts/sprites/make-archive-tiles.mjs`; check: `node scripts/sprites/make-archive-tiles.mjs --check`.
