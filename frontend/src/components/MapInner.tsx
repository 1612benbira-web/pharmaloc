'use client';
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type { MapController, MapMarker } from '@/lib/mapTypes';
import { MAP_PROVIDER, type MapProvider } from '@/lib/mapConfig';
import { googleAuthFailed, onGoogleAuthFailure } from '@/lib/googleMap';

export interface MapProps {
  markers: MapMarker[];
  /** Tracé entre points (ex. pharmacie → client). */
  line?: [number, number][];
  height?: number;
  /** Si fourni, un clic sur la carte (ou le déplacement d'un repère `draggable`) appelle cette fonction. */
  onPick?: (lat: number, lng: number) => void;
  /** Le cadrage automatique n'est refait que lorsque cette clé change (évite que la carte « saute »). */
  fitKey?: string;
}

const initialProvider = (): MapProvider => (MAP_PROVIDER === 'google' && !googleAuthFailed() ? 'google' : 'osm');

export default function MapInner({ markers, line, height = 320, onPick, fitKey = 'init' }: MapProps) {
  const ref = useRef<HTMLDivElement>(null);
  const ctl = useRef<MapController | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  // dernières données reçues : la carte Google se crée de façon asynchrone, elle les applique dès qu'elle est prête
  const latest = useRef({ markers, line });
  latest.current = { markers, line };
  const [provider, setProvider] = useState<MapProvider>(initialProvider);
  const fellBack = MAP_PROVIDER === 'google' && provider === 'osm';

  useEffect(() => {
    const el = ref.current!;
    let cancelled = false;
    let c: MapController | null = null;
    const opts = { onPick: pick.current ? (la: number, ln: number) => pick.current?.(la, ln) : undefined };
    const ready = (controller: MapController) => {
      if (cancelled) { controller.destroy(); return; }
      c = controller;
      ctl.current = controller;
      controller.setMarkers(latest.current.markers);
      controller.setLine(latest.current.line ?? []);
      controller.fit();
    };
    const toOsm = () => { if (!cancelled) setProvider('osm'); };

    let offAuth: (() => void) | undefined;
    if (provider === 'google') {
      offAuth = onGoogleAuthFailure(toOsm);
      import('@/lib/googleMap')
        .then(({ createGoogleMapController }) => createGoogleMapController(el, opts))
        .then(ready)
        .catch((err) => { console.warn('Carte Google indisponible, repli sur OpenStreetMap :', err instanceof Error ? err.message : err); toOsm(); });
    } else {
      import('@/lib/leafletMap').then(({ createMapController }) => ready(createMapController(el, opts)));
    }
    return () => {
      cancelled = true;
      offAuth?.();
      c?.destroy();
      ctl.current = null;
      el.replaceChildren(); // le fournisseur suivant (repli) repart d'un conteneur vide
    };
  }, [provider]);
  useEffect(() => { ctl.current?.setMarkers(markers); ctl.current?.setLine(line ?? []); }, [markers, line]);
  useEffect(() => { ctl.current?.fit(); }, [fitKey]);

  return (
    <div>
      {/* isolate : la carte ne passe jamais au-dessus de l'en-tête collant */}
      <div key={provider} ref={ref} style={{ height }} className="relative isolate z-0 w-full overflow-hidden rounded-xl border border-brand-100" role="application" aria-label="Carte" data-provider={provider} />
      {fellBack && <p className="mt-1 text-[11px] text-amber-700">Google Maps n’a pas pu se charger : carte OpenStreetMap affichée à la place.</p>}
    </div>
  );
}
