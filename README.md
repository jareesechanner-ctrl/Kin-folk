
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
berserkers, wizards and cavalry have no mask, so the grey clan-neutral cloth they are drawn in is recoloured instead
(the sprite's own shading is kept). Armies: spear levy and armoured warriors use the villager spearman, archers the
hooded archer, axe raiders the berserker, mounted riders the armoured lancer from the cavalry sheet.

Walls: timber palisades and the gatehouse come from the grassless modular walls sheet; stone walls from the
border-defences sheet with its grass plate erased. Walls being built show the trench and scaffold frames from the
construction sheet; destroyed stone fortifications show the breached tower from the ruins sheet, and any other
razed building its ruin. Roads are cobble decals cut from the roads sheet (grass and earth sides stripped), turned
and mirrored to join neighbouring roads, bridges and gates. Mountains carry loose boulders from the sparse highland
sheet; quarries and mines use its quarry pit and mine entrance. Sieges run the animated catapult, ram and ballista
rows; battles use the clash, arrow volley and blast rows of the battle effects sheet. Docks get a moored longship.

## Ambient life

Purely visual and deterministic (`src/engine/ambient.ts`), drawn in tile depth order:
- about one forest tile in seven has a stag, boar, wolf or bear (bears hibernate in winter; a few wolves roam hills);
- sheep and cows graze open grass beside finished farms;
- hand carts and ox wagons loop each connected network of finished roads and bridges;
- longships sail on about one lake or river tile in twenty, except in winter when the water freezes.

## Forest regrowth

`src/sim/forest.ts`. Logging a forest tile leaves stumps (stage 1) instead of bare grass. Each year an untouched tile
grows a stage: saplings (2), then a young sparse grove (3, forest again and loggable), then a mature edge grove (4).
Natural forest shows a seeded mix of stages 3 and 4. A road through forest keeps one or two edge trees beside it.
A cottage or healer's hut on stumps or trees clears them into a little timber (4 for stumps, 8 for a grove) and the
tile never regrows; any other building on stumps also stops their regrowth.
