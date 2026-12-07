#!/usr/bin/env python3
"""Turn the Stitch "Chronicles of the Clanmaker" sheets into game-ready sprite atlases.

Usage:
    python3 tools/stitch/process_stitch.py <unzipped stitch folder> [--preview]

For every sheet listed in SHEETS this script
  1. removes the chroma background (green or magenta) by flood-filling from each
     cell's border, so greens and pinks inside the art are kept,
  2. drops printed labels (opaque islands that sit below the main sprite),
  3. scales each frame to the game's tile size and records its anchor point,
  4. writes public/assets/stitch/<sheet>.png plus public/assets/stitch/manifest.json.

Tiles and buildings are anchored on their ground diamond: the diamond's left/right
corners land on the game's tile corners (128 px wide, centre 96 px down the cell).
People are anchored at their feet. Tint masks reuse the crop of the matching neutral
frame, so a mask lines up with its sprite.
Only Pillow is needed.
"""
import json
import os
import sys
from collections import deque

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_IMG = os.path.join(ROOT, 'public', 'assets', 'stitch')
OUT_MANIFEST = os.path.join(OUT_IMG, 'manifest.json')

CHAR_COLS = ['idle', 'walk1', 'walk2', 'work', 'back', 'garment']

# kind: char = person frames (anchor at feet), iso = ground-diamond art, prop = free-standing object
# Not shipped (still in the Stitch zip): base terrain tiles and roads (the ground is drawn so it stays seamless),
# map markers, elemental effects, advanced/modern buildings and the cinematic siege mock-up.
SHEETS = [
    dict(src='villager_6x3_sprite_sheet_clan_neutral', id='villager', kind='char', key='magenta',
         cols=6, rows=3, names=['farmer', 'smith', 'spearman'], height=72),
    dict(src='villager_6x3_clan_tint_mask_pass', id='villager_mask', kind='mask', key='magenta',
         cols=6, rows=3, mask_of='villager'),
    dict(src='archers_elders_children_6x3_sprite_sheet_clan_neutral', id='folk', kind='char', key='magenta',
         cols=6, rows=3, names=['archer', 'elder', 'child'], height=72),
    dict(src='king_queen_women_6x3_sprite_sheet_clan_neutral', id='nobles', kind='char', key='magenta',
         cols=6, rows=3, names=['king', 'queen', 'woman'], height=72),
    dict(src='king_queen_women_6x3_clan_tint_mask_pass', id='nobles_mask', kind='mask', key='magenta',
         cols=6, rows=3, mask_of='nobles'),
    dict(src='giants_berserkers_wizards_6x3_clan_neutral', id='warband', kind='char', key='magenta',
         cols=6, rows=3, names=['giant', 'berserker', 'wizard'], height=80),
    dict(src='all_current_buildings_chroma_key', id='buildings', kind='iso', key='green', cols=3, rows=3,
         names=['cottage', 'clan_hall', 'granary', 'lumber_camp', 'forge', 'market', 'healer', 'barracks', 'tavern']),
    dict(src='civic_monument_buildings_chroma_key', id='civic', kind='iso', key='green', cols=3, rows=3,
         names=['quarry', 'crystal_mine', 'chapel', 'tower_a', 'lighthouse', 'obelisk_a', 'tower_b',
                'lighthouse_dock', 'obelisk_b']),
    dict(src='building_construction_stages_chroma_key', id='construction', kind='iso', key='green', cols=2, rows=2,
         names=['foundation', 'framing', 'finishing', 'complete']),
    dict(src='farm_river_fishing_watermill_chroma_key', id='rural', kind='iso', key='green', cols=2, rows=2,
         names=['wheat_farm', 'fishing_dock', 'watermill', 'orchard']),
    dict(src='livestock_supply_carts_cavalry_chroma_key', id='livestock', kind='iso', key='green', cols=2, rows=2,
         names=['wagon', 'pasture', 'rider', 'mule']),
    # Bridge decks only: the wooden span is cut out of the bridge pieces so it sits on the game's own water
    dict(src='isometric_roads_bridges_chroma_key', id='bridges', kind='iso', key='green', cols=3, rows=3, squash=0.87,
         names=[None] * 6 + ['deck_a', 'deck_b'], filter='wood'),
    # Road decals: grass, earth sides and plate outline are stripped so only the dirt or cobble path is left
    dict(src='isometric_roads_bridges_chroma_key', id='roads', kind='iso', key='green', cols=3, rows=3, squash=0.87,
         names=['dirt_straight', 'dirt_corner', 'dirt_cross', 'cobble_straight', 'cobble_corner', 'cobble_t',
                None, None, None], filter='decal'),
    # Seamless sheet: only the bottom row (props without a ground plate) is used; the ground stays drawn
    dict(src='seamless_borderless_terrain_props_chroma_key', id='props', kind='prop', key='magenta', cols=3, rows=3,
         names=[None] * 6 + ['tree_cluster', 'logs_stumps', 'ore_outcrop'],
         widths={'tree_cluster': 118, 'logs_stumps': 84, 'ore_outcrop': 78}),
    dict(src='siege_weapons_chroma_key', id='siege', kind='prop', key='green', cols=2, rows=2,
         names=['ram', 'trebuchet', 'siege_tower', 'ballista'], width=96),
    # Border defences: the grass plate under each piece is erased after it is used to find the tile anchor
    dict(src='border_defenses_walls_chroma_key', id='walls', kind='iso', key='green', cols=3, rows=2, filter='plate',
         names=['palisade', 'palisade_corner', 'stone', 'stone_corner', 'gate_r', 'gate_c']),
    # Spear levy walk and attack strip (row 1 walk cycle, row 2 attack and guard stance)
    dict(src='spear_levy_walk_attack_sprite_strip', id='levy', kind='unit', key='green', cols=4, rows=2, height=74,
         names=['walk1', 'walk2', 'walk3', 'walk4', 'attack1', 'attack2', 'attack3', 'idle']),
    # Single-pose unit sheet: the archer and the mounted lancer are used for armies
    dict(src='units_label_free', id='units', kind='unit', key='green', cols=3, rows=2, height=70,
         names=['farmer', 'smith', 'healer', 'spearman', 'archer', 'rider']),
    # Sparse highland: four loose boulders for mountain tiles, then quarry pit, mine entrance, flooded old quarry
    dict(src='sparse_highland_rocks_quarry_mine_stages_chroma_key', id='rocks', kind='prop', key='magenta',
         boxes={'boulder_a': (20, 60, 252, 300), 'boulder_b': (250, 40, 492, 256),
                'boulder_c': (36, 300, 226, 448), 'boulder_d': (280, 262, 496, 452)},
         widths={'boulder_a': 46, 'boulder_b': 46, 'boulder_c': 34, 'boulder_d': 42}),
    dict(src='sparse_highland_rocks_quarry_mine_stages_chroma_key', id='pits', kind='iso', key='magenta',
         boxes={'quarry': (512, 4, 1020, 504), 'mine': (2, 512, 510, 1016), 'flooded': (512, 516, 1022, 1020)},
         base=True),
    # Ruined and burned buildings: shown when a building is breached or burned
    dict(src='ruined_burned_buildings_chroma_key', id='ruins', kind='iso', key='green', cols=3, rows=3,
         names=['burned_cottage', 'ruin_house_a', 'ruin_house_b', 'ruin_tower', 'ruin_house_c', 'ruin_arch',
                'ruin_tower_banner', 'ruin_house_d', 'ruin_arch_b']),
    # Longships (bottom row of the carts sheet) used as fishing boats beside docks
    dict(src='carts_ox_wagons_war_longship_animated', id='boats', kind='prop', key='magenta',
         boxes={'skiff_a': (15, 368, 216, 568), 'skiff_b': (621, 368, 822, 568)},
         widths={'skiff_a': 70, 'skiff_b': 70}),
    # Cavalry: armoured lancer (row 1), scout (row 2), pack horse (row 3); clan colour comes from the grey cloth
    dict(src='cavalry_pack_horse_6x3_animated_clan_neutral', id='cavalry', kind='unit', key='magenta', cols=6, rows=3,
         height=84, names=[f'{n}{i}' for n in ('knight', 'scout', 'pack') for i in range(1, 7)]),
    # Grassless modular walls (no plate to strip). Footprint anchor: the centre of the piece's ground diamond.
    dict(src='modular_grassless_walls_gatehouses_chroma_key', id='walls2', kind='prop', key='magenta', cols=3, rows=2,
         names=['palisade_r', 'palisade_c', 'palisade_corner', 'stone_v', 'stone_v_turret', 'gatehouse'],
         footprint=True, ref=('palisade_r', 66)),
    # Animated siege engines: catapult, battering ram, ballista (6 frames each)
    dict(src='siege_engines_6x3_animated_catapult_ram_ballista', id='siege6', kind='prop', key='magenta', cols=6, rows=3,
         names=[f'{n}{i}' for n in ('catapult', 'ram', 'ballista') for i in range(1, 7)], ref=('ram1', 64)),
    # Battle effects: sword clash + dust ring, arrow volley + impact, fireball / boulder explosion (6 frames each)
    dict(src='battle_clash_impact_vfx_6x3_animated', id='vfx', kind='prop', key='magenta', cols=6, rows=3,
         names=[f'{n}{i}' for n in ('clash', 'arrows', 'blast') for i in range(1, 7)], ref=('blast3', 56),
         center=True),
    # Unclipped mines sheet: the quarry pit with tools (top right)
    dict(src='clean_unclipped_shallow_deep_mines_chroma_key', id='mines', kind='iso', key='magenta',
         boxes={'quarry': (512, 4, 1020, 504)}, base=True),
    # Mountain peaks: granite peak, snow-capped twin peaks, iron-vein ridge, walkable pass. One tile wide.
    dict(src='mountain_peaks_ridges_chroma_key', id='peaks', kind='prop', key='magenta', cols=2, rows=2,
         names=['granite_peak', 'snow_peaks', 'iron_ridge', 'pass'], footprint=True, width=128),
    # Multi-tile mountain massifs (one sprite spans a 2x2 or 3x3 block) and the same mountains carved by a quarry
    # or a deep mine. Stored three tiles wide; 2x2 massifs are drawn smaller.
    dict(src='multi_tile_mountains_integrated_quarry_mine_variants_chroma_key', id='massifs', kind='prop', key='magenta',
         cols=2, rows=2, names=['granite_massif', 'granite_quarry', 'iron_massif', 'iron_mine'], footprint=True, width=384),
    # Mythic beasts and companions: dragon, dire wolf, owl on a perch, gryphon (single poses, stored at 2x)
    dict(src='mythic_beasts_companions_chroma_key', id='mythic', kind='unit', key='green', cols=2, rows=2,
         height=150, names=['dragon', 'direwolf', 'owl', 'gryphon']),
    # Era 4 works: steel mill, clocktower town hall, observatory / train station, conservatory, dam /
    # factory, hospital, crane shipyard
    dict(src='advanced_modern_era_buildings_chroma_key', id='modernb', kind='iso', key='green', cols=3, rows=3,
         names=['steel_mill', 'town_hall', 'observatory', 'train_station', 'conservatory', 'dam',
                'factory', 'hospital', 'shipyard']),
    # Era 4 brick apartment block (the road pieces on this sheet are not used: roads are drawn procedurally)
    dict(src='era_4_dwelling_grassless_concrete_roads_chroma_key', id='dwelling', kind='prop', key='magenta',
         boxes={'apartment': (80, 34, 416, 474)}, footprint=True, width=118),
    # Siege ladders (leaning right / left) and the clan war standard and royal banner (white cloth takes the clan colour)
    dict(src='siege_ladders_clan_war_banners_grassless_chroma_key', id='standards', kind='prop', key='magenta',
         boxes={'ladder_r': (100, 18, 412, 492), 'ladder_l': (612, 18, 924, 492),
                'standard': (196, 540, 318, 1000), 'royal': (660, 530, 880, 1000)},
         widths={'ladder_r': 60, 'ladder_l': 60, 'standard': 22, 'royal': 40}),
    # Straight grassless stone walls (2x1 on the sheet, drawn one tile wide). 'r' runs lower-left to upper-right.
    dict(src='straight_stone_walls_2x1_grassless_chroma_key', id='swalls', kind='prop', key='magenta',
         boxes={'stone_r': (70, 165, 466, 496), 'stone_c': (550, 165, 946, 496)}, footprint=True, width=128, neutral=True),
    # Era defences, sliced into modular pieces. Walls run one tile ('r' lower-left to upper-right, 'c' the other way);
    # towers, bunkers and gates stand on one tile. Era 1 timber palisade:
    dict(src='era_1_palisade_defenses_2x2_grassless_chroma_key', id='pal4', kind='prop', key='magenta',
         boxes={'wall_r': (12, 12, 500, 500), 'wall_c': (524, 12, 1012, 500),
                'tower': (12, 524, 500, 1012), 'gate': (524, 524, 1012, 1012)},
         footprint=True, widths={'wall_r': 128, 'wall_c': 128, 'tower': 84, 'gate': 122}),
    # Era 4 concrete blast walls with razor wire, the sandbagged pillbox bunker and the checkpoint gate
    dict(src='era_4_concrete_defenses_2x2_grassless_chroma_key', id='con4', kind='prop', key='magenta',
         boxes={'wall_r': (12, 12, 500, 500), 'wall_c': (524, 12, 1012, 500),
                'bunker': (12, 524, 500, 1012), 'gate': (524, 524, 1012, 1012)},
         footprint=True, neutral=True, widths={'wall_r': 128, 'wall_c': 128, 'bunker': 104, 'gate': 124}),
    # The four era towers: palisade watch platform, stone tower on its wall, the arcane keep, the concrete bunker
    dict(src='4_era_defenses_progression_grassless_chroma_key', id='etowers', kind='prop', key='magenta',
         boxes={'era1': (12, 12, 500, 500), 'era2': (524, 12, 1012, 500),
                'era3': (12, 524, 500, 1012), 'era4': (524, 524, 1012, 1012)},
         footprint=True, widths={'era1': 120, 'era2': 124, 'era3': 112, 'era4': 120}),
    # Town tiers, housing growth and research buildings
    dict(src='castles_houses_schools_research_chroma_key', id='castles', kind='iso', key='green', cols=3, rows=3,
         names=['motte_keep', 'stone_castle', 'great_hall', 'thatch_hut', 'townhouse', 'stone_manor',
                'schoolhouse', 'scriptorium', 'alchemist']),
    # Late-era people: engineer, rifleman, scholar (6 columns like the villager sheet)
    dict(src='modern_era_units_6x3_clan_neutral', id='modern', kind='char', key='magenta', cols=6, rows=3,
         names=['engineer', 'rifleman', 'scholar'], height=72),
    # Map markers: a clan banner (grey cloth takes the clan colour), a carved border post, the gold battle marker
    # frame and a war camp (tent, fire, logs)
    dict(src='map_markers_banners_camp_chroma_key', id='markers', kind='iso', key='green', cols=2, rows=2,
         names=['banner', 'border_post', 'marker_frame', 'war_camp']),
    # Ambient life. Animals and vehicles are stored at twice their on-map size and drawn at half scale.
    dict(src='wild_animals_6x3_animated_stag_boar_wolf', id='wild', kind='unit', key='magenta', cols=6, rows=3,
         height=48, names=[f'{n}{i}' for n in ('stag', 'boar', 'wolf') for i in range(1, 7)]),
    dict(src='bear_livestock_6x3_animated_bear_sheep_cow', id='herd', kind='unit', key='magenta', cols=6, rows=3,
         height=48, names=[f'{n}{i}' for n in ('bear', 'sheep', 'cow') for i in range(1, 7)]),
    # Carts sheet: hand cart (6 frames), ox wagon (5), war longship (5) - not on a regular grid, so boxed
    dict(src='carts_ox_wagons_war_longship_animated', id='carts', kind='unit', key='magenta', height=64,
         boxes={'handcart1': (2, 10, 168, 172), 'handcart2': (172, 10, 339, 172), 'handcart3': (343, 10, 510, 172), 'handcart4': (514, 10, 680, 172), 'handcart5': (684, 10, 851, 172), 'handcart6': (855, 10, 1022, 172), 'oxwagon1': (7, 186, 197, 360), 'oxwagon2': (208, 186, 394, 360), 'oxwagon3': (409, 186, 599, 360), 'oxwagon4': (617, 186, 807, 360), 'oxwagon5': (818, 186, 1012, 360), 'longship1': (7, 366, 197, 570), 'longship2': (208, 366, 394, 570), 'longship3': (409, 366, 599, 570), 'longship4': (617, 366, 807, 570), 'longship5': (818, 366, 1012, 570)}),
    # Forest regrowth stages: a free-form sheet, so each piece is a hand-picked box (1024px source).
    # stage1 = stumps, stage2 = saplings, stage3 = young sparse grove, stage4 = mature edge groves,
    # edge_pine / edge_oak = single trees left flanking roads cut through forest.
    dict(src='sparse_forest_regrowth_stages_chroma_key', id='regrowth', kind='prop', key='magenta',
         boxes={'stage1': (20, 40, 478, 272), 'stage2': (548, 8, 1004, 342),
                'stage3': (30, 395, 388, 684), 'stage4_a': (6, 688, 344, 996),
                'stage4_b': (505, 418, 772, 968), 'edge_pine': (352, 458, 502, 864),
                'edge_oak': (822, 436, 1023, 975)},
         widths={'stage1': 86, 'stage2': 96, 'stage3': 100, 'stage4_a': 112, 'stage4_b': 68,
                 'edge_pine': 36, 'edge_oak': 50}),
]


