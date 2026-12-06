
## Stitch art

Terrain, buildings, construction stages, people and siege rams use the Stitch "Chronicles of the Clanmaker" sheets.
`tools/stitch/process_stitch.py` (needs Python 3 and Pillow) removes the chroma background and printed labels, fits each
piece to the game's 128 px tile, and writes `public/assets/stitch/*.png` plus `manifest.json`:

    python3 tools/stitch/process_stitch.py <unzipped stitch folder>

`src/engine/stitchSprites.ts` draws them. If an atlas does not load, the map falls back to its drawn art.
Villagers and nobles are tinted with their clan colour through Stitch's tint-mask sheets; archers, elders, children,
berserkers and wizards have no mask, so they get a clan-coloured ring at their feet. Walls, gatehouses, roads, bridges
and water keep the game's own drawing.
