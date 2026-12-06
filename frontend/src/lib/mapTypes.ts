/**
 * Types et utilitaires communs aux deux fournisseurs de carte (Google Maps et Leaflet + OpenStreetMap).
 * Les pages ne connaissent que ce contrat : changer de fournisseur ne touche aucune page.
 */
export const DAKAR: [number, number] = [14.6937, -17.4441];

export type MarkerKind = 'pharmacy' | 'patient' | 'courier' | 'destination' | 'me';
export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  kind: MarkerKind;
  title?: string;
  /** Lignes de texte du popup : insérées en TEXTE (jamais en HTML) pour éviter toute injection. */
  popup?: string[];
  draggable?: boolean;
}

export interface MapController {
  setMarkers(markers: MapMarker[]): void;
  setLine(points: [number, number][]): void;
  fit(): void;
  destroy(): void;
}

export interface MapOptions {
  onPick?: (lat: number, lng: number) => void;
  center?: [number, number];
  zoom?: number;
}

export const EMOJI: Record<MarkerKind, string> = { pharmacy: '💊', patient: '🏠', courier: '🛵', destination: '📍', me: '🔵' };

/** Contenu d'un popup construit en DOM avec textContent : jamais d'HTML issu de données utilisateur. */
export function popupNode(lines: string[]): HTMLElement {
  const el = document.createElement('div');
  lines.forEach((line, i) => {
    const row = document.createElement(i === 0 ? 'strong' : 'div');
    row.textContent = line;
    el.appendChild(row);
  });
  return el;
}
