# Real-map regions

`manhattan.py` turns raw open data into the two files the app loads. Raw downloads stay out of git
(default folder `~/Projects/vivarium-data/raw`, or pass a folder as the first argument).

## Rebuild New York City

Needs `osmium-tool` (`brew install osmium-tool`) and Python 3 (stdlib only). The build peaks at ~3.5 GB of RAM and
takes about 75 s. To save disk, only `nycf.pbf` (~95 MB, the filtered city) and `boro.geojson` are kept between builds;
step 2's export recreates the 1.5 GB `nyc.geojsonseq`, which can be deleted again after step 4.

```sh
mkdir -p ~/Projects/vivarium-data/raw && cd ~/Projects/vivarium-data/raw
# 1. OpenStreetMap: Geofabrik's New York State extract (~500 MB); check it against the .md5 next to it
#    (skip steps 1-2a when nycf.pbf is already there)
curl -LO https://download.geofabrik.de/north-america/us/new-york-latest.osm.pbf
curl -LO https://download.geofabrik.de/north-america/us/new-york-latest.osm.pbf.md5 && md5 -r new-york-latest.osm.pbf
mv new-york-latest.osm.pbf ny.pbf
# 2a. clip to the five boroughs, keep only what the builder reads
osmium extract -b -74.27,40.49,-73.68,40.92 ny.pbf -o nyc.pbf -s smart --overwrite
osmium tags-filter nyc.pbf nwr/building nwr/building:part w/highway nwr/leisure nwr/natural nwr/landuse \
  nwr/amenity nwr/shop nwr/tourism nwr/office nwr/place nwr/boundary=administrative nwr/man_made=pier \
  nwr/historic w/railway -o nycf.pbf --overwrite
rm ny.pbf nyc.pbf
# 2b. one feature per line
osmium export nycf.pbf -f geojsonseq -o nyc.geojsonseq -a type,id --overwrite
# 3. NYC borough boundaries, shoreline-clipped (NYC Open Data dataset gthc-hcne, NYC Dept. of City Planning)
curl -L -o boro.geojson https://data.cityofnewyork.us/resource/gthc-hcne.geojson
# 4. build, then drop the big intermediate
cd ~/Projects/vivarium && python3 scripts/map/manhattan.py && rm ~/Projects/vivarium-data/raw/nyc.geojsonseq
```

Outputs:
- `public/maps/manhattan/city.json`: Manhattan in full detail (renderer), every borough's land, storefront signs.
- `src/sim/maps/manhattan.json`: the simulation's streets and places (Manhattan only).
- `public/maps/nyc/{i}_{j}.json`: Brooklyn, Queens, the Bronx and Staten Island as 2 km tiles (streets, parks, water,
  buildings, shop signs), plus `index.json`; the app streams the ones near the camera.

New Jersey's Hudson shore isn't in the borough data; `src/render/city.ts` draws it from a hand-traced outline.
Shop signs carry only a trade (grocery, restaurant...), never a real business name or brand.

Licences: map data © OpenStreetMap contributors (ODbL, attribution shown in the app); borough boundaries
© NYC Department of City Planning (NYC Open Data terms).
