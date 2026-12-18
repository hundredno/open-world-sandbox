// Data sources for the map bake: OpenStreetMap via Overpass, elevation via Copernicus GLO-30.
// Raw responses are cached in .cache/mapdata so re-bakes don't hit the public servers again.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fromUrl } from 'geotiff';

const UA = 'open-world-sandbox-mapbake/0.1 (+https://github.com/hundredno/open-world-sandbox)';
const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Overpass query bodies per layer. `{{bbox}}` = s,w,n,e. */
export const LAYERS = {
  buildings: `way["building"]({{bbox}});relation["building"]["type"="multipolygon"]({{bbox}});`,
  roads: `way["highway"]({{bbox}});`,
  rail: `way["railway"~"^(rail|light_rail|tram|subway|narrow_gauge|monorail)$"]({{bbox}});`,
  water: `way["natural"~"^(water|coastline)$"]({{bbox}});relation["natural"="water"]({{bbox}});way["waterway"~"^(riverbank|dock)$"]({{bbox}});relation["waterway"="riverbank"]({{bbox}});`,
  green: `way["leisure"~"^(park|garden|pitch|golf_course|playground|nature_reserve|recreation_ground|dog_park|common|stadium|track)$"]({{bbox}});relation["leisure"~"^(park|garden|golf_course|nature_reserve|recreation_ground)$"]({{bbox}});way["landuse"~"^(grass|forest|meadow|recreation_ground|cemetery|village_green|railway|industrial|commercial|retail|residential|construction|brownfield|allotments|farmland|orchard|vineyard|education|religious)$"]({{bbox}});relation["landuse"~"^(grass|forest|cemetery|recreation_ground|industrial|commercial|retail|residential|education)$"]({{bbox}});way["natural"~"^(wood|scrub|beach|sand|grassland|heath|wetland|bare_rock)$"]({{bbox}});relation["natural"~"^(wood|scrub|beach|wetland)$"]({{bbox}});way["amenity"~"^(parking|university|college|school|hospital)$"]({{bbox}});`,
  trees: `node["natural"="tree"]({{bbox}});`,
  // regional extracts (BBBike) drop coastline ways; this small query fills the gap
  coast: `way["natural"="coastline"]({{bbox}});`,
  pois: `nwr["amenity"~"^(hospital|police|courthouse|post_office|bank|cafe|restaurant|fast_food|pub|bar|fuel|pharmacy|doctors|clinic|library|townhall|university|college|school|cinema|marketplace|car_rental|ferry_terminal|bus_station|place_of_worship|prison|fire_station)$"]({{bbox}});nwr["shop"]({{bbox}});nwr["healthcare"="hospital"]({{bbox}});node["place"~"^(suburb|neighbourhood|quarter)$"]({{bbox}});nwr["railway"~"^(station|halt|tram_stop)$"]({{bbox}});nwr["public_transport"="station"]({{bbox}});nwr["tourism"~"^(hotel|museum|attraction)$"]({{bbox}});nwr["leisure"~"^(stadium|sports_centre|fitness_centre)$"]({{bbox}});`,
};

const OUT = {
  trees: 'out skel;',
  pois: 'out center tags;',
};

export async function overpass(cityId, layer, bbox) {
  const cache = `.cache/mapdata/${cityId}/${layer}.json`;
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'));
  const body = LAYERS[layer].replaceAll('{{bbox}}', bbox.join(','));
  const q = `[out:json][timeout:300][maxsize:2000000000];(${body});${OUT[layer] ?? 'out geom;'}`;
  let wait = 5000;
  for (let attempt = 0; attempt < 12; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q),
        signal: AbortSignal.timeout(600_000),
      });
      const text = await res.text();
      if (res.ok && text.trimStart().startsWith('{')) {
        const json = JSON.parse(text);
        if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
        mkdirSync(dirname(cache), { recursive: true });
        writeFileSync(cache, text);
        console.log(`  overpass ${layer}: ${json.elements.length} elements (${(text.length / 1e6).toFixed(1)} MB) via ${new URL(url).host}`);
        return json;
      }
      console.warn(`  overpass ${layer} ${res.status} from ${new URL(url).host}; retrying in ${wait / 1000}s`);
    } catch (e) {
      console.warn(`  overpass ${layer} error ${e.message}; retrying in ${wait / 1000}s`);
    }
    await sleep(wait);
    wait = Math.min(wait * 2, 120_000);
  }
  throw new Error(`overpass ${layer} failed`);
}

