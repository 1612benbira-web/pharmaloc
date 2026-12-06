// Test de fumée de la carte Google Maps (DOM simulé jsdom + FAUX objet google.maps, hors dépendances du projet).
// Lancer :  npm i --no-save jsdom tsx && npx tsx scripts/gmap-smoke.ts
// Vérifie la logique de PharmaLoc (chargement du script, repères, popups sans injection, glisser, tracé, cadrage,
// repli si la clé est refusée, liens d'itinéraire). Ne vérifie PAS le vrai service Google : à tester dans un navigateur.
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="m"></div></body></html>', { pretendToBeVisual: true, url: 'https://pharmaloc.example/' });
const g = globalThis as any;
g.window = dom.window; g.document = dom.window.document; g.navigator = dom.window.navigator;
for (const k of ['HTMLElement', 'Element', 'Node', 'Event', 'EventTarget', 'DocumentFragment']) g[k] = (dom.window as any)[k];
process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY = 'TEST-KEY';

let failed = 0;
const ok = (cond: unknown, msg: string) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failed++; };

// ---------- faux google.maps : juste la surface utilisée par googleMap.ts ----------
type Fn = (...a: any[]) => void;
class Listeners { private m = new Map<string, Fn[]>(); add(n: string, f: Fn) { (this.m.get(n) ?? this.m.set(n, []).get(n)!).push(f); return { remove: () => { this.m.set(n, (this.m.get(n) ?? []).filter((x) => x !== f)); } }; } fire(n: string, ...a: any[]) { for (const f of [...(this.m.get(n) ?? [])]) f(...a); } clear() { this.m.clear(); } count(n: string) { return this.m.get(n)?.length ?? 0; } }
const maps: FakeMap[] = [];
class FakeMap { l = new Listeners(); zoom: number; center: any; layer: HTMLElement; constructor(public el: HTMLElement, public opts: any) { this.zoom = opts.zoom; this.center = opts.center; this.layer = document.createElement('div'); this.layer.className = 'fake-gmap'; el.appendChild(this.layer); maps.push(this); }
  addListener(n: string, f: Fn) { return this.l.add(n, f); } setCenter(c: any) { this.center = c; } setZoom(z: number) { this.zoom = z; } getZoom() { return this.zoom; }
  fitBounds(b: FakeBounds) { this.fitted = b.pts.length; this.zoom = 18; this.l.fire('idle'); } fitted = 0 }
class FakeBounds { pts: any[] = []; extend(p: any) { this.pts.push(p); return this; } }
class FakeMarker extends (dom.window as any).EventTarget { private _map: FakeMap | null = null; position: any; content: HTMLElement; title: string; gmpDraggable: boolean; gmpClickable: boolean; anchorLeft: string; anchorTop: string;
  constructor(o: any) { super(); this.position = o.position; this.content = o.content; this.title = o.title; this.gmpDraggable = !!o.gmpDraggable; this.gmpClickable = !!o.gmpClickable; this.anchorLeft = o.anchorLeft; this.anchorTop = o.anchorTop; this.map = o.map; created++; }
  get map() { return this._map; } set map(m: FakeMap | null) { if (m) m.layer.appendChild(this.content); else this.content.remove(); this._map = m; } }
let created = 0;
let opens = 0;
class FakeInfo { content: Node | null = null; openedOn: any = null; box = document.createElement('div'); setContent(n: Node) { this.content = n; } open(o: any) { opens++; this.openedOn = o.anchor; this.box.className = 'fake-info'; this.box.replaceChildren(this.content!); o.map.layer.appendChild(this.box); } close() { this.box.remove(); } }
const lines: FakePoly[] = [];
class FakePoly { onMap = true; constructor(public o: any) { lines.push(this); } setMap(m: any) { this.onMap = !!m; } }
const fakeGoogle = { maps: {
  importLibrary: async (n: string) => (n === 'maps' ? { Map: FakeMap, InfoWindow: FakeInfo, Polyline: FakePoly } : { AdvancedMarkerElement: FakeMarker }),
  LatLngBounds: FakeBounds,
  event: { addListenerOnce: (o: FakeMap, n: string, f: Fn) => { const h = o.l.add(n, (...a) => { h.remove(); f(...a); }); return h; }, clearInstanceListeners: (o: FakeMap) => o.l.clear() },
} };