def is_bg(px, key):
    r, g, b = px[0], px[1], px[2]
    if key == 'green':
        return g > 140 and g - max(r, b) > 70
    return r > 170 and b > 150 and g < 110 and abs(r - b) < 90


def is_pure_key(px, key):
    r, g, b = px[0], px[1], px[2]
    if key == 'green':
        return g > 200 and g - max(r, b) > 150
    return r > 205 and b > 195 and g < 70


def is_fringe(px, key):
    r, g, b = px[0], px[1], px[2]
    if key == 'green':
        return g > 100 and g - max(r, b) > 34
    return r > 140 and b > 120 and g < 140 and min(r, b) - g > 60


def key_cell(img, box, key, flood=True):
    """Return an RGBA crop of box with the chroma background removed."""
    crop = img.crop(box).convert('RGBA')
    w, h = crop.size
    px = crop.load()
    bg = [[False] * w for _ in range(h)]
    if flood:
        q = deque()
        for x in range(w):
            q.append((x, 0)); q.append((x, h - 1))
        for y in range(h):
            q.append((0, y)); q.append((w - 1, y))
        while q:
            x, y = q.popleft()
            if bg[y][x] or not is_bg(px[x, y], key):
                continue
            bg[y][x] = True
            if x > 0: q.append((x - 1, y))
            if x < w - 1: q.append((x + 1, y))
            if y > 0: q.append((x, y - 1))
            if y < h - 1: q.append((x, y + 1))
        # Pockets of pure key colour enclosed by the art (inside a bow, a trebuchet frame)
        for y in range(h):
            for x in range(w):
                if not bg[y][x] and is_pure_key(px[x, y], key):
                    q.append((x, y))
        while q:
            x, y = q.popleft()
            if bg[y][x] or not is_bg(px[x, y], key):
                continue
            bg[y][x] = True
            if x > 0: q.append((x - 1, y))
            if x < w - 1: q.append((x + 1, y))
            if y > 0: q.append((x, y - 1))
            if y < h - 1: q.append((x, y + 1))
    else:
        for y in range(h):
            for x in range(w):
                bg[y][x] = is_bg(px[x, y], key)
    for y in range(h):
        for x in range(w):
            if bg[y][x]:
                px[x, y] = (0, 0, 0, 0)
    # Soften and de-spill the fringe that touches the removed background
    for y in range(h):
        for x in range(w):
            if bg[y][x]:
                continue
            near = (x > 0 and bg[y][x - 1]) or (x < w - 1 and bg[y][x + 1]) or \
                   (y > 0 and bg[y - 1][x]) or (y < h - 1 and bg[y + 1][x])
            if not near:
                continue
            r, g, b, a = px[x, y]
            if is_bg((r, g, b), key) or is_fringe((r, g, b), key):
                px[x, y] = (0, 0, 0, 0)
            elif key == 'green' and g > max(r, b) + 10:
                px[x, y] = (r, max(r, b) + 6, b, a)
            elif key == 'magenta' and min(r, b) > g + 40:
                px[x, y] = (g + 20, g, g + 20, a)
    if key == 'magenta' and flood:
        # Magenta bleeds into thin strings, lances and smoke: turn any remaining pink cast neutral
        for y in range(h):
            for x in range(w):
                r, g, b, a = px[x, y]
                if a and min(r, b) > g + 30:
                    v = (r + g + b) // 3
                    px[x, y] = (min(255, int(v * 1.05) + 6), v, max(0, int(v * 0.85)), a)
    return crop


