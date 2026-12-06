const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
const apiOrigin = origin(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api');
const tileOrigin = origin((process.env.NEXT_PUBLIC_TILE_URL || 'https://tile.openstreetmap.org/x').replace('{z}', '0').replace('{x}', '0').replace('{y}', '0'));
const dev = process.env.NODE_ENV !== 'production';
// Google Maps (si une clé est fournie) : domaines de la liste officielle « allowlist » de Google
// https://developers.google.com/maps/documentation/javascript/content-security-policy
const google = !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
const g = (v) => (google ? ` ${v}` : '');

// Politique de contenu en mode RAPPORT SEUL : le navigateur signale les violations dans la console sans rien bloquer.
// À valider dans un vrai navigateur (parcourir tous les écrans, carte comprise), puis passer la clé à
// 'Content-Security-Policy' pour l'appliquer. 'unsafe-inline' est requis par les scripts inline de Next.js (sans nonce).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev || google ? " 'unsafe-eval'" : ''}${g('https://*.googleapis.com https://*.gstatic.com *.google.com https://*.ggpht.com *.googleusercontent.com blob:')}`,
  `style-src 'self' 'unsafe-inline'${g('https://fonts.googleapis.com')}`,
  `img-src 'self' data: blob: ${tileOrigin}${g('https://*.googleapis.com https://*.gstatic.com *.google.com *.googleusercontent.com')}`.trim(),
  `connect-src 'self' ${apiOrigin}${g('https://*.googleapis.com *.google.com https://*.gstatic.com data: blob:')}`.trim(),
  `font-src 'self' data:${g('https://fonts.gstatic.com')}`,
  ...(google ? ['frame-src *.google.com', 'worker-src blob:'] : []),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone', // image de déploiement légère
  images: { unoptimized: true }, // sharp (LGPL) volontairement exclu - voir LICENSES.md
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // IMPORTANT : la politique des tuiles OSM exige que le navigateur envoie un en-tête Referer valide.
          // Ne JAMAIS passer à « no-referrer » : les tuiles OpenStreetMap seraient bloquées.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // la géolocalisation est utilisée (position du livreur/patient) : autorisée pour le site seulement
          { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=(), payment=()' },
          { key: 'Content-Security-Policy-Report-Only', value: csp },
        ],
      },
    ];
  },
};
export default nextConfig;
