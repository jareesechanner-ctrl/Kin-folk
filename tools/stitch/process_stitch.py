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
    dict(src='map_markers_banners_camp_chroma_key', id='markers', kind='iso', key='green', cols=2, rows=2,
         names=['banner', 'totem', 'select_ring', 'camp']),
    dict(src='elemental_environment_interactions_chroma_key', id='elements', kind='iso', key='green', cols=2, rows=2,
         names=['storm', 'burning', 'flood', 'snowed_in']),
    # border_defenses_walls is skipped: its grass plates are the same green as the key colour, so the
    # ground diamond is lost and the pieces cannot be anchored. The game keeps its drawn walls instead.
    # squash: the flat grass tile's top face is ~53 px tall after scaling where the game's is 32 px
    dict(src='base_terrain_biome_tiles_chroma_key', id='terrain', kind='iso', key='green', cols=3, rows=3, squash=0.61,
         names=['grass', 'forest', 'cleared', 'river_straight', 'river_bend', 'rocks', 'marsh', 'farmland', 'snow']),
    dict(src='isometric_roads_bridges_chroma_key', id='roads', kind='iso', key='green', cols=3, rows=3, squash=0.87,
         names=['dirt_straight', 'dirt_corner', 'dirt_cross', 'cobble_straight', 'cobble_corner', 'cobble_t',
                'bridge_a', 'bridge_b', 'dirt_t']),
    dict(src='siege_weapons_chroma_key', id='siege', kind='prop', key='green', cols=2, rows=2,
         names=['ram', 'trebuchet', 'siege_tower', 'ballista'], width=96),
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
        cols, rows = sheet['cols'], sheet['rows']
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
            for row in range(rows):
                for col in range(cols):
                    i = row * cols + col
                    if sheet['kind'] == 'char':
                        name = f"{sheet['names'][row]}_{CHAR_COLS[col]}"
                    else:
                        if i >= len(sheet['names']):
                            continue
                        name = sheet['names'][i]
                    cell_box = (int(col * cw), int(row * ch), int((col + 1) * cw), int((row + 1) * ch))
                    crop = key_cell(img, cell_box, sheet['key'])
                    crop, box = drop_labels(crop)
                    if not box:
                        continue
                    sheet_frames.append((name, cell_box, crop, box))
            # One scale per sheet for people so every frame of a role matches
            if sheet['kind'] == 'char':
                heights = sorted(b[3] - b[1] for n, _, _, b in sheet_frames if not n.endswith('garment'))
                scale = sheet['height'] / heights[len(heights) // 2]
            ref_list = []
            for name, cell_box, crop, box in sheet_frames:
                if sheet['kind'] == 'char':
                    s = scale
                    ax, ay = feet_anchor(crop, box)
                    anchor = (ax - box[0], ay - box[1])
                elif sheet['kind'] == 'iso':
                    cy, (lx, rx) = iso_anchor(crop, box)
                    s = 128 / (rx - lx)
                    # Some sheets draw a steeper diamond than the game's 2:1 tiles; squash those to fit
                    if sheet.get('squash'):
                        squash[name] = sheet['squash']
                    anchor = ((lx + rx) / 2 - box[0], cy - box[1])
                else:
                    s = sheet['width'] / (box[2] - box[0])
                    ax, ay = feet_anchor(crop, box)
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
