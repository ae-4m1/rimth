// Converter between geographic coordinates and local metric scene coordinates.
// Local tangent plane projection around the site centre, using the two WGS84 radii of curvature
// (error below a few centimetres within a 4 km area).
// Axes: X = east, Z = south (north = -Z), Y = height (from getTerrainHeight).

const A = 6378137.0;            // Equatorial radius (m)
const E2 = 6.69437999014e-3;    // First eccentricity squared
const DEG = Math.PI / 180;

export function createGeo(lat0, lon0) {
  const s = Math.sin(lat0 * DEG);
  const w = Math.sqrt(1 - E2 * s * s);
  const M = (A * (1 - E2)) / (w * w * w); // Meridian radius of curvature
  const N = A / w;                        // Prime vertical radius of curvature
  const mPerDegLat = M * DEG;
  const mPerDegLon = N * Math.cos(lat0 * DEG) * DEG;

  return {
    lat0, lon0, mPerDegLat, mPerDegLon,
    toLocal(lat, lon) {
      return { x: (lon - lon0) * mPerDegLon, z: -(lat - lat0) * mPerDegLat };
    },
    toLatLon(x, z) {
      return { lat: lat0 - z / mPerDegLat, lon: lon0 + x / mPerDegLon };
    },
    // Bounds of a square of side size metres around the centre
    bbox(size) {
      const h = size / 2;
      return {
        south: lat0 - h / mPerDegLat, north: lat0 + h / mPerDegLat,
        west: lon0 - h / mPerDegLon, east: lon0 + h / mPerDegLon,
      };
    },
  };
}

// ---------- Web Mercator (for map tiles) ----------
export const TILE = 256;
export function lonToPx(lon, z) { return ((lon + 180) / 360) * TILE * 2 ** z; }
export function latToPx(lat, z) {
  const r = lat * DEG;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z;
}
export function metersPerPixel(lat, z) { return (156543.03392 * Math.cos(lat * DEG)) / 2 ** z; }

export function formatLatLon(lat, lon) {
  return `${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E`;
}
