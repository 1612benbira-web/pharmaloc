/**
 * Choix du fournisseur de carte, fixé à la CONSTRUCTION du site (variables NEXT_PUBLIC_*) :
 *  - NEXT_PUBLIC_GOOGLE_MAPS_API_KEY présente  -> Google Maps (Maps JavaScript API)
 *  - absente                                   -> Leaflet + OpenStreetMap (développement, tests, repli)
 * Si Google Maps ne se charge pas (clé refusée, facturation inactive, réseau), la carte bascule
 * automatiquement sur OpenStreetMap : les pages ne sont jamais privées de carte.
 */
export type MapProvider = 'google' | 'osm';

export const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() || '';
/**
 * Identifiant de carte (Map ID) exigé par les repères « Advanced Markers » de Google.
 * DEMO_MAP_ID est fourni par Google pour les essais : en production, créer un Map ID dans la console Google Cloud.
 */
export const GOOGLE_MAPS_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim() || 'DEMO_MAP_ID';

export const MAP_PROVIDER: MapProvider = GOOGLE_MAPS_API_KEY ? 'google' : 'osm';

type Point = { latitude?: number | null; longitude?: number | null } | undefined | null;
const has = (p: Point): p is { latitude: number; longitude: number } => p?.latitude != null && p?.longitude != null;

/** Lien d'itinéraire (ouvre l'application Google Maps ou OpenStreetMap). Aucune clé d'API n'est utilisée. */
export function directionsUrl(from: Point, to: Point, provider: MapProvider = MAP_PROVIDER): string | undefined {
  if (!has(from) || !has(to)) return undefined;
  if (provider === 'google') {
    const q = new URLSearchParams({ api: '1', origin: `${from.latitude},${from.longitude}`, destination: `${to.latitude},${to.longitude}` });
    return `https://www.google.com/maps/dir/?${q}`;
  }
  return `https://www.openstreetmap.org/directions?from=${from.latitude},${from.longitude}&to=${to.latitude},${to.longitude}`;
}

/** Lien vers un point précis. */
export function pointUrl(lat: number, lng: number, provider: MapProvider = MAP_PROVIDER): string {
  if (provider === 'google') return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: `${lat},${lng}` })}`;
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}
