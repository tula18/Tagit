/**
 * Location privacy + distance helpers (spec §10). Seller GPS is never stored raw: it is snapped to
 * the centre of a ~500 m grid cell before it reaches the listings table.
 */

const M_PER_DEG_LAT = 111_320;

export const GRID_METERS = 500;
export const FEED_RADII_KM = [5, 10, 25] as const;
export type FeedRadiusKm = (typeof FEED_RADII_KM)[number];
/** Below this many local results the feed appends Israel-wide listings. */
export const FEED_FALLBACK_MIN = 10;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Snaps to the centre of a `meters` grid cell (latitude bands first, then longitude per band). */
export function snapToGrid(lat: number, lng: number, meters = GRID_METERS): { lat: number; lng: number } {
  const latStep = meters / M_PER_DEG_LAT;
  const sLat = Math.floor(lat / latStep) * latStep + latStep / 2;
  const lngStep = meters / (M_PER_DEG_LAT * Math.cos((sLat * Math.PI) / 180));
  const sLng = Math.floor(lng / lngStep) * lngStep + lngStep / 2;
  return { lat: round6(sLat), lng: round6(sLng) };
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rounded for display: < 1 km → one decimal, else whole km. */
export function displayKm(km: number): string {
  return km < 1 ? km.toFixed(1) : String(Math.round(km));
}
