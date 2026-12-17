import { defineConfig } from 'vite';

// In-memory 2-hour cache matching CelesTrak's GP update policy
const celestrakCache = new Map();
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const ALLOWED_GROUPS = new Set([
  'stations',
  'active',
  'visual',
  'weather',
  'gps-ops',
  'galileo',
  'starlink',
  'geo',
  'science',
  'fengyun-1c-debris',
  'cosmos-2251-debris',
  'iridium-33-debris',
  'cosmos-1408-debris',
]);

function celestrakProxyPlugin() {
  return {
    name: 'celestrak-gp-proxy',
    configureServer(server) {
      server.middlewares.use('/api/celestrak', async (req, res) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const group = (url.searchParams.get('group') || 'stations').toLowerCase();
          if (!ALLOWED_GROUPS.has(group)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `Unsupported CelesTrak group: ${group}` }));
            return;
          }

          const cached = celestrakCache.get(group);
          const now = Date.now();
          if (cached && now - cached.timestamp < CACHE_TTL_MS) {
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('X-Cache', 'HIT');
            res.end(cached.csv);
            return;
          }

          const upstream = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=csv`;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 7000);
          const response = await fetch(upstream, {
            signal: controller.signal,
            headers: { 'User-Agent': 'OrbitalTrackerPrototype/1.0' },
          });
          clearTimeout(timer);

          if (!response.ok) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `Upstream HTTP ${response.status}` }));
            return;
          }

          const csv = await response.text();
          celestrakCache.set(group, { csv, timestamp: now });
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('X-Cache', 'MISS');
          res.end(csv);
        } catch (err) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'CelesTrak unreachable' }));
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [celestrakProxyPlugin()],
  optimizeDeps: {
    esbuildOptions: {
      target: 'esnext',
    },
  },
  build: {
    target: 'esnext',
  },
  worker: {
    format: 'es',
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
});
