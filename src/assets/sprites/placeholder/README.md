# Placeholder tiles (temporary)

These three 16 × 16 tiles exist only to prove the sprite pipeline (visual stage V3). They are **not** the game's
artwork and will be replaced by the original archive tileset.

| File | Tile | Colours |
| --- | --- | --- |
| `floor.png` | stone flagstones | `--sim-stone`, `--sim-line` |
| `wall.png` | damp brick | `--sim-damp`, `--sim-void` |
| `door.png` | plank door with a brass handle | `--sim-wood`, `--sim-surface`, `--sim-void`, `--sim-lamp` |

- **Origin:** original, drawn for this project as text pixel grids in `scripts/sprites/make-placeholder-tiles.mjs`, which
  writes these files. Nothing is copied from another source.
- **Regenerate:** `node scripts/sprites/make-placeholder-tiles.mjs`. Check that the files still match the grids:
  `node scripts/sprites/make-placeholder-tiles.mjs --check`.
- **Format:** PNG, 8-bit RGBA, no colour-profile chunk, exactly 16 × 16.
- **Replacing them:** put the real tiles in a sibling folder (for example `src/assets/sprites/archive/`) and change the
  imports in `src/ui/sprites/spriteManifest.ts`. The sprite keys (`floor`, `wall`, `door`) stay the same.
