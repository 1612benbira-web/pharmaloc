/// <reference types="google.maps" />
import { DAKAR, EMOJI, popupNode, type MapController, type MapMarker, type MapOptions, type MarkerKind } from './mapTypes';
import { GOOGLE_MAPS_API_KEY, GOOGLE_MAPS_MAP_ID } from './mapConfig';

/**
 * Carte Google Maps (Maps JavaScript API), même contrat que leafletMap.ts.
 *
 *  - Script chargé UNE fois, à la demande (après le clic « Voir la carte ») : chaque chargement de carte est facturé
 *    par Google au-delà du quota gratuit mensuel.
 *  - Repères « Advanced Markers » (google.maps.Marker est obsolète depuis février 2024) : exigent un Map ID.
 *  - Popups construits en DOM avec textContent : aucune injection HTML possible.
 *  - Aucun paquet npm ajouté : seul le script officiel de Google est chargé (types @types/google.maps, MIT, en dev).
 */
const SCRIPT_ID = 'pharmaloc-google-maps';
const CALLBACK = '__pharmalocGoogleMapsReady';
const LOAD_TIMEOUT_MS = 15000;
const MIN_ZOOM = 8;
const MAX_ZOOM = 20;

type Win = Window & { google?: typeof google; gm_authFailure?: () => void; [CALLBACK]?: () => void };

let loading: Promise<void> | null = null;
let authFailed = false;
const authListeners = new Set<() => void>();

/** URL du script officiel (exportée pour le test). */
export function googleScriptUrl(apiKey: string): string {
  const q = new URLSearchParams({ key: apiKey, v: 'weekly', loading: 'async', libraries: 'marker', callback: CALLBACK, language: 'fr', region: 'SN' });
  return `https://maps.googleapis.com/maps/api/js?${q}`;
}

/** Google appelle window.gm_authFailure quand la clé est refusée (mauvais domaine, facturation inactive, API non activée). */
function installAuthHook(w: Win) {
  if (w.gm_authFailure) return;
  w.gm_authFailure = () => {
    authFailed = true;
    for (const fn of [...authListeners]) fn();
  };
}

/** Prévenu si Google refuse la clé APRÈS l'affichage (la carte bascule alors sur OpenStreetMap). */
export function onGoogleAuthFailure(fn: () => void): () => void {
  authListeners.add(fn);
  return () => { authListeners.delete(fn); };
}
export const googleAuthFailed = () => authFailed;

export function loadGoogleMaps(apiKey: string = GOOGLE_MAPS_API_KEY): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Google Maps : navigateur requis'));
  if (!apiKey) return Promise.reject(new Error('Google Maps : clé absente'));
  if (authFailed) return Promise.reject(new Error('Google Maps : clé refusée'));
  const w = window as Win;
  installAuthHook(w);
  if (w.google?.maps?.importLibrary) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const fail = (msg: string) => {
      loading = null; // une prochaine tentative reste possible (réseau revenu)
      document.getElementById(SCRIPT_ID)?.remove();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail('Google Maps : délai de chargement dépassé'), LOAD_TIMEOUT_MS);
    w[CALLBACK] = () => { clearTimeout(timer); resolve(); };
    const s = document.createElement('script');
    s.id = SCRIPT_ID;
    s.src = googleScriptUrl(apiKey);
    s.async = true;
    s.onerror = () => { clearTimeout(timer); fail('Google Maps injoignable'); };
    document.head.appendChild(s);
  });
  return loading;
}

/** Repère : même pastille ronde (emoji + couleur par type) que la version OpenStreetMap, centrée sur le point. */
function pinNode(kind: MarkerKind): HTMLElement {
  const el = document.createElement('div');
  el.className = `pl-pin pl-pin-${kind}`;
  const span = document.createElement('span');
  span.textContent = EMOJI[kind];
  el.appendChild(span);
  return el;
}

const latLngOf = (p: google.maps.LatLngAltitude | google.maps.LatLngLiteral | null) => (p ? { lat: Number(p.lat), lng: Number(p.lng) } : null);