def components(crop):
    """Opaque 8-connected islands as (pixel count, bbox, pixel list)."""
    w, h = crop.size
    a = crop.getchannel('A').load()
    seen = [[False] * w for _ in range(h)]
    out = []
    for y0 in range(h):
        for x0 in range(w):
            if seen[y0][x0] or a[x0, y0] < 40:
                continue
            q = deque([(x0, y0)]); seen[y0][x0] = True
            pts = []
            while q:
                x, y = q.popleft(); pts.append((x, y))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx] and a[nx, ny] >= 40:
                            seen[ny][nx] = True; q.append((nx, ny))
            xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
            out.append((len(pts), (min(xs), min(ys), max(xs) + 1, max(ys) + 1), pts))
    out.sort(key=lambda c: -c[0])
    return out


def drop_labels(crop):
    """Keep the main sprite and anything beside or above it; erase islands below it (labels)."""
    comps = components(crop)
    if not comps:
        return crop, None
    main = comps[0]
    mx0, my0, mx1, my1 = main[1]
    keep_box = [mx0, my0, mx1, my1]
    px = crop.load()
    for count, (x0, y0, x1, y1), pts in comps[1:]:
        below = y0 > my1 - 4
        tiny = count < 12
        if below or tiny:
            for x, y in pts:
                px[x, y] = (0, 0, 0, 0)
        else:
            keep_box = [min(keep_box[0], x0), min(keep_box[1], y0), max(keep_box[2], x1), max(keep_box[3], y1)]
    return crop, tuple(keep_box)


