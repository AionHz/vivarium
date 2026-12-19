#!/usr/bin/env python3
"""Builds the Manhattan region from real map data (stdlib only).

Inputs (downloaded, not in git; see scripts/map/README.md):
  raw/nyc.geojsonseq  OpenStreetMap extract (Geofabrik New York, clipped to New York City with osmium)
  raw/boro.geojson    NYC Open Data borough boundaries, water areas excluded (dataset gthc-hcne)
Outputs:
  public/maps/manhattan/city.json   what the renderer draws: land, water, green space, streets, every building
  src/sim/maps/manhattan.json       what the simulation needs: the street graph and candidate places
  public/maps/nyc/*.json            the other four boroughs (and Manhattan's far edges), in 2 km tiles the renderer
                                    streams in around the camera: streets, buildings, parks, water, storefronts

Coordinates are metres on a local flat projection: x east, z south, origin at Times Square.
Map data © OpenStreetMap contributors (ODbL); NYC borough boundaries: NYC Department of City Planning.
"""
import json, math, re, sys, os, collections

RAW = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/Projects/vivarium-data/raw')
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LAT0, LON0 = 40.758, -73.9855
KX, KZ = 111320 * math.cos(math.radians(LAT0)), 111034.0
Q = 0.5  # output grid (m)

def proj(c):
    return ((c[0] - LON0) * KX, -(c[1] - LAT0) * KZ)

# ---------------------------------------------------------------- helpers
def num(v):
    if v is None: return None
    v = v.strip().replace(',', '.')
    m = re.match(r'^(-?[\d.]+)\s*(m|ft|\'|feet)?', v)
    if not m: return None
    try: x = float(m.group(1))
    except ValueError: return None
    return x * 0.3048 if m.group(2) in ('ft', "'", 'feet') else x

NAMED = {'white': 0xeeeeea, 'black': 0x2a2a2a, 'grey': 0x8c8c8c, 'gray': 0x8c8c8c, 'silver': 0xb8bcc0, 'red': 0x9a4a3c,
         'brown': 0x7a5a44, 'beige': 0xd6c7a6, 'tan': 0xc8ad85, 'yellow': 0xd8c27a, 'blue': 0x6b84a0, 'green': 0x6f8a6a,
         'darkgrey': 0x555555, 'darkgray': 0x555555, 'lightgrey': 0xc8c8c8, 'lightgray': 0xc8c8c8, 'orange': 0xc07a4a,
         'maroon': 0x6a2a2a, 'cream': 0xe9dfc6, 'gold': 0xc9a85a, 'pink': 0xd6a8a0, 'navy': 0x2e3d5a, 'teal': 0x4a7a7a}
def colour(v):
    if not v: return -1
    v = v.strip().lower()
    if re.match(r'^#[0-9a-f]{6}$', v): return int(v[1:], 16)
    if re.match(r'^#[0-9a-f]{3}$', v): return int(''.join(ch * 2 for ch in v[1:]), 16)
    return NAMED.get(v.replace(' ', '').replace('_', ''), -1)

MATERIAL = {'brick': 0, 'glass': 1, 'stone': 2, 'limestone': 2, 'sandstone': 2, 'granite': 2, 'marble': 2,
            'concrete': 3, 'metal': 1, 'steel': 1, 'plaster': 3, 'stucco': 3, 'wood': 5}
# facade styles the renderer knows: 0 brick walk-up/tenement · 1 glass curtain wall · 2 pre-war stone ·
# 3 concrete/modern · 4 industrial/low · 5 rowhouse/brownstone · 6 civic/church
def style_of(p, h):
    m = MATERIAL.get((p.get('building:material') or p.get('building:facade:material') or '').lower())
    if m is not None: return m
    b = (p.get('building') or p.get('building:part') or 'yes').lower()
    if b in ('church', 'cathedral', 'chapel', 'temple', 'synagogue', 'mosque', 'civic', 'government', 'museum', 'public'): return 6
    if b in ('warehouse', 'industrial', 'garage', 'parking', 'service', 'shed', 'hangar', 'transportation', 'train_station'): return 4
    if b in ('house', 'terrace', 'detached', 'semidetached_house'): return 5
    year = num(re.sub(r'[^0-9.]', ' ', p.get('start_date', '') or '').split()[0] if re.search(r'\d{4}', p.get('start_date', '') or '') else None)
    if h > 120 or (year and year >= 1990 and h > 50): return 1
    if b in ('apartments', 'residential', 'dormitory'):
        return 5 if h < 18 else (0 if (not year or year < 1960) else 3)
    if h > 45: return 2 if (not year or year < 1955) else (3 if year < 1990 else 1)
    return 0 if h < 30 else 3

def ring_area(r):
    return sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r))) / 2

def centroid(r):
    a = ring_area(r)
    if abs(a) < 1e-6: return (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))
    cx = cz = 0
    for i in range(len(r)):
        x0, z0 = r[i]; x1, z1 = r[(i + 1) % len(r)]; c = x0 * z1 - x1 * z0
        cx += (x0 + x1) * c; cz += (z0 + z1) * c
    return (cx / (6 * a), cz / (6 * a))

def inside(pt, r):
    x, z = pt; c = False
    for i in range(len(r)):
        a, b = r[i], r[i - 1]
        if (a[1] > z) != (b[1] > z) and x < a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1]): c = not c
    return c

