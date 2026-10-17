const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
const apiOrigin = origin(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api');
const tileOrigin = origin((process.env.NEXT_PUBLIC_TILE_URL || 'https://tile.openstreetmap.org/x').replace('{z}', '0').replace('{x}', '0').replace('{y}', '0'));
const dev = process.env.NODE_ENV !== 'production';

// Politique de contenu en mode RAPPORT SEUL : le navigateur signale les violations dans la console sans rien bloquer.
// À valider dans un vrai navigateur (parcourir tous les écrans, carte comprise), puis passer la clé à
// 'Content-Security-Policy' pour l'appliquer. 'unsafe-inline' est requis par les scripts inline de Next.js (sans nonce).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${tileOrigin}`.trim(),
  `connect-src 'self' ${apiOrigin}`.trim(),
  "font-src 'self' data:",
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
