# The Null Archive's art

Original pixel art drawn by code for this project in `scripts/sprites/archive/world.mjs` and written by
`scripts/sprites/make-archive-world.mjs`. Nothing is traced or taken from elsewhere. Textures use a fixed hash, never
`Math.random`, so the files rebuild byte for byte.

- `ground.png`: 40 × 40 cells, 12 to a row. Floors for each room, the walkway and the stair, gratings and the sealed
  corridor, wall caps (by which edges meet open ground) and wall faces (by room and feature).
- `objects.png`: 40 × 64 cells, 12 to a row. Things that stand up out of the floor: the Stacks' tall shelving (by half,
  end and variant), shelf slots, drawers, desks, boxes, cages, machinery, pillars, racks, the plinth, the outer doors,
  the five slices of the vault door (shut and open), the props and the two items. Each stands on the bottom 40 pixels
  and may rise 24 pixels into the square above, so the scene can sort them by row.
- `redactor.png`: four 48 × 80 frames of the Redactor: still, shifting, leaning toward you, torn.
- `src/ui/sprites/archiveWorldCells.ts` is generated alongside: the cell names in sheet order.

The scene shows them at 2× on desktop (80px squares) and 1× on phones (40px), the same pixel density as the courier.
Which cell draws which square is decided in `src/ui/sprites/archiveWorld.ts` from the agent view and the fixed map only.

- Regenerate: `node scripts/sprites/make-archive-world.mjs`; check: `node scripts/sprites/make-archive-world.mjs --check`.

`atlas.png` (16 × 16 tiles, `scripts/sprites/archive/tiles.mjs`, `src/ui/sprites/archiveManifest.ts`) is the previous
20 × 14 archive's tileset. The scene no longer uses it; it is kept until its removal is confirmed.