def row_widths(crop, box):
    a = crop.getchannel('A').load()
    x0, y0, x1, y1 = box
    widths = []
    for y in range(y0, y1):
        xs = [x for x in range(x0, x1) if a[x, y] >= 80]
        widths.append((y, (min(xs), max(xs) + 1) if xs else None))
    return widths


def iso_anchor(crop, box):
    """Find the ground diamond's corner row (widest row in the lower part of the art)."""
    x0, y0, x1, y1 = box
    widths = row_widths(crop, box)
    lower = [(y, span) for y, span in widths if span and y >= y0 + (y1 - y0) * 0.45]
    best = max(span[1] - span[0] for _, span in lower)
    for y, span in lower:
        if span[1] - span[0] >= best * 0.97:
            return y, span
    return lower[-1][0], lower[-1][1]


def keep_wood(crop):
    """Erase everything but brown timber and its dark outline. Returns the deck direction on screen:
    'down' if it runs from upper-left to lower-right, 'up' otherwise."""
    w, h = crop.size
    px = crop.load()
    wood = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 40 and r > g + 6 and g >= b - 6 and r - b > 28 and r > 70:
                wood[y][x] = True
    pts = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if not a:
                continue
            keep = wood[y][x]
            if not keep and (r + g + b) / 3 < 75:
                keep = any(wood[yy][xx] for yy in range(max(0, y - 2), min(h, y + 3))
                           for xx in range(max(0, x - 2), min(w, x + 3)))
            if keep:
                if wood[y][x]:
                    pts.append((x, y))
            else:
                px[x, y] = (0, 0, 0, 0)
    # Keep the deck; drop flecks and the thin bank edges left beside it
    islands = components(crop)
    for count, _, island in islands[1:]:
        if count < islands[0][0] * 0.25:
            for x, y in island:
                px[x, y] = (0, 0, 0, 0)
    if not pts:
        return None
    mx = sum(p[0] for p in pts) / len(pts); my = sum(p[1] for p in pts) / len(pts)
    cov = sum((p[0] - mx) * (p[1] - my) for p in pts)
    return 'down' if cov > 0 else 'up'


