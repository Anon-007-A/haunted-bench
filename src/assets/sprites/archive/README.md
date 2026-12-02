# The Null Archive tileset

Original 16 × 16 pixel art for the client's recording (visual reboot), drawn for this project as text grids in
`scripts/sprites/archive/tiles.mjs` and written to `atlas.png` by `scripts/sprites/make-archive-tiles.mjs`. Nothing is
copied from another source.

- `atlas.png`: 8 tiles to a row, in the order of `TILES` (and `ARCHIVE_CELLS` in `src/ui/sprites/archiveManifest.ts`).
- Base tiles (floor, walls, shelving, desk, vault doorway, stairwell exit, void) are opaque. Overlays (the terminal,
  card catalogue, ledger, Lost Property, the vault door locked and open, the exit sign, a record and a clearance tag
  on a shelf) have transparent pixels and are drawn over a base.
- Drawn at 3× (48 CSS px) on desktop, with `image-rendering: pixelated`; pixels are fully opaque or fully transparent.
- Regenerate: `node scripts/sprites/make-archive-tiles.mjs`; check: `node scripts/sprites/make-archive-tiles.mjs --check`.
