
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
straight grassless stone-wall sheet, with the modular turret at corners. Walls being built show the trench and scaffold frames from the
construction sheet; destroyed stone fortifications show the breached tower from the ruins sheet, and any other
razed building its ruin. Roads are cobble decals cut from the roads sheet (grass and earth sides stripped), turned
and mirrored to join neighbouring roads, bridges and gates. Mountains use the peaks sheet (granite peaks,
snow-capped twin peaks in winter, iron-vein ridges on iron, the walkable pass sprite on passes); quarries and mines use
the shallow/deep mines sheet. Houses grow with their town (thatch hut, cottage, timber townhouse, stone manor) and the
clan seat becomes a great hall, then a stone castle. No building is drawn wider than one tile (1.2x for halls and
castles). Map markers: carved posts on borders with rival clans, the clan banner over outposts, a gold frame under
active battles and a war camp behind besiegers. Sieges run the animated catapult, ram and ballista
rows; battles use the clash, arrow volley and blast rows of the battle effects sheet. Docks get a moored longship.

## Town planning

`src/sim/cityPlan.ts`. Rings count tiles from the town centre along either axis:
- civic core (0-1): the clan seat on the centre, a paved plaza round it, temple and monument;
- inner ring (2-3): houses, workshops, markets, smithy, tavern, healer, granary, barracks; each must front a street;
- wall ring (4): walls, gatehouses and towers only; gatehouses stand where a main avenue meets the ring, and the wall
  grows out from them as one connected ring (only from spare timber);
- outer fields (5-8): farms on grassland or riverbanks, lumber camps by forest, mines and quarries, docks on water.

Towns are founded with the plaza and two main avenues; roads must join the street network. Town centres stay at least
12 tiles apart. Quarries and mines only go on mountains (with a face workers can reach) or rocky hills (hills holding
stone, iron or gold). Mountains are impassable except at the one or two passes world generation opens.

## Eras, growth and speed

Each clan earns its era (`src/sim/eras.ts`), shown in its panel: Settlement, then Town & Craft once a settlement is a
Village (quarries, mines, smithy, market, workshop, tavern, temple, gatehouses, stone walls), then Kingdom & Siege for
a Town with a smithy (monuments, the highest walls, cavalry, siege engines), then High & Arcane for a City with a temple
or monument (no extra buildings yet).

People are only born into households: births and new towns need safe food stores and a seasonal surplus (or a year of
food laid by) (`src/sim/growth.ts`). Speeds: Pause, Slow Burn (1 year per 15 minutes), Steady (2 minutes), Brisk
(15 seconds), Rush (about 1.5 seconds); the clock catches up on real time, so slow frames do not slow the year.

Villagers keep an eight-day round (`src/sim/errands.ts`): five days at work, a day's errand in town (market, temple,
tavern or the plaza), two at home; children and elders spend most days at home with visits to the plaza. Commuters keep
to the streets (open ground costs them 2.5x), so traffic runs home, work and town along the avenues; builders, miners
and clearers go straight to their site.

Armies draw in formation (`src/engine/formations.ts`): a two-rank phalanx for infantry, a staggered arc for archers, a
V-wedge for cavalry, loosening into duels on contact.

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
