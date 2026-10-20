import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // Actualización automática: el shell de la app se refresca solo.
        // En un torneo esto evita que un juez quede en una versión vieja del bundle.
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'],
        manifest: {
          id: '/',
          name: 'Calificador de Danza Pro',
          short_name: 'DanzaJuez',
          description:
            'Sistema profesional de calificación para jueces y jurados de danza con podio en vivo y debate.',
          lang: 'es',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait-primary',
          background_color: '#020617',
          theme_color: '#090d16',
          icons: [
            {
              src: '/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512-maskable.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Solo app shell y estáticos. Nunca /api/*: el estado de competencia
          // debe venir siempre del servidor para no mostrar datos obsoletos
          // como si fueran resultados actuales.
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
          // Excluir librerías pesadas de import/export (XLSX ~424 KB) del precache inicial.
          // Los jueces solo necesitan calificar offline; si un admin necesita Excel con red,
          // se descarga bajo demanda y se cachea en tiempo de ejecución (runtimeCaching).
          globIgnores: ['**/node_modules/**/*', '**/xlsx*'],
          navigateFallback: '/index.html',
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          // Las peticiones de datos nunca se sirven desde caché.
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              // Peticiones de datos: NUNCA se cachean en Service Worker.
              // Siempre directo a la red; la resiliencia offline se maneja en IndexedDB / syncQueue.
              urlPattern: ({url}) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
            {
              // Solo navegación: sirve el shell offline. NetworkFirst para que
              // con red mande siempre el HTML fresco del servidor.
              urlPattern: ({request}) => request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'danzajuez-shell',
                networkTimeoutSeconds: 3,
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Estáticos de /assets: cache-first, se versionan por hash en el nombre.
              urlPattern: ({url}) => url.pathname.startsWith('/assets/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'danzajuez-assets',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          // El servidor de desarrollo sirve el frontend compilado por Vite.
          // Desactivado para no cachear durante el desarrollo local.
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});