function demTileName(lat, lon) {
  const la = Math.floor(lat), lo = Math.floor(lon);
  const ns = la < 0 ? `S${String(-la).padStart(2, '0')}` : `N${String(la).padStart(2, '0')}`;
  const ew = lo < 0 ? `W${String(-lo).padStart(3, '0')}` : `E${String(lo).padStart(3, '0')}`;
  return `Copernicus_DSM_COG_10_${ns}_00_${ew}_00_DEM`;
}

/**
 * Loads the DEM window covering [s,w,n,e] (possibly across several 1°x1° tiles) and returns a
 * bilinear sampler (lat, lon) -> metres (EGM2008). Windows are cached as raw Float32.
 */
export async function loadDem(cityId, s, w, n, e) {
  const tiles = [];
  for (let la = Math.floor(s); la <= Math.floor(n); la++) {
    for (let lo = Math.floor(w); lo <= Math.floor(e); lo++) {
      const name = demTileName(la + 0.5, lo + 0.5);
      const cache = `.cache/mapdata/${cityId}/dem_${name}.json`;
      let tile;
      if (existsSync(cache)) {
        const meta = JSON.parse(readFileSync(cache, 'utf8'));
        const buf = readFileSync(cache.replace('.json', '.f32'));
        tile = { ...meta, data: new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4) };
      } else {
        const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
        const tiff = await fromUrl(url);
        const img = await tiff.getImage();
        const W = img.getWidth(), H = img.getHeight();
        const [ox, oy] = img.getOrigin();
        const [rx, ry] = img.getResolution(); // ry negative
        const x0 = Math.max(0, Math.floor((Math.max(w, lo) - ox) / rx) - 2);
        const x1 = Math.min(W, Math.ceil((Math.min(e, lo + 1) - ox) / rx) + 2);
        const y0 = Math.max(0, Math.floor((Math.min(n, la + 1) - oy) / ry) - 2);
        const y1 = Math.min(H, Math.ceil((Math.max(s, la) - oy) / ry) + 2);
        const [ras] = await img.readRasters({ window: [x0, y0, x1, y1] });
        const data = Float32Array.from(ras);
        tile = { ox: ox + x0 * rx, oy: oy + y0 * ry, rx, ry, w: x1 - x0, h: y1 - y0, data };
        mkdirSync(dirname(cache), { recursive: true });
        writeFileSync(cache, JSON.stringify({ ox: tile.ox, oy: tile.oy, rx, ry, w: tile.w, h: tile.h }));
        writeFileSync(cache.replace('.json', '.f32'), Buffer.from(data.buffer));
        console.log(`  dem ${name}: window ${tile.w}x${tile.h}`);
      }
      tiles.push(tile);
    }
  }
  return (lat, lon) => {
    for (const t of tiles) {
      const fx = (lon - t.ox) / t.rx - 0.5, fy = (lat - t.oy) / t.ry - 0.5;
      if (fx < 0 || fy < 0 || fx > t.w - 1 || fy > t.h - 1) continue;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy;
      const i = iy * t.w + ix;
      const ix1 = Math.min(ix + 1, t.w - 1) - ix, iy1 = Math.min(iy + 1, t.h - 1) - iy;
      const a = t.data[i], b = t.data[i + ix1], c = t.data[i + iy1 * t.w], d = t.data[i + iy1 * t.w + ix1];
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
    return 0;
  };
}