def erase_decal(crop, box, cy, lx, rx):
    """Keep only the path on a road tile: drop grass and everything outside the top face diamond.
    Returns the tile edges the path reaches: 'dr-1' (upper right), 'dr+1' (lower left),
    'dc-1' (upper left), 'dc+1' (lower right)."""
    w, h = crop.size
    px = crop.load()
    cx = (lx + rx) / 2
    hw = (rx - lx) / 2
    a = crop.getchannel('A').load()
    top = next(y for y in range(box[1], box[3]) if any(a[x, y] >= 80 for x in range(box[0], box[2])))
    hh = cy - top
    for y in range(h):
        for x in range(w):
            r, g, b, al = px[x, y]
            if not al:
                continue
            inside = abs(x - cx) / hw + abs(y - cy) / hh <= 0.93
            if not inside or (g > r + 15 and g > b + 15):
                px[x, y] = (0, 0, 0, 0)
    comps = components(crop)
    for count, _, pts in comps:
        if count < max(30, comps[0][0] * 0.03):
            for x, y in pts:
                px[x, y] = (0, 0, 0, 0)
    a = crop.getchannel('A').load()
    def hit(mx, my):
        return any(a[int(mx + dx), int(my + dy)] >= 80 for dx in range(-6, 7) for dy in range(-4, 5)
                   if 0 <= mx + dx < w and 0 <= my + dy < h)
    edges = {'dr-1': (cx + hw * 0.4, cy - hh * 0.4), 'dr+1': (cx - hw * 0.4, cy + hh * 0.4),
             'dc-1': (cx - hw * 0.4, cy - hh * 0.4), 'dc+1': (cx + hw * 0.4, cy + hh * 0.4)}
    return [k for k, (mx, my) in edges.items() if hit(mx, my)]


