# Real-map regions

`manhattan.py` turns raw open data into the two files the app loads. Raw downloads stay out of git
(default folder `~/Projects/vivarium-data/raw`, or pass a folder as the first argument).

## Rebuild Manhattan

Needs `osmium-tool` (`brew install osmium-tool`) and Python 3 (stdlib only).

```sh
mkdir -p ~/Projects/vivarium-data/raw && cd ~/Projects/vivarium-data/raw
# 1. OpenStreetMap: Geofabrik's New York State extract (~500 MB); check it against the .md5 next to it
curl -LO https://download.geofabrik.de/north-america/us/new-york-latest.osm.pbf
curl -LO https://download.geofabrik.de/north-america/us/new-york-latest.osm.pbf.md5 && md5 -r new-york-latest.osm.pbf
mv new-york-latest.osm.pbf ny.pbf
# 2. clip to Manhattan and its shores, keep only what the builder reads, export one feature per line
osmium extract -b -74.06,40.68,-73.90,40.885 ny.pbf -o mh.pbf -s smart --overwrite
osmium tags-filter mh.pbf nwr/building nwr/building:part w/highway nwr/leisure nwr/natural nwr/landuse \
  nwr/amenity nwr/shop nwr/tourism nwr/office nwr/place nwr/boundary=administrative nwr/man_made=pier \
  nwr/historic w/railway -o mhf.pbf --overwrite
osmium export mhf.pbf -f geojsonseq -o mh.geojsonseq -a type,id --overwrite
# 3. NYC borough boundaries, shoreline-clipped (NYC Open Data dataset gthc-hcne, NYC Dept. of City Planning)
curl -L -o boro.geojson https://data.cityofnewyork.us/resource/gthc-hcne.geojson
# 4. build
cd ~/Projects/vivarium && python3 scripts/map/manhattan.py
```

Outputs: `public/maps/manhattan/city.json` (renderer) and `src/sim/maps/manhattan.json` (simulation).
New Jersey's Hudson shore isn't in the borough data; `src/render/city.ts` draws it from a hand-traced outline.

Licences: map data © OpenStreetMap contributors (ODbL, attribution shown in the app); borough boundaries
© NYC Department of City Planning (NYC Open Data terms).