(async () => {
  const gm = await import('../src/lib/googleMap');
  const cfg = await import('../src/lib/mapConfig');

  console.log('Configuration');
  ok(cfg.MAP_PROVIDER === 'google', 'clé présente -> fournisseur Google');
  ok(cfg.GOOGLE_MAPS_MAP_ID === 'DEMO_MAP_ID', 'sans Map ID configuré : DEMO_MAP_ID (essais)');

  console.log('Chargement du script officiel');
  const url = new URL(gm.googleScriptUrl('TEST-KEY'));
  ok(url.origin === 'https://maps.googleapis.com' && url.pathname === '/maps/api/js', 'script servi par maps.googleapis.com (HTTPS)');
  ok(url.searchParams.get('loading') === 'async' && url.searchParams.get('libraries') === 'marker' && url.searchParams.get('language') === 'fr', 'chargement asynchrone, bibliothèque marker, interface en français');
  const p1 = gm.loadGoogleMaps('TEST-KEY');
  const s1 = document.getElementById('pharmaloc-google-maps') as HTMLScriptElement;
  ok(!!s1 && s1.async, 'une seule balise <script> ajoutée, asynchrone');
  ok(gm.loadGoogleMaps('TEST-KEY') === p1, 'deux cartes en même temps : un seul chargement');
  s1.onerror!(new (dom.window as any).Event('error'));
  ok(await p1.then(() => false, () => true), 'script injoignable -> erreur (la carte bascule sur OpenStreetMap)');
  ok(!document.getElementById('pharmaloc-google-maps'), 'balise en échec retirée (nouvel essai possible)');
  const p2 = gm.loadGoogleMaps('TEST-KEY');
  (window as any).google = fakeGoogle; (globalThis as any).google = fakeGoogle;
  (window as any).__pharmalocGoogleMapsReady();
  ok(await p2.then(() => true, () => false), 'nouvel essai réussi après le rappel de Google');
  ok(await gm.loadGoogleMaps('').then(() => false, () => true), 'clé vide refusée sans appel réseau');

  console.log('Carte');
  const el = document.getElementById('m')!;
  const picked: [number, number][] = [];
  const ctl = await gm.createGoogleMapController(el, { onPick: (a, b) => picked.push([a, b]) });
  const map = maps.at(-1)!;
  ok(map.opts.mapId === 'DEMO_MAP_ID', 'Map ID transmis (exigé par les repères avancés)');
  ok(map.opts.clickableIcons === false, 'commerces Google non cliquables (un clic choisit un point)');
  ok(map.opts.minZoom === 8 && map.opts.maxZoom === 20 && map.opts.gestureHandling === 'cooperative', 'zoom borné 8–20, défilement de page préservé sur mobile');
  ok(Math.abs(map.center.lat - 14.6937) < 1e-6, 'centrée sur Dakar par défaut');

  console.log('Repères, popups et sécurité');
  const evil = '<img src=x onerror="alert(1)">';
  ctl.setMarkers([
    { id: 'ph1', lat: 14.69, lng: -17.44, kind: 'pharmacy', title: 'Pharm "><script>alert(1)</script>', popup: [evil, 'Stock : 20'] },
    { id: 'dest', lat: 14.70, lng: -17.45, kind: 'destination', draggable: true },
  ]);
  ok(el.querySelectorAll('.pl-pin').length === 2 && !!el.querySelector('.pl-pin-pharmacy') && !!el.querySelector('.pl-pin-destination'), '2 repères affichés, pastilles par type (même style que la carte OSM)');
  ok(el.querySelector('.pl-pin-pharmacy')?.textContent === '💊', 'emoji inséré en texte');
  const mkPh = findMarker(el.querySelector('.pl-pin-pharmacy')!);
  ok(mkPh?.gmpDraggable === false && mkPh?.title.includes('<script>'), 'titre conservé tel quel comme TEXTE (attribut), pas d’HTML');
  ok(mkPh?.anchorLeft === '-50%' && mkPh?.anchorTop === '-50%', 'pastille centrée sur le point (comme la version OSM)');
  mkPh.dispatchEvent(new (dom.window as any).Event('gmp-click'));
  const info = el.querySelector('.fake-info');
  ok(!!info && info.querySelectorAll('img, script').length === 0 && info.innerHTML.includes('&lt;img'), 'popup : le HTML injecté est affiché comme TEXTE (pas d’exécution)');
  ok(el.querySelectorAll('script').length === 0, 'aucune balise <script> dans la carte');

  console.log('Mise à jour sans recréer les repères');
  const before = created;
  ctl.setMarkers([{ id: 'ph1', lat: 14.71, lng: -17.43, kind: 'pharmacy', title: 'x' }]);
  ok(el.querySelectorAll('.pl-pin').length === 1, 'un repère retiré quand il disparaît de la liste');
  ok(created === before && mkPh.position.lat === 14.71, 'le repère existant est déplacé, pas recréé');
  const opensBefore = opens;
  mkPh.dispatchEvent(new (dom.window as any).Event('gmp-click'));
  ok(opens === opensBefore, 'plus de popup quand les données n’en ont plus');
  ctl.setLine([[14.69, -17.44], [14.70, -17.45]]);
  ok(lines.length === 1 && lines[0]!.onMap && lines[0]!.o.path.length === 2 && lines[0]!.o.icons?.[0]?.repeat, 'tracé pointillé affiché');
  ctl.setLine([]);
  ok(!lines[0]!.onMap, 'tracé retiré');

  console.log('Interactions (choix du point)');
  map.l.fire('click', { latLng: { lat: () => 14.7, lng: () => -17.46 } });
  ok(picked.length === 1 && picked[0]![0] === 14.7, 'clic sur la carte -> onPick(lat, lng)');
  ctl.setMarkers([{ id: 'dest', lat: 14.70, lng: -17.45, kind: 'destination', draggable: true }]);
  const mkDest = findMarker(el.querySelector('.pl-pin-destination')!);
  ok(mkDest?.gmpDraggable === true, 'repère « draggable » déplaçable');
  mkDest.position = { lat: 14.72, lng: -17.47 };
  mkDest.dispatchEvent(new (dom.window as any).Event('gmp-dragend'));
  ok(picked.at(-1)?.[0] === 14.72 && picked.at(-1)?.[1] === -17.47, 'déplacement du repère -> onPick avec la nouvelle position');

  console.log('Cadrage et nettoyage');
  ctl.setMarkers([{ id: 'a', lat: 14.69, lng: -17.44, kind: 'pharmacy' }, { id: 'b', lat: 14.6901, lng: -17.4401, kind: 'patient' }]);
  ctl.fit();
  ok(map.fitted === 2 && map.zoom === 16, 'fit() cadre les 2 repères et plafonne le zoom à 16');
  ctl.setMarkers([{ id: 'a', lat: 14.69, lng: -17.44, kind: 'pharmacy' }]);
  ctl.fit();
  ok(map.zoom === 15 && map.center.lat === 14.69, 'un seul repère : centré, zoom 15');
  ctl.setMarkers([]); ctl.fit();
  ok(true, 'fit() sans repère ne plante pas');
  ctl.destroy();
  ok(el.querySelectorAll('.pl-pin').length === 0 && map.l.count('click') === 0, 'destroy() retire repères et écouteurs');

  console.log('Clé refusée par Google (domaine non autorisé, facturation inactive)');
  let notified = 0;
  const off = gm.onGoogleAuthFailure(() => notified++);
  (window as any).gm_authFailure();
  ok(notified === 1 && gm.googleAuthFailed(), 'la carte affichée est prévenue (et bascule sur OpenStreetMap)');
  ok(await gm.loadGoogleMaps('TEST-KEY').then(() => false, () => true), 'les cartes suivantes ne retentent pas Google');
  off();

  console.log('Liens d’itinéraire (sans clé d’API)');
  const d = cfg.directionsUrl({ latitude: 14.69, longitude: -17.44 }, { latitude: 14.7, longitude: -17.45 }, 'google')!;
  ok(d.startsWith('https://www.google.com/maps/dir/?api=1') && d.includes('destination=14.7%2C-17.45'), `Google : ${d}`);
  ok(cfg.pointUrl(14.7, -17.45, 'google') === 'https://www.google.com/maps/search/?api=1&query=14.7%2C-17.45', 'Google : point');
  ok(cfg.directionsUrl({ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 }, 'osm') === 'https://www.openstreetmap.org/directions?from=1,2&to=3,4', 'OSM : itinéraire inchangé');
  ok(cfg.directionsUrl(undefined, { latitude: 3, longitude: 4 }) === undefined && cfg.directionsUrl({ latitude: null, longitude: 2 }, { latitude: 3, longitude: 4 }) === undefined, 'point manquant -> pas de lien');

  console.log(failed ? `\n❌ ${failed} vérification(s) en échec` : '\n✅ Toutes les vérifications passent');
  process.exit(failed ? 1 : 0);
})();

/** Retrouve le faux AdvancedMarkerElement qui porte un contenu donné. */
function findMarker(content: Element): any {
  return registry.get(content);
}
const registry = new Map<Element, any>();
const origSet = Object.getOwnPropertyDescriptor(FakeMarker.prototype, 'map')!;
Object.defineProperty(FakeMarker.prototype, 'map', {
  get: origSet.get,
  set(this: any, m: any) { registry.set(this.content, this); origSet.set!.call(this, m); },
});