def simplify(r, tol=0.35):
    """Drop near-collinear points and duplicates (keeps footprints recognisable, shrinks the file)."""
    out = []
    for p in r:
        q = (round(p[0] / Q) * Q, round(p[1] / Q) * Q)
        if not out or q != out[-1]: out.append(q)
    if len(out) > 1 and out[0] == out[-1]: out.pop()
    changed = True
    while changed and len(out) > 3:
        changed = False
        for i in range(len(out)):
            a, b, c = out[i - 1], out[i], out[(i + 1) % len(out)]
            L = math.hypot(c[0] - a[0], c[1] - a[1])
            if L < 1e-9 or abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / L < tol:
                out.pop(i); changed = True; break
    return out

def pack(r):
    """Flat delta-encoded ints on the Q grid."""
    flat, px, pz = [], 0, 0
    for x, z in r:
        ix, iz = int(round(x / Q)), int(round(z / Q)); flat += [ix - px, iz - pz]; px, pz = ix, iz
    return flat

def polys(g):
    if g['type'] == 'Polygon': return [g['coordinates']]
    if g['type'] == 'MultiPolygon': return g['coordinates']
    return []

def obb(r):
    """Minimum-area rectangle of a footprint: centre, width, depth, angle."""
    pts = sorted(set(r))
    if len(pts) < 3: return None
    def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, hi = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0: lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(hi) >= 2 and cross(hi[-2], hi[-1], p) <= 0: hi.pop()
        hi.append(p)
    hull = lo[:-1] + hi[:-1]
    best = None
    for i in range(len(hull)):
        a, b = hull[i], hull[(i + 1) % len(hull)]
        ang = math.atan2(b[1] - a[1], b[0] - a[0]); c, s = math.cos(ang), math.sin(ang)
        us = [p[0] * c + p[1] * s for p in hull]; vs = [-p[0] * s + p[1] * c for p in hull]
        area = (max(us) - min(us)) * (max(vs) - min(vs))
        if best is None or area < best[0]:
            u, v = (max(us) + min(us)) / 2, (max(vs) + min(vs)) / 2
            best = (area, u * c - v * s, u * s + v * c, max(us) - min(us), max(vs) - min(vs), ang)
    return best[1:]

# ---------------------------------------------------------------- land mask (25 m cells), per borough
boro = json.load(open(os.path.join(RAW, 'boro.geojson')))
X0, X1, Z0, Z1 = -7000, 8500, -14500, 9000   # region of interest
CELL = 25
NXC, NZC = int((X1 - X0) / CELL), int((Z1 - Z0) / CELL)
mask = bytearray(NXC * NZC)          # 0 water/outside, else borough code
land = []
for f in boro['features']:
    code = int(f['properties']['borocode'])
    for poly in f['geometry']['coordinates']:
        rings = [[proj(c) for c in r] for r in poly]
        xs = [p[0] for p in rings[0]]; zs = [p[1] for p in rings[0]]
        if max(xs) < X0 or min(xs) > X1 or max(zs) < Z0 or min(zs) > Z1:
            rings = [r for r in (simplify(r, 2.5) for r in rings) if len(r) >= 3]
            if rings and abs(ring_area(rings[0])) > 2000: land.append((code, rings))
            continue
        land.append((code, rings))
        edges = [(r[i], r[(i + 1) % len(r)]) for r in rings for i in range(len(r))]
        j0 = max(0, int((min(zs) - Z0) / CELL)); j1 = min(NZC - 1, int((max(zs) - Z0) / CELL))
        for j in range(j0, j1 + 1):
            z = Z0 + (j + .5) * CELL
            xs_ = sorted(a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) for a, b in edges if (a[1] > z) != (b[1] > z))
            for k in range(0, len(xs_) - 1, 2):
                i0 = max(0, math.ceil((xs_[k] - X0) / CELL - .5)); i1 = min(NXC - 1, math.floor((xs_[k + 1] - X0) / CELL - .5))
                for i in range(i0, i1 + 1): mask[j * NXC + i] = code

def boro_at(x, z):
    i, j = int((x - X0) / CELL), int((z - Z0) / CELL)
    return mask[j * NXC + i] if 0 <= i < NXC and 0 <= j < NZC else 0

# the whole city on coarser 50 m cells, for the outer-borough tiles
FX0, FZ0, FC = -26000, -20000, 50
FNX, FNZ = 1040, 1040
fmask = bytearray(FNX * FNZ)
for code, rings in land:
    edges = [(r[i], r[(i + 1) % len(r)]) for r in rings for i in range(len(r))]
    zs = [p[1] for p in rings[0]]
    for j in range(max(0, int((min(zs) - FZ0) / FC)), min(FNZ - 1, int((max(zs) - FZ0) / FC)) + 1):
        z = FZ0 + (j + .5) * FC
        xs_ = sorted(a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) for a, b in edges if (a[1] > z) != (b[1] > z))
        for k in range(0, len(xs_) - 1, 2):
            i0 = max(0, math.ceil((xs_[k] - FX0) / FC - .5)); i1 = min(FNX - 1, math.floor((xs_[k + 1] - FX0) / FC - .5))
            for i in range(i0, i1 + 1): fmask[j * FNX + i] = code
def nyc_at(x, z):
    i, j = int((x - FX0) / FC), int((z - FZ0) / FC)
    return fmask[j * FNX + i] if 0 <= i < FNX and 0 <= j < FNZ else 0

# distance (in cells) from Manhattan land, BFS out to 1.5 km
near = [255] * (NXC * NZC)
dq = collections.deque()
for k, v in enumerate(mask):
    if v == 1: near[k] = 0; dq.append(k)
while dq:
    k = dq.popleft(); d = near[k]
    if d >= 60: continue
    i, j = k % NXC, k // NXC
    for ii, jj in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
        if 0 <= ii < NXC and 0 <= jj < NZC and near[jj * NXC + ii] > d + 1:
            near[jj * NXC + ii] = d + 1; dq.append(jj * NXC + ii)