export async function createGoogleMapController(container: HTMLElement, opts: MapOptions = {}): Promise<MapController> {
  await loadGoogleMaps();
  const { Map: GMap, InfoWindow, Polyline } = (await google.maps.importLibrary('maps')) as google.maps.MapsLibrary;
  const { AdvancedMarkerElement } = (await google.maps.importLibrary('marker')) as google.maps.MarkerLibrary;
  const center = opts.center ?? DAKAR;

  const map = new GMap(container, {
    center: { lat: center[0], lng: center[1] },
    zoom: opts.zoom ?? 12,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    mapId: GOOGLE_MAPS_MAP_ID,
    clickableIcons: false, // un clic doit choisir un point, pas ouvrir la fiche d'un commerce Google
    gestureHandling: 'cooperative', // sur mobile, la page défile ; deux doigts pour déplacer la carte
    streetViewControl: false,
    mapTypeControl: false,
    fullscreenControl: true,
  });
  const listeners: google.maps.MapsEventListener[] = [];
  if (opts.onPick) {
    listeners.push(map.addListener('click', (e: google.maps.MapMouseEvent) => { if (e.latLng) opts.onPick!(e.latLng.lat(), e.latLng.lng()); }));
  }

  const info = new InfoWindow();
  const markers = new Map<string, { mk: google.maps.marker.AdvancedMarkerElement; popup?: string[] }>();
  let line: google.maps.Polyline | null = null;

  return {
    setMarkers(list: MapMarker[]) {
      const keep = new Set(list.map((m) => m.id));
      for (const [id, rec] of markers) if (!keep.has(id)) { rec.mk.map = null; markers.delete(id); }
      for (const m of list) {
        let rec = markers.get(m.id);
        if (!rec) {
          const mk = new AdvancedMarkerElement({
            map,
            position: { lat: m.lat, lng: m.lng },
            content: pinNode(m.kind),
            title: m.title ?? '', // texte (attribut), jamais interprété comme HTML
            gmpDraggable: !!m.draggable && !!opts.onPick,
            gmpClickable: true,
            anchorLeft: '-50%',
            anchorTop: '-50%',
          });
          const created = { mk, popup: m.popup };
          mk.addEventListener('gmp-click', () => {
            if (!created.popup?.length) return;
            info.setContent(popupNode(created.popup));
            info.open({ anchor: mk, map });
          });
          if (m.draggable && opts.onPick) {
            mk.addEventListener('gmp-dragend', () => { const p = latLngOf(mk.position); if (p) opts.onPick!(p.lat, p.lng); });
          }
          markers.set(m.id, created);
          rec = created;
        } else {
          const cur = latLngOf(rec.mk.position);
          if (!cur || cur.lat !== m.lat || cur.lng !== m.lng) rec.mk.position = { lat: m.lat, lng: m.lng };
          if (m.title !== undefined) rec.mk.title = m.title;
        }
        rec.popup = m.popup;
      }
    },
    setLine(points) {
      if (line) { line.setMap(null); line = null; }
      if (points.length < 2) return;
      // Ligne pointillée (même rendu que la version OpenStreetMap) : trait invisible + symboles répétés
      line = new Polyline({
        map,
        path: points.map(([lat, lng]) => ({ lat, lng })),
        strokeOpacity: 0,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.8, strokeColor: '#17806a', strokeWeight: 3, scale: 3 }, offset: '0', repeat: '14px' }],
      });
    },
    fit() {
      const pts = [...markers.values()].map((r) => latLngOf(r.mk.position)).filter((p): p is { lat: number; lng: number } => !!p);
      if (pts.length === 0) return;
      if (pts.length === 1) { map.setCenter(pts[0]!); map.setZoom(15); return; }
      const b = new google.maps.LatLngBounds();
      for (const p of pts) b.extend(p);
      // ne pas zoomer plus que 16 quand les points sont très proches (même règle que la version OpenStreetMap) ;
      // écouteur posé AVANT fitBounds pour ne jamais rater l'événement
      google.maps.event.addListenerOnce(map, 'idle', () => { if ((map.getZoom() ?? 0) > 16) map.setZoom(16); });
      map.fitBounds(b, 40);
    },
    destroy() {
      info.close();
      for (const { mk } of markers.values()) mk.map = null;
      markers.clear();
      line?.setMap(null);
      for (const l of listeners) l.remove();
      google.maps.event.clearInstanceListeners(map);
    },
  };
}
