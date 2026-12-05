/* Plan ↔ WGS84 for the district, the same local equirectangular projection the
   OSM importer used (scripts/osm-import.mjs). Kept dependency-free so it can be
   loaded without the 600 KB OSM snapshot. */
export const GEO = { lat0: 51.0895, lon0: 71.4175, yc: 56, widthM: 1600, planW: 1000, planH: 620 };
const SC = GEO.widthM / GEO.planW;
const KX = 111320 * Math.cos((GEO.lat0 * Math.PI) / 180), KY = 110574;

export const toPlan = (lat, lon) => [GEO.planW / 2 + ((lon - GEO.lon0) * KX) / SC, GEO.planH / 2 + (-(lat - GEO.lat0) * KY - GEO.yc) / SC];
export const toLatLon = (x, y) => [GEO.lat0 - ((y - GEO.planH / 2) * SC + GEO.yc) / KY, GEO.lon0 + ((x - GEO.planW / 2) * SC) / KX];
/** true when a plan point lies on the mapped area (with a small margin) */
export const onPlan = (x, y, m = 40) => x > -m && x < GEO.planW + m && y > -m && y < GEO.planH + m;