def from_manhattan(x, z):
    i, j = int((x - X0) / CELL), int((z - Z0) / CELL)
    return near[j * NXC + i] * CELL if 0 <= i < NXC and 0 <= j < NZC else 1e9

# ---------------------------------------------------------------- read OSM
buildings, parts, roads, green, water, pois, labels, rails, entrances = [], [], [], [], [], [], [], [], []
far_buildings, far_roads, far_green, far_water, shops = [], [], [], [], []
KEEP = ('building', 'building:part', 'height', 'building:levels', 'roof:shape', 'roof:height', 'roof:direction', 'roof:angle',
        'building:colour', 'colour', 'roof:colour', 'building:material', 'building:facade:material', 'start_date')
GREEN = {('leisure', 'park'): 'park', ('leisure', 'garden'): 'garden', ('leisure', 'playground'): 'play', ('leisure', 'pitch'): 'pitch',
         ('leisure', 'dog_park'): 'park', ('leisure', 'golf_course'): 'park', ('leisure', 'nature_reserve'): 'wood', ('landuse', 'grass'): 'grass',
         ('landuse', 'recreation_ground'): 'park', ('landuse', 'cemetery'): 'grass', ('natural', 'wood'): 'wood', ('landuse', 'forest'): 'wood',
         ('natural', 'scrub'): 'wood', ('natural', 'grassland'): 'grass', ('landuse', 'meadow'): 'grass', ('natural', 'beach'): 'sand',
         ('man_made', 'pier'): 'pier', ('leisure', 'track'): 'track', ('leisure', 'stadium'): 'pitch'}
ROAD = {'motorway': (22, 3), 'trunk': (20, 3), 'primary': (22, 2), 'secondary': (18, 2), 'tertiary': (14, 1), 'residential': (12, 1),
        'unclassified': (11, 1), 'living_street': (9, 1), 'motorway_link': (9, 3), 'trunk_link': (9, 3), 'primary_link': (9, 2),
        'secondary_link': (8, 2), 'service': (6, 0), 'pedestrian': (8, 4), 'footway': (3, 5), 'path': (3, 5), 'cycleway': (3, 5)}
DRIVE = {'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street'}

def poi_kind(p):
    a, s, l = p.get('amenity'), p.get('shop'), p.get('leisure')
    if a in ('cafe',): return 'cafe'
    if a in ('restaurant', 'fast_food'): return 'diner' if 'diner' in (p.get('cuisine') or '') else 'restaurant'
    if a in ('bar', 'pub', 'nightclub', 'biergarten'): return 'bar'
    if a == 'school': return 'school'
    if a == 'place_of_worship': return 'church'
    if a in ('hospital', 'clinic', 'doctors'): return 'clinic'
    if a == 'library': return 'library'
    if a in ('cinema', 'theatre'): return 'cinema'
    if a == 'police': return 'police'
    if a == 'townhall': return 'townhall'
    if a in ('kindergarten', 'childcare'): return 'daycare'
    if a == 'fuel': return 'gas'
    if s in ('supermarket', 'grocery', 'convenience', 'greengrocer', 'deli'): return 'grocery'
    if s in ('hairdresser', 'beauty', 'barber'): return 'salon'
    if s in ('hardware', 'doityourself'): return 'hardware'
    if s: return 'shop'
    if l in ('fitness_centre', 'sports_centre'): return 'gym'
    return None

# storefront signs: kind 0 grocery/deli, 1 restaurant, 2 cafe/bakery, 3 bar, 4 pharmacy, 5 clothing/jewellery, 6 bank, 7 other shop,
# 8 laundry/cleaners, 9 hair/beauty (generic boards in the category's colour; no names or brands are drawn)
def shop_kind(p):
    a, s = p.get('amenity'), p.get('shop')
    if s in ('supermarket', 'grocery', 'convenience', 'greengrocer', 'deli', 'butcher', 'seafood', 'alcohol', 'wine'): return 0
    if a in ('restaurant', 'fast_food', 'ice_cream'): return 1
    if a == 'cafe' or s in ('bakery', 'pastry', 'coffee', 'confectionery'): return 2
    if a in ('bar', 'pub', 'nightclub'): return 3
    if a == 'pharmacy' or s in ('chemist', 'pharmacy'): return 4
    if s in ('clothes', 'shoes', 'jewelry', 'fashion', 'boutique', 'bag', 'watches', 'fashion_accessories'): return 5
    if a == 'bank': return 6
    if s in ('laundry', 'dry_cleaning'): return 8
    if s in ('hairdresser', 'beauty', 'barber', 'nail_salon', 'cosmetics'): return 9
    if s and s not in ('vacant', 'no', 'yes;vacant'): return 7
    return None

