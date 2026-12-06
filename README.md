
## Stitch art

Buildings, construction stages, people, bridge decks, siege rams and terrain props (trees, felled logs, rock
outcrops, forest regrowth stages) use the Stitch "Chronicles of the Clanmaker" sheets. Flat ground (grass, hills,
marsh, snow, water) is never tiled with Stitch art: it stays the game's own seamless drawn ground with seeded speckles,
tufts, flowers and reeds. `tools/stitch/process_stitch.py` (needs Python 3 and Pillow) removes the chroma background
and printed labels, fits each piece to the game's 128 px tile, and writes `public/assets/stitch/*.png` plus
`manifest.json`:

    python3 tools/stitch/process_stitch.py <unzipped stitch folder>

`src/engine/stitchSprites.ts` draws them. If an atlas does not load, the map falls back to its drawn art.
Villagers and nobles are tinted with their clan colour through Stitch's tint-mask sheets; archers, elders, children,
berserkers and wizards have no mask, so they get a clan-coloured ring at their feet. Walls, palisades and gatehouses
come from the border-defences sheet (its grass plate is erased so the wall stands on the drawn ground); straight
pieces turn to follow the neighbouring wall, and corners use the corner pieces. Armies use the spear levy walk and
attack strip, and the archer and mounted lancer from the label-free unit sheet; sieges add the ram, a siege tower
and a trebuchet from the siege sheet. Roads keep the game's own drawing.

## Forest regrowth

`src/sim/forest.ts`. Logging a forest tile leaves stumps (stage 1) instead of bare grass. Each year an untouched tile
grows a stage: saplings (2), then a young sparse grove (3, forest again and loggable), then a mature edge grove (4).
Natural forest shows a seeded mix of stages 3 and 4. A road through forest keeps one or two edge trees beside it.
A cottage or healer's hut on stumps or trees clears them into a little timber (4 for stumps, 8 for a grove) and the
tile never regrows; any other building on stumps also stops their regrowth.