def erase_plate(crop, box):
    """Remove the green grass plate (and tufts) under a wall piece; return the tightened box."""
    w, h = crop.size
    px = crop.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a and g > r + 22 and g > b + 22:
                px[x, y] = (0, 0, 0, 0)
    comps = components(crop)
    for count, _, pts in comps:
        if count < max(40, comps[0][0] * 0.02):
            for x, y in pts:
                px[x, y] = (0, 0, 0, 0)
    tight = crop.getchannel('A').point(lambda v: 255 if v >= 40 else 0).getbbox()
    return tight or box


def feet_anchor(crop, box):
    x0, y0, x1, y1 = box
    a = crop.getchannel('A').load()
    band = range(max(y0, y1 - max(6, (y1 - y0) // 6)), y1)
    xs = [x for y in band for x in range(x0, x1) if a[x, y] >= 80]
    cx = (min(xs) + max(xs)) / 2 if xs else (x0 + x1) / 2
    return cx, y1


def process(folder, preview=False):
    os.makedirs(OUT_IMG, exist_ok=True)
    manifest = {}
    crops_by_sheet = {}
    for sheet in SHEETS:
        path = os.path.join(folder, sheet['src'], 'screen.jpeg')
        img = Image.open(path).convert('RGB')
        W, H = img.size
        cols, rows = sheet.get('cols', 1), sheet.get('rows', 1)
        cw, ch = W / cols, H / rows
        frames = []
        if sheet['kind'] == 'mask':
            ref = crops_by_sheet[sheet['mask_of']]
            for (name, cell_box, box, scale) in ref:
                crop = key_cell(img, cell_box, 'magenta', flood=False)
                # Mask strength: white garment = full clan colour, grey = shaded clan colour
                px = crop.load()
                for y in range(crop.size[1]):
                    for x in range(crop.size[0]):
                        r, g, b, a = px[x, y]
                        if a:
                            lum = (r + g + b) // 3
                            px[x, y] = (lum, lum, lum, a)
                frames.append((name, crop.crop(box), scale, None))
        else:
            sheet_frames = []
            squash = {}
            spans = {}
            links = {}
            for name, bx in sheet.get('boxes', {}).items():
                sx = W / 1024
                cell_box = tuple(int(v * sx) for v in bx)
                crop = key_cell(img, cell_box, sheet['key'])
                comps = components(crop)
                px = crop.load()
                cw0, ch0 = crop.size
                for count, (bx0, by0, bx1, by1), pts in comps:
                    # Drop specks and slivers of neighbouring pieces cut by the box edge
                    if count < 12 or (count < comps[0][0] * 0.3 and (bx0 == 0 or by0 == 0 or bx1 == cw0 or by1 == ch0)):
                        for x, y in pts:
                            px[x, y] = (0, 0, 0, 0)
                # Magenta bleeds into enclosed gaps and small leaves: turn any pink cast into dark bark-brown
                for y in range(ch0):
                    for x in range(cw0):
                        r, g, b, a = px[x, y]
                        if a and sheet.get('neutral') and min(r, b) > g:
                            # Grey stone: drop any magenta cast to plain grey of the same brightness
                            v = (r + g + b) // 3
                            px[x, y] = (v, v, v, a)
                        elif a and min(r, b) > g + 30:
                            px[x, y] = (min(255, int(g * 1.25) + 10), g, int(g * 0.7), a)
                box = crop.getchannel('A').point(lambda v: 255 if v >= 40 else 0).getbbox()
                if box:
                    sheet_frames.append((name, cell_box, crop, box))
            for row in range(rows if not sheet.get('boxes') else 0):
                for col in range(cols):
                    i = row * cols + col
                    if sheet['kind'] == 'char':
                        name = f"{sheet['names'][row]}_{CHAR_COLS[col]}"
                    else:
                        if i >= len(sheet['names']) or not sheet['names'][i]:
                            continue
                        name = sheet['names'][i]
                    cell_box = (int(col * cw), int(row * ch), int((col + 1) * cw), int((row + 1) * ch))
                    crop = key_cell(img, cell_box, sheet['key'])
                    crop, box = drop_labels(crop)
                    if not box:
                        continue
                    sheet_frames.append((name, cell_box, crop, box))
            # One scale per sheet for people so every frame of a role matches
            if sheet['kind'] in ('char', 'unit'):
                heights = sorted(b[3] - b[1] for n, _, _, b in sheet_frames if not n.endswith('garment'))
                scale = sheet['height'] / heights[len(heights) // 2]
            ref_list = []
            for name, cell_box, crop, box in sheet_frames:
                if sheet['kind'] in ('char', 'unit'):
                    s = scale
                    ax, ay = feet_anchor(crop, box)
                    anchor = (ax - box[0], ay - box[1])
                elif sheet['kind'] == 'iso':
                    cy, (lx, rx) = iso_anchor(crop, box)
                    if sheet.get('base'):
                        # Raised blocks: sit the bottom of the block (last full-width row) on the tile
                        rows = [(y, sp) for y, sp in row_widths(crop, box) if sp and sp[1] - sp[0] >= (rx - lx) * 0.97]
                        cy, (lx, rx) = rows[-1]
                    s = 128 / (rx - lx)
                    # Some sheets draw a steeper diamond than the game's 2:1 tiles; squash those to fit
                    if sheet.get('squash'):
                        squash[name] = sheet['squash']
                    if sheet.get('filter') == 'wood':
                        spans[name] = keep_wood(crop)
                    anchor = ((lx + rx) / 2 - box[0], cy - box[1])
                    if sheet.get('filter') == 'decal':
                        links[name] = erase_decal(crop, box, cy, lx, rx)
                    if sheet.get('filter') == 'plate':
                        box = erase_plate(crop, box)
                        anchor = ((lx + rx) / 2 - box[0], cy - box[1])
                else:
                    if sheet.get('ref'):
                        rname, rwidth = sheet['ref']
                        rb = next(b for n, _, _, b in sheet_frames if n == rname)
                        s = rwidth / (rb[2] - rb[0])
                    else:
                        s = sheet.get('widths', {}).get(name, sheet.get('width', 96)) / (box[2] - box[0])
                    ax, ay = feet_anchor(crop, box)
                    if sheet.get('footprint'):
                        # A square footprint seen in 2:1 iso is a diamond half as tall as it is wide
                        ax, ay = (box[0] + box[2]) / 2, box[3] - (box[2] - box[0]) / 4
                    if sheet.get('center'):
                        ax, ay = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
                    anchor = (ax - box[0], ay - box[1])
                frames.append((name, crop.crop(box), s, anchor))
                ref_list.append((name, cell_box, box, s))
            crops_by_sheet[sheet['id']] = ref_list

        # Shelf-pack the scaled frames into one atlas
        placed = []
        x = y = shelf = 0
        atlas_w = 1024
        scaled = []
        if sheet['kind'] == 'mask':
            squash = {}
            spans = {}
        for name, im, s, anchor in frames:
            nw, nh = max(1, round(im.size[0] * s)), max(1, round(im.size[1] * s * squash.get(name, 1.0)))
            scaled.append((name, im.resize((nw, nh), Image.LANCZOS), s, anchor))
        if sheet['kind'] == 'mask':
            # Masks take the anchors of their neutral frames
            ref_frames = manifest[sheet['mask_of']]['frames']
        for name, im, s, anchor in scaled:
            if x + im.size[0] > atlas_w:
                x, y, shelf = 0, y + shelf + 2, 0
            placed.append((name, im, x, y, s, anchor))
            x += im.size[0] + 2
            shelf = max(shelf, im.size[1])
        atlas = Image.new('RGBA', (atlas_w, y + shelf), (0, 0, 0, 0))
        entry = {'image': f"/assets/stitch/{sheet['id']}.png", 'kind': sheet['kind'], 'frames': {}}
        for name, im, fx, fy, s, anchor in placed:
            atlas.paste(im, (fx, fy))
            if sheet['kind'] == 'mask':
                ax, ay = ref_frames[name]['ax'], ref_frames[name]['ay']
            else:
                ax, ay = round(anchor[0] * s, 1), round(anchor[1] * s * squash.get(name, 1.0), 1)
            entry['frames'][name] = {'x': fx, 'y': fy, 'w': im.size[0], 'h': im.size[1], 'ax': ax, 'ay': ay}
            if spans.get(name):
                entry['frames'][name]['span'] = spans[name]
            if sheet['kind'] != 'mask' and links.get(name):
                entry['frames'][name]['links'] = links[name]
            if squash.get(name, 1.0) != 1.0:
                entry['frames'][name]['squash'] = round(squash[name], 3)
        atlas.save(os.path.join(OUT_IMG, f"{sheet['id']}.png"), optimize=True)
        manifest[sheet['id']] = entry
        print(f"{sheet['id']:13s} {len(placed):2d} frames  atlas {atlas.size[0]}x{atlas.size[1]}")
        if preview:
            bg = Image.new('RGBA', atlas.size, (40, 44, 52, 255))
            bg.alpha_composite(atlas)
            pdir = os.environ.get('STITCH_PREVIEW_DIR', OUT_IMG)
            bg.convert('RGB').save(os.path.join(pdir, f"_preview_{sheet['id']}.jpg"), quality=85)

    with open(OUT_MANIFEST, 'w') as f:
        json.dump(manifest, f, indent=1)
    print('manifest ->', OUT_MANIFEST)


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    process(sys.argv[1], '--preview' in sys.argv)