parks = {}
for line in open(os.path.join(RAW, 'nyc.geojsonseq')):
    line = line.strip('\x1e\n')
    if not line: continue
    f = json.loads(line); p = f['properties']; g = f['geometry']; gt = g['type']
    if gt == 'Point':
        x, z = proj(g['coordinates'])
        sk = shop_kind(p)
        if sk is not None and nyc_at(x, z): shops.append((x, z, sk))
        if p.get('place') in ('neighbourhood', 'suburb', 'quarter') and p.get('name') and (nyc_at(x, z) or boro_at(x, z) == 1):
            labels.append([p['name'], round(x), round(z), p['place']])
        if boro_at(x, z) != 1: continue
        k = poi_kind(p)
        if k: pois.append([k, p.get('name'), round(x, 1), round(z, 1)])
        if p.get('railway') == 'subway_entrance': entrances.append([round(x, 1), round(z, 1)])
        continue
    if 'building' in p or 'building:part' in p:
        if gt not in ('Polygon', 'MultiPolygon'): continue
        if (p.get('building') or '').lower() in ('no', 'construction', 'demolished'): continue
        lv, h = num(p.get('building:levels')), num(p.get('height'))
        top = h if h else (lv * 3.3 + 1 if lv else (4 if p.get('building') in ('roof', 'shed', 'kiosk') else 10))
        base = num(p.get('min_height')) or ((num(p.get('building:min_level')) or 0) * 3.3)
        if p.get('building') == 'roof' or p.get('building:part') == 'roof': base = base or max(0, top - 1)
        if top - base < .5: continue
        for poly in polys(g):
            rings = [simplify([proj(c) for c in r]) for r in poly]
            if len(rings[0]) < 3: continue
            cx, cz = centroid(rings[0])
            b = boro_at(cx, cz)
            sk = shop_kind(p)
            if sk is not None and 'building' in p and nyc_at(cx, cz) and abs(ring_area(rings[0])) < 4000: shops.append((cx, cz, sk))
            if b != 1 and not (b and from_manhattan(cx, cz) < 1200) and not (top > 60 and X0 < cx < X1 and Z0 < cz < Z1):
                fb = nyc_at(cx, cz)
                if fb and 'building' in p and abs(ring_area(rings[0])) > 12:
                    far_buildings.append({'rings': [r for r in rings if len(r) >= 3], 'base': base, 'top': top, 'c': (cx, cz), 'boro': fb,
                                          'p': {k: p[k] for k in KEEP if k in p}, 'area': abs(ring_area(rings[0]))})
                continue
            rec = {'rings': [r for r in rings if len(r) >= 3], 'base': base, 'top': top, 'c': (cx, cz), 'p': p, 'boro': b,
                   'area': abs(ring_area(rings[0]))}
            (parts if 'building:part' in p and 'building' not in p else buildings).append(rec)
        continue
    # subway and commuter rail where they run in the open: elevated, on bridges, in open cuts (tunnels can't be seen)
    if p.get('railway') in ('subway', 'rail') and gt == 'LineString' and p.get('tunnel') is None and p.get('service') is None:
        lv = max(int(num(p.get('layer')) or 0), int(num((p.get('level') or '0').split(';')[0]) or 0))
        if lv < 0 or (p.get('level') or '').startswith('-'): continue
        pts = [proj(c) for c in g['coordinates']]
        mx, mz = pts[len(pts) // 2]
        if not (X0 < mx < X1 and Z0 < mz < Z1) or (boro_at(mx, mz) != 1 and from_manhattan(mx, mz) > 1500 and p.get('bridge') is None): continue
        rails.append({'kind': 0 if p['railway'] == 'subway' else 1, 'bridge': p.get('bridge') is not None and p.get('bridge') != 'no',
                      'cut': p.get('cutting') == 'yes' or p.get('embankment') == 'yes', 'layer': lv,
                      'name': p.get('name') or '', 'pts': pts})
        continue
    if 'highway' in p and gt == 'LineString':
        hw = p['highway']
        if hw not in ROAD or p.get('area') == 'yes' or p.get('tunnel') in ('yes', 'building_passage'): continue
        if hw in ('footway', 'path', 'cycleway') and p.get('footway') in ('sidewalk', 'crossing'): continue
        pts = [proj(c) for c in g['coordinates']]
        one = p.get('oneway')
        oneway = one in ('yes', '1', 'true', '-1') or (one is None and (hw.startswith('motorway') or p.get('junction') == 'roundabout'))
        if one == '-1': pts.reverse()                      # one-way against the drawing direction
        mx, mz = pts[len(pts) // 2]
        if not (X0 < mx < X1 and Z0 < mz < Z1) or (boro_at(mx, mz) != 1 and from_manhattan(mx, mz) > 1500 and p.get('bridge') != 'yes'):
            if ROAD[hw][1] < 5 and p.get('service') not in ('driveway', 'parking_aisle', 'drive-through') and (nyc_at(mx, mz) or p.get('bridge') == 'yes'):
                if not (X0 < mx < X1 and Z0 < mz < Z1 and p.get('bridge') == 'yes'):
                    far_roads.append({'hw': hw, 'name': p.get('name') or '', 'oneway': oneway, 'pts': pts, 'bridge': p.get('bridge') == 'yes', 'layer': int(num(p.get('layer')) or 0), 'lanes': num(p.get('lanes'))})
            continue
        roads.append({'hw': hw, 'pts': pts, 'name': p.get('name') or '', 'bridge': p.get('bridge') == 'yes',
                      'layer': int(num(p.get('layer')) or 0), 'lanes': num(p.get('lanes')), 'oneway': oneway})
        continue
    if gt in ('Polygon', 'MultiPolygon'):
        kind = next((v for (k, val), v in GREEN.items() if p.get(k) == val), None)
        wat = p.get('natural') == 'water' or p.get('water') in ('pond', 'reservoir', 'lake', 'basin') or p.get('leisure') == 'swimming_pool'
        for poly in polys(g):
            rings = [simplify([proj(c) for c in r], .6) for r in poly]
            if len(rings[0]) < 3: continue
            cx, cz = centroid(rings[0])
            area = abs(ring_area(rings[0]))
            # One label on the largest piece of each substantial park, even when OSM splits it across ways.
            if p.get('leisure') == 'park' and p.get('name') and area >= 80000 and nyc_at(cx, cz):
                name = p['name']
                if name not in parks or parks[name][0] < area:
                    anchor = (cx, cz) if inside((cx, cz), rings[0]) else min(rings[0], key=lambda v: math.dist(v, (cx, cz)))
                    parks[name] = (area, round(anchor[0]), round(anchor[1]))
            sk = shop_kind(p)
            if sk is not None and nyc_at(cx, cz) and not ('building' in p and area > 4000): shops.append((cx, cz, sk))
            if not (X0 < cx < X1 and Z0 < cz < Z1) or (boro_at(cx, cz) != 1 and from_manhattan(cx, cz) > 1200):
                if nyc_at(cx, cz):
                    if wat and p.get('water') != 'wastewater' and area > 30: far_water.append({'rings': rings})
                    elif kind and area > 40 and kind != 'pier': far_green.append({'kind': kind, 'rings': rings, 'area': area})
                continue
            if wat and p.get('water') not in ('wastewater',) and area > 30:
                water.append({'rings': rings, 'pool': p.get('leisure') == 'swimming_pool'})
            elif kind and area > 40:
                green.append({'kind': kind, 'rings': rings, 'name': p.get('name'), 'c': (cx, cz), 'area': area})
            k = poi_kind(p)
            if k and boro_at(cx, cz) == 1: pois.append([k, p.get('name'), round(cx, 1), round(cz, 1)])

print(f'buildings {len(buildings)} parts {len(parts)} roads {len(roads)} green {len(green)} water {len(water)} pois {len(pois)}', file=sys.stderr)

# ---------------------------------------------------------------- 3D parts replace their building's outline
grid = collections.defaultdict(list)
for i, b in enumerate(buildings):
    xs = [q[0] for q in b['rings'][0]]; zs = [q[1] for q in b['rings'][0]]
    for gx in range(int(min(xs) // 100), int(max(xs) // 100) + 1):
        for gz in range(int(min(zs) // 100), int(max(zs) // 100) + 1): grid[(gx, gz)].append(i)
# Simple 3D Buildings says parts replace the outline, but mappers often draw only the upper parts (a tower on its
# podium, a setback crown). Hide an outline only when ground-standing parts cover most of it; otherwise keep it as
# the podium, topped out under the lowest floating part, so nothing hovers over the street.
inner = collections.defaultdict(list)
for part in parts:
    cx, cz = part['c']
    for i in grid[(int(cx // 100), int(cz // 100))]:
        if inside((cx, cz), buildings[i]['rings'][0]): inner[i].append(part); break
hidden, podiums = set(), 0
for i, ps in inner.items():
    b = buildings[i]
    ground = sum(p['area'] for p in ps if p['base'] <= b['base'] + 1)
    if ground >= .8 * b['area']: hidden.add(i); continue
    lifted = [p['base'] for p in ps if p['base'] > b['base'] + 1]
    if lifted:
        b['top'] = max(b['base'] + 3, min(min(lifted), b['top'] if b['p'].get('height') or b['p'].get('building:levels') else 1e9))
        b['podium'] = True                               # a flat podium roof under the parts, whatever the outline's roof tag
    podiums += 1
solids = [b for i, b in enumerate(buildings) if i not in hidden] + parts
# parts still hovering with nothing mapped under them are tower tops whose lower floors were never drawn: run them
# down to the ground. Real elevated structures (the High Line, skybridges, canopies) keep their gap.
pg = collections.defaultdict(list)
for j, b in enumerate(solids):
    xs = [q[0] for q in b['rings'][0]]; zs = [q[1] for q in b['rings'][0]]
    for gx in range(int(min(xs) // 100), int(max(xs) // 100) + 1):
        for gz in range(int(min(zs) // 100), int(max(zs) // 100) + 1): pg[(gx, gz)].append(j)
grounded = 0
for j, b in enumerate(solids):
    p = b['p']
    if b['base'] <= 2 or 'roof' in (p.get('building'), p.get('building:part')) or 'bridge' in (p.get('building'), p.get('building:part'), p.get('man_made')) \
       or p.get('bridge') or 'High Line' in (p.get('name') or ''): continue
    cx, cz = b['c']
    if not any(k != j and solids[k]['base'] < b['base'] - .5 and solids[k]['top'] >= b['base'] - 2 and inside((cx, cz), solids[k]['rings'][0])
               for k in pg[(int(cx // 100), int(cz // 100))]):
        b['base'] = 0; grounded += 1
print(f'floating parts grounded: {grounded}', file=sys.stderr)
print(f'outlines replaced by parts: {len(hidden)}, kept as podiums: {podiums}', file=sys.stderr)

# ---------------------------------------------------------------- city.json (render)
def round_h(v): return round(v * 10) / 10

# roof shapes: 1 pointed (pyramidal, conical, hipped, gabled...: drawn as a pyramid to the centre), 2 dome, 3 skillion (one slope)
ROOF_SHAPE = {'pyramidal': 1, 'conical': 1, 'spire': 1, 'onion': 2, 'hipped': 1, 'gabled': 1, 'half-hipped': 1, 'mansard': 1,
              'gambrel': 1, 'quadruple_saltbox': 1, 'side_hipped': 1, 'dome': 2, 'round': 2, 'skillion': 3, 'lean_to': 3}
COMPASS = {d: i * 22.5 for i, d in enumerate('N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split())}
def roof_of(b):
    """[shape, roof height (m), downhill compass bearing or -1] for a shaped roof, else 0. Heights follow OSM's
    Simple 3D Buildings: `height` is the very top, the walls stop `roof:height` below it."""
    p = b['p']; code = ROOF_SHAPE.get((p.get('roof:shape') or '').lower())
    if not code or b.get('podium'): return 0
    tall = b['top'] - b['base']; L = math.sqrt(b['area'])
    rh = num(p.get('roof:height'))
    d = (p.get('roof:direction') or '').strip().upper()
    bearing = COMPASS.get(d, num(d) if d else None)
    if code == 3 and not rh:
        ang = num(p.get('roof:angle'))
        rh = math.tan(math.radians(min(ang, 60))) * L if ang else 2
    if not rh: rh = {1: min(.4 * L, 6 if tall < 25 else .5 * tall), 2: .5 * L}[code]
    rh = min(rh, tall * (.98 if code == 3 else .9))
    if rh < .5: return 0
    return [code, round_h(rh), round(bearing) if bearing is not None else -1]
for name, (_, x, z) in sorted(parks.items(), key=lambda item: -item[1][0]):
    labels.append([name, x, z, 'park'])
city = {'origin': [LAT0, LON0], 'q': Q, 'attribution': '© OpenStreetMap contributors (ODbL) · NYC DCP borough boundaries',
        'land': [[code, [pack(r) for r in rings]] for code, rings in land],
        'water': [[1 if w['pool'] else 0, [pack(r) for r in w['rings']]] for w in water],
        'green': [[g['kind'], [pack(r) for r in g['rings']]] for g in sorted(green, key=lambda g: -g['area'])],
        'roads': [], 'buildings': [], 'labels': labels}
names = []; name_ix = {}
def nix(n):
    if n not in name_ix: name_ix[n] = len(names); names.append(n)
    return name_ix[n]
for r in roads:
    w_, cls = ROAD[r['hw']]
    if r['lanes'] and cls in (1, 2, 3): w_ = max(w_ * .6, min(w_ * 1.4, r['lanes'] * 3.4 + 4))
    pts = []
    for x, z in r['pts']:
        q = (round(x / Q) * Q, round(z / Q) * Q)
        if not pts or q != pts[-1]: pts.append(q)
    if len(pts) < 2: continue
    city['roads'].append([cls, round(w_, 1), (1 if r['bridge'] else 0) | (r['layer'] & 7) << 1 | (16 if r['oneway'] else 0) | (min(15, int(r['lanes'] or 0)) << 5), nix(r['name']), pack(pts)])
# rails: [kind 0 subway | 1 rail, flags (1 bridge/viaduct, 2 cutting/embankment, layer << 2), name, points]
city['rails'] = []
for r in rails:
    pts = []
    for x, z in r['pts']:
        q = (round(x / Q) * Q, round(z / Q) * Q)
        if not pts or q != pts[-1]: pts.append(q)
    if len(pts) >= 2: city['rails'].append([r['kind'], (1 if r['bridge'] else 0) | (2 if r['cut'] else 0) | (max(0, min(7, r['layer'])) << 2), nix(r['name']), pack(pts)])
city['entrances'] = entrances
print(f"rails {len(city['rails'])} entrances {len(entrances)}", file=sys.stderr)
city['names'] = names
for b in solids:
    p = b['p']; h = b['top']
    city['buildings'].append([style_of(p, h), round_h(b['base']), round_h(h), colour(p.get('building:colour') or p.get('colour')),
                              colour(p.get('roof:colour')), [pack(r) for r in b['rings']], roof_of(b)])
# ---------------------------------------------------------------- storefront signs
# each mapped shop gets a sign board on the wall of its building that faces the street: the footprint edge whose
# outside is nearest a street, at the shop's position along that edge
def signs(points, solids, roads):
    rg = collections.defaultdict(list)
    for r in roads:
        if ROAD[r['hw']][1] >= 4: continue
        for (x0, z0), (x1, z1) in zip(r['pts'], r['pts'][1:]):
            n = max(1, int(math.hypot(x1 - x0, z1 - z0) / 8))
            for t in range(n + 1):
                x, z = x0 + (x1 - x0) * t / n, z0 + (z1 - z0) * t / n; rg[(int(x // 40), int(z // 40))].append((x, z))
    def street_gap(x, z):
        best = 1e9
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for qx, qz in rg[(int(x // 40) + dx, int(z // 40) + dz)]: best = min(best, (qx - x) ** 2 + (qz - z) ** 2)
        return math.sqrt(best)
    bg = collections.defaultdict(list)
    for j, b in enumerate(solids):
        if b['base'] > 1: continue
        xs = [q[0] for q in b['rings'][0]]; zs = [q[1] for q in b['rings'][0]]
        for gx in range(int(min(xs) // 50), int(max(xs) // 50) + 1):
            for gz in range(int(min(zs) // 50), int(max(zs) // 50) + 1): bg[(gx, gz)].append(j)
    out, used = [], set()
    for x, z, kind in points:
        home = next((solids[j] for j in bg[(int(x // 50), int(z // 50))] if inside((x, z), solids[j]['rings'][0])), None)
        if home is None or home['top'] < 3.5: continue
        r = home['rings'][0]; ccw = ring_area(r) > 0; best = None
        for i in range(len(r)):
            (ax, az), (bx, bz) = r[i], r[(i + 1) % len(r)]
            L = math.hypot(bx - ax, bz - az)
            if L < 4: continue
            nx, nz = ((bz - az) / L, -(bx - ax) / L) if ccw else (-(bz - az) / L, (bx - ax) / L)
            t = max(1.5, min(L - 1.5, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / L))
            px, pz = ax + (bx - ax) * t / L, az + (bz - az) * t / L
            gap = street_gap(px + nx * 5, pz + nz * 5)
            score = gap + .25 * math.hypot(px - x, pz - z)
            if gap < 22 and (best is None or score < best[0]): best = (score, px, pz, nx, nz, min(L - 1, 7.5))
        if not best: continue
        _, px, pz, nx, nz, wd = best
        key = (round(px / 3), round(pz / 3))
        if key in used: continue
        used.add(key)
        out.append([round(px, 1), round(pz, 1), round(math.atan2(nx, nz), 2), round(wd, 1), kind])
    return out
city['shops'] = signs([s_ for s_ in shops if boro_at(s_[0], s_[1]) == 1 or (X0 < s_[0] < X1 and Z0 < s_[1] < Z1 and from_manhattan(s_[0], s_[1]) < 1200)], solids, roads)
print(f"shop signs (Manhattan file) {len(city['shops'])} of {len(shops)} mapped shops city-wide", file=sys.stderr)
os.makedirs(os.path.join(REPO, 'public/maps/manhattan'), exist_ok=True)
with open(os.path.join(REPO, 'public/maps/manhattan/city.json'), 'w') as fh: json.dump(city, fh, separators=(',', ':'))

# ---------------------------------------------------------------- the rest of the city, in 2 km tiles
# Same record layout as city.json on a 1 m grid. Houses without a mapped roof get a low hipped roof, which is what
# most detached and semi-detached houses in Queens, Staten Island and the outer Bronx have.
TILE, QF = 2000, 1.0
def packf(r):
    flat, px, pz = [], 0, 0
    for x, z in r:
        ix, iz = int(round(x / QF)), int(round(z / QF)); flat += [ix - px, iz - pz]; px, pz = ix, iz
    return flat
tiles = collections.defaultdict(lambda: {'q': QF, 'roads': [], 'buildings': [], 'green': [], 'water': [], 'shops': []})
tkey = lambda x, z: (int(math.floor(x / TILE)), int(math.floor(z / TILE)))
HOUSE = ('house', 'detached', 'semidetached_house', 'bungalow', 'semi', 'residential')
for b in far_buildings:
    p = b['p']; h = b['top']; roof = roof_of(b)
    if not roof and not p.get('roof:shape') and (p.get('building') or '').lower() in HOUSE and h < 13 and b['area'] < 260:
        roof = [1, round_h(min(.32 * math.sqrt(b['area']), 3.2, (h - b['base']) * .4)), -1]
    tiles[tkey(*b['c'])]['buildings'].append([style_of(p, h), round_h(b['base']), round_h(h), colour(p.get('building:colour') or p.get('colour')),
                                              colour(p.get('roof:colour')), [packf(r) for r in b['rings']], roof])
# Parallel bit strings keep the existing tile payloads cacheable. Each bit indexes a packed road.
directions = collections.defaultdict(list)
tile_names = collections.defaultdict(lambda: {'': 0})
for r in far_roads:
    w_, cls = ROAD[r['hw']]
    if r['lanes'] and cls in (1, 2, 3): w_ = max(w_ * .6, min(w_ * 1.4, r['lanes'] * 3.4 + 4))
    pts = []
    for x, z in r['pts']:
        q = (round(x / QF) * QF, round(z / QF) * QF)
        if not pts or q != pts[-1]: pts.append(q)
    if len(pts) < 2: continue
    mx, mz = pts[len(pts) // 2]
    key = tkey(mx, mz)
    names_here = tile_names[key]
    name = names_here.setdefault(r['name'], len(names_here))
    directions[key].append('1' if r['oneway'] else '0')
    tiles[key]['roads'].append([cls, round(w_, 1), (1 if r['bridge'] else 0) | (r['layer'] & 7) << 1 | (min(15, int(r['lanes'] or 0)) << 5), name, packf(pts)])
for g in far_green: tiles[tkey(*centroid(g['rings'][0]))]['green'].append([g['kind'], [packf(r) for r in g['rings']]])
for w in far_water: tiles[tkey(*centroid(w['rings'][0]))]['water'].append([0, [packf(r) for r in w['rings']]])
far_signs = signs([s_ for s_ in shops if not (boro_at(s_[0], s_[1]) == 1 or (X0 < s_[0] < X1 and Z0 < s_[1] < Z1 and from_manhattan(s_[0], s_[1]) < 1200))],
                  far_buildings, far_roads)
for sg in far_signs: tiles[tkey(sg[0], sg[1])]['shops'].append(sg)
# Carry junctions across tile cuts. The same intersection can have only one arm in a given tile.
def seam_junctions(city, tiles):
    nodes = {}
    def collect(records, scale, owner):
        for cls, width, flags, _, pts in records:
            if cls < 1 or cls > 4 or flags & 1: continue
            x = z = 0
            for k in range(0, len(pts), 2):
                x += pts[k]; z += pts[k + 1]
                key = (round(x * scale), round(z * scale))
                entry = nodes.setdefault(key, [owner, 0, 0])
                if owner != entry[0]: entry[0] = None
                entry[1] += 1 if k == 0 or k == len(pts) - 2 else 2
                entry[2] = max(entry[2], width)
    collect(city['roads'], Q, 'core')
    for owner, tile in tiles.items(): collect(tile['roads'], QF, owner)
    return [[x, z, width] for (x, z), (owner, count, width) in nodes.items() if owner is None and count >= 3]

out_dir = os.path.join(REPO, 'public/maps/nyc')
os.makedirs(out_dir, exist_ok=True)
for fn in os.listdir(out_dir): os.remove(os.path.join(out_dir, fn))
index = []
for (i, j), t in sorted(tiles.items()):
    if not (t['buildings'] or t['roads']): continue
    if (i, j) in tile_names: t['names'] = list(tile_names[i, j])
    with open(os.path.join(out_dir, f'{i}_{j}.json'), 'w') as fh: json.dump(t, fh, separators=(',', ':'))
    index.append([i, j, len(t['buildings'])])
with open(os.path.join(out_dir, 'index.json'), 'w') as fh:
    json.dump({'tile': TILE, 'tiles': index, 'oneway': {f'{i},{j}': ''.join(bits) for (i, j), bits in directions.items()},
               'junctions': seam_junctions(city, tiles)}, fh, separators=(',', ':'))
print(f'tiles {len(index)}: buildings {len(far_buildings)} roads {len(far_roads)} green {len(far_green)} water {len(far_water)} signs {len(far_signs)}', file=sys.stderr)

# ---------------------------------------------------------------- street graph (sim)
drive = [r for r in roads if r['hw'] in DRIVE and boro_at(*r['pts'][len(r['pts']) // 2]) == 1]
use = collections.Counter()
for r in drive:
    for i, q in enumerate(r['pts']): use[q] += 2 if i in (0, len(r['pts']) - 1) else 1
# intersections: points shared by roads or road ends; merge the two sides of divided avenues (within 18 m)
cand = [q for q, n in use.items() if n >= 2]
parent = list(range(len(cand)))
def find(a):
    while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
    return a
cg = collections.defaultdict(list)
for i, q in enumerate(cand): cg[(int(q[0] // 18), int(q[1] // 18))].append(i)
for i, q in enumerate(cand):
    gx, gz = int(q[0] // 18), int(q[1] // 18)
    for dx in (-1, 0, 1):
        for dz in (-1, 0, 1):
            for j in cg[(gx + dx, gz + dz)]:
                if j > i and math.hypot(cand[j][0] - q[0], cand[j][1] - q[1]) < 18: parent[find(j)] = find(i)
groups = collections.defaultdict(list)
for i in range(len(cand)): groups[find(i)].append(cand[i])
node_of, nodes = {}, []
for g in groups.values():
    k = len(nodes); nodes.append((sum(q[0] for q in g) / len(g), sum(q[1] for q in g) / len(g)))
    for q in g: node_of[q] = k
edges = {}
for r in drive:
    prev, length = None, 0
    for i, q in enumerate(r['pts']):
        if i: length += math.hypot(q[0] - r['pts'][i - 1][0], q[1] - r['pts'][i - 1][1])
        if q in node_of:
            n = node_of[q]
            if prev is not None and prev != n:
                key = (min(prev, n), max(prev, n))
                if key not in edges or edges[key][0] > length:
                    edges[key] = (length, r['name'], r['hw'] in ('trunk', 'primary', 'secondary'), r['bridge'])
            prev, length = n, 0
# largest connected piece
adj = collections.defaultdict(list)
for a, b in edges: adj[a].append(b); adj[b].append(a)
seen, best = set(), []
for s in range(len(nodes)):
    if s in seen or s not in adj: continue
    comp, st = [], [s]; seen.add(s)
    while st:
        a = st.pop(); comp.append(a)
        for b in adj[a]:
            if b not in seen: seen.add(b); st.append(b)
    if len(comp) > len(best): best = comp
keep = sorted(best); remap = {o: i for i, o in enumerate(keep)}
sim_nodes = [[round(nodes[o][0], 1), round(nodes[o][1], 1)] for o in keep]
snames, six = [], {}
def sn(n):
    n = n or 'Unnamed St'
    if n not in six: six[n] = len(snames); snames.append(n)
    return six[n]
sim_roads = [[remap[a], remap[b], sn(v[1]), (1 if v[2] else 0) | (2 if v[3] else 0)] for (a, b), v in edges.items() if a in remap and b in remap]
print(f'sim graph: {len(sim_nodes)} nodes {len(sim_roads)} roads', file=sys.stderr)

# ---------------------------------------------------------------- candidate places (sim)
homes, offices, works, parks = [], [], [], []
for b in buildings:
    if b['boro'] != 1: continue
    p = b['p']; kind = (p.get('building') or 'yes').lower(); h = b['top']
    floors = max(1, round(h / 3.3))
    box = obb(b['rings'][0])
    if not box or b['area'] < 60: continue
    rec = [round(box[0], 1), round(box[1], 1), round(box[2], 1), round(box[3], 1), round(box[4], 3), floors, round(b['area'])]
    if kind in ('apartments', 'residential', 'house', 'terrace', 'dormitory') or (kind == 'yes' and 6 <= h <= 60 and not p.get('amenity') and not p.get('shop')):
        homes.append(rec)
    elif kind in ('office', 'commercial') or (kind == 'yes' and h > 60):
        offices.append(rec)
    elif kind in ('industrial', 'warehouse'):
        works.append(rec)
for g in green:
    if g['kind'] == 'park' and g['area'] > 1500 and boro_at(*g['c']) == 1:
        box = obb(g['rings'][0])
        if box: parks.append([g['name'], round(box[0], 1), round(box[1], 1), round(box[2], 1), round(box[3], 1), round(box[4], 3), round(g['area'])])
# real names only for public places (schools, parks, libraries, hospitals, places of worship, civic buildings)
PUBLIC = {'school', 'church', 'clinic', 'library', 'townhall', 'police', 'park', 'cinema'}
pois = [[k, n if k in PUBLIC else None, x, z] for k, n, x, z in pois]
sim = {'origin': [LAT0, LON0], 'nodes': sim_nodes, 'roads': sim_roads, 'names': snames, 'pois': pois,
       'homes': homes, 'offices': offices, 'works': works, 'parks': parks,
       'bounds': [-4600, 4600, -12800, 9300]}
os.makedirs(os.path.join(REPO, 'src/sim/maps'), exist_ok=True)
with open(os.path.join(REPO, 'src/sim/maps/manhattan.json'), 'w') as fh: json.dump(sim, fh, separators=(',', ':'))
print('homes', len(homes), 'offices', len(offices), 'works', len(works), 'parks', len(parks), 'pois', collections.Counter(k for k, *_ in pois), file=sys.stderr)
