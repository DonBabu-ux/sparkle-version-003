import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import type { ServerResponse } from 'http'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // APK builds: the WebView is served from the app's local bundle, so the
      // service worker only duplicates the whole bundle into CacheStorage
      // (~8 MB extra on device) and slows cold start. Set
      // VITE_PWA_DISABLE=true for Capacitor builds; the web build keeps it.
      disable: process.env.VITE_PWA_DISABLE === 'true',
      devOptions: {
        enabled: false
      },
      workbox: {
        // Only the app shell and shared vendor chunks should be precached.
        // Route-level chunks (Moments ~700 kB, Messages ~685 kB, the moments
        // showcase ~916 kB) are visited far less often than the shell and were
        // being pulled down in the background on top of it — 8.1 MB of precache
        // before the user had asked for a single one. They are excluded by chunk-
        // name prefix below and fetched on demand at navigation time instead.
        // The byte limit is raised above the shell chunk so vite-plugin-pwa
        // (which aborts the build when a *scanned* file exceeds it) stays quiet.
        maximumFileSizeToCacheInBytes: 3000000,
        // Decorative wallpapers are large and not needed for a usable shell.
        globIgnores: ['**/chat_wallpaper*.png', '**/no-profile.png', '**/Moments-*.js', '**/Messages-*.js', '**/MicrophoneShowcase-*.js', '**/wallpapers/**'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          // Notifications must be live. Workbox evaluates routes in order, so
          // this more specific rule wins over the api-cache below: a cached
          // empty array used to be served for up to 24h (and after a slow or
          // failed request), which reads as "no notifications" forever even
          // while new ones arrive. These never hit the cache.
          {
            urlPattern: /\/(api\/)?notifications(\/.*)?(\?.*)?$/i,
            handler: 'NetworkOnly',
            options: {
              cacheName: 'notifications-live'
            }
          },
          {
            urlPattern: /\/api\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              networkTimeoutSeconds: 10,
              expiration: {
                maxEntries: 50,
                // 5 minutes, not 24h: a NetworkFirst fallback should cover a
                // dropped request, not serve day-old data.
                maxAgeSeconds: 5 * 60
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      },
      manifest: {
        name: 'Sparkle Campus Network',
        short_name: 'Sparkle',
        description: 'Connect with your campus community instantly.',
        theme_color: '#ff3d6d',
        background_color: '#ffffff',
        display: 'standalone',
        icons: [
          {
            src: '/favicon.ico',
            sizes: '64x64',
            type: 'image/x-icon'
          },
          {
            src: '/logo.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/logo.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    }),
  ],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['faith-clanless-lena.ngrok-free.dev', '.ngrok-free.dev', 'localhost', '127.0.0.1'],
    cors: true,
    proxy: {
      // ── Music: always hit local backend so new route is available ──
      '/api/music': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        secure: false,
      },
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        secure: false,
        // The backend's database is remote: measured round-trips are 1-8s with
        // spikes past 10s, so the old 10s limit was killing in-flight responses
        // and the browser saw them as ERR_EMPTY_RESPONSE (confirmed on
        // /api/security/alerts/unacknowledged and /api/security/available-factors,
        // which failed at 10.0-10.02s, exactly this limit). 30s tolerates a slow
        // query; the error handler below still answers fast when the backend is
        // genuinely down.
        proxyTimeout: 30000,
        timeout: 30000,
        configure: (proxy) => {
          proxy.on('error', (err, _req, res) => {
            console.warn('[Vite Proxy] Backend not ready:', err.message);
            const response = res as ServerResponse;
            if (!response.headersSent) {
              response.writeHead(503, { 'Content-Type': 'application/json' });
              response.end(JSON.stringify({ success: false, message: 'Backend is restarting, please retry.' }));
            }
          });
        },
      },
      '/socket.io': {
        target: 'http://127.0.0.1:3000',
        ws: true,
        configure: (proxy) => {
          proxy.on('error', (err) => {
            console.warn('[Vite Proxy] WebSocket error:', err.message);
          });
        },
      },
      '/uploads': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/images': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
})

