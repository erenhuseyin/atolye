import http from 'node:http';
import { fileURLToPath } from 'node:url';
import type { WorkshopSnapshot } from '../shared/types.js';
import { getClaudeFilesSignature } from './claude.js';
import { DayLedger, dayRange, ledgerDate } from './day.js';
import { createLiveStore, type LiveStore } from './live.js';
import { createNotifier, getDefaultSettingsPath, type Notifier } from './notify.js';
import { serveStatic } from './static.js';
import {
  collectSnapshot,
  createRecentHelperStore,
  type CollectOptions,
  type RecentHelperStore,
} from './snapshot.js';

const HOST = '127.0.0.1';
const PORT = 4321;
const POLL_INTERVAL_MS = 2000;
const MAX_HOOK_BODY_BYTES = 64 * 1024;
const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  `http://${HOST}:${PORT}`,
]);

function isLocalAddress(remoteAddress?: string): boolean {
  if (!remoteAddress) return true;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

export interface ServerOptions extends CollectOptions {
  pollIntervalMs?: number;
  notifier?: Notifier;
  /** Built web files to serve on the same port (the Mac app). In development Vite serves the page. */
  webDir?: string;
}

export function createCollectorServer(options?: ServerOptions) {
  const pollIntervalMs = options?.pollIntervalMs ?? POLL_INTERVAL_MS;
  const liveStore: LiveStore = options?.liveStore ?? createLiveStore();
  const recentHelpers: RecentHelperStore = options?.recentHelpers ?? createRecentHelperStore();
  const notifier = options?.notifier;
  let fallbackNotificationsEnabled = true;
  const collectOpts: CollectOptions = { ...options, liveStore, recentHelpers };
  const clients = new Set<http.ServerResponse>();
  const ledger = new DayLedger(options?.claudeProjectsDir);

  let lastSignature = '';
  let lastProjectsJson = '';
  let cachedSnapshot: WorkshopSnapshot | null = null;
  let pollTimer: NodeJS.Timeout | null = null;
  let polling = false;
  let pushing = false;
  let pushPending = false;

  async function refreshSnapshot(force = false): Promise<WorkshopSnapshot> {
    const signature = await getClaudeFilesSignature(options?.claudeProjectsDir);
    const hasActive = cachedSnapshot?.projects.some((p) => p.status === 'active') ?? false;

    if (!force && cachedSnapshot && signature === lastSignature && !hasActive) {
      // Still check Antigravity processes / time-based transitions when polling SSE
      const snapshot = await collectSnapshot(collectOpts);
      const projectsJson = JSON.stringify(snapshot.projects);
      if (projectsJson !== lastProjectsJson) {
        cachedSnapshot = snapshot;
        lastProjectsJson = projectsJson;
        broadcast(snapshot);
      }
      return cachedSnapshot;
    }

    lastSignature = signature;
    const snapshot = await collectSnapshot(collectOpts);
    const projectsJson = JSON.stringify(snapshot.projects);
    const changed = projectsJson !== lastProjectsJson;

    cachedSnapshot = snapshot;
    lastProjectsJson = projectsJson;

    if (changed && !force) {
      broadcast(snapshot);
    }

    return snapshot;
  }

  function triggerImmediatePush(): void {
    if (clients.size === 0) return;
    if (pushing) {
      pushPending = true;
      return;
    }
    pushing = true;
    void (async () => {
      try {
        do {
          pushPending = false;
          const snapshot = await collectSnapshot(collectOpts);
          const projectsJson = JSON.stringify(snapshot.projects);
          cachedSnapshot = snapshot;
          lastProjectsJson = projectsJson;
          broadcast(snapshot);
        } while (pushPending && clients.size > 0);
      } catch {
        // Keep SSE resilient
      } finally {
        pushing = false;
      }
    })();
  }

  function broadcast(snapshot: WorkshopSnapshot): void {
    const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
    for (const res of clients) {
      try {
        res.write(payload);
      } catch {
        clients.delete(res);
      }
    }
  }

  function startPolling(): void {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      if (polling || clients.size === 0) return;
      polling = true;
      void refreshSnapshot(false)
        .catch(() => {
          // Keep polling resilient
        })
        .finally(() => {
          polling = false;
        });
    }, pollIntervalMs);
    pollTimer.unref();
  }

  function stopPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);

    if (req.method === 'POST' && url.pathname === '/api/hook') {
      if (!isLocalAddress(req.socket.remoteAddress)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let responded = false;

      req.on('data', (chunk: Buffer | string) => {
        if (responded) return;
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > MAX_HOOK_BODY_BYTES) {
          responded = true;
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Payload too large' }));
          req.resume();
          return;
        }
        chunks.push(buf);
      });

      req.on('end', () => {
        if (responded) return;
        responded = true;

        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Empty body' }));
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Invalid JSON' }));
          return;
        }

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Expected JSON object' }));
          return;
        }

        const nowMs = options?.now ? options.now.getTime() : Date.now();
        const recorded = liveStore.recordHook(parsed, nowMs);
        res.writeHead(204);
        res.end();

        if (recorded) {
          triggerImmediatePush();
          if (notifier) {
            void notifier.handleHook(parsed, nowMs).catch(() => {});
          }
        }
      });

      req.on('error', () => {
        if (responded) return;
        responded = true;
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Request error' }));
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/notifications') {
      const enabled = notifier ? notifier.isEnabled() : fallbackNotificationsEnabled;
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ enabled }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/notifications') {
      if (!isLocalAddress(req.socket.remoteAddress)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }

      const origin = req.headers.origin;
      if (origin !== undefined && !ALLOWED_ORIGINS.has(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Forbidden origin' }));
        return;
      }

      const contentType = req.headers['content-type'];
      const mediaType =
        typeof contentType === 'string' ? contentType.split(';')[0]?.trim().toLowerCase() : '';
      if (mediaType !== 'application/json') {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Content-Type must be application/json' }));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let responded = false;

      req.on('data', (chunk: Buffer | string) => {
        if (responded) return;
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > MAX_HOOK_BODY_BYTES) {
          responded = true;
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Payload too large' }));
          req.resume();
          return;
        }
        chunks.push(buf);
      });

      req.on('end', () => {
        if (responded) return;
        responded = true;

        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Empty body' }));
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Invalid JSON' }));
          return;
        }

        if (
          !parsed ||
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          Object.keys(parsed).length !== 1 ||
          typeof (parsed as Record<string, unknown>).enabled !== 'boolean'
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Expected {"enabled": boolean}' }));
          return;
        }

        const enabled = (parsed as { enabled: boolean }).enabled;
        const apply = notifier
          ? notifier.setEnabled(enabled)
          : Promise.resolve().then(() => {
              fallbackNotificationsEnabled = enabled;
            });

        void apply
          .then(() => {
            res.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ enabled }));
          })
          .catch((err: unknown) => {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: String(err) }));
          });
      });

      req.on('error', () => {
        if (responded) return;
        responded = true;
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Request error' }));
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      void refreshSnapshot(true)
        .then((snapshot) => {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify(snapshot));
        })
        .catch((err: unknown) => {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: String(err) }));
        });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/day') {
      const now = options?.now ?? new Date();
      const range = dayRange(url.searchParams.get('date') ?? ledgerDate(now));
      const json = (status: number, body: unknown): void => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(body));
      };
      if (!range || range.startMs > now.getTime()) {
        json(400, { error: 'Expected date=YYYY-MM-DD, not in the future' });
        return;
      }
      void ledger
        .summarize(range, now)
        .then((summary) => json(200, summary))
        .catch((err: unknown) => json(500, { error: String(err) }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');
      clients.add(res);
      startPolling();

      void refreshSnapshot(true)
        .then((snapshot) => {
          if (clients.has(res)) {
            res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
          }
        })
        .catch(() => {
          // Next poll will retry
        });

      req.on('close', () => {
        clients.delete(res);
        if (clients.size === 0) {
          stopPolling();
        }
      });
      return;
    }

    const notFound = (): void => {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not found' }));
    };
    if (options?.webDir && req.method === 'GET' && !url.pathname.startsWith('/api/')) {
      void serveStatic(options.webDir, url.pathname, res).then((served) => {
        if (!served) notFound();
      });
      return;
    }
    notFound();
  });

  server.on('close', () => {
    stopPolling();
    notifier?.stop();
    for (const client of clients) {
      client.end();
    }
    clients.clear();
  });

  return server;
}

export function listen(server: http.Server): void {
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `[atolye] ${PORT} portu dolu: Atölye uygulaması ya da başka bir "npm run dev" açık. Önce onu kapat.`,
      );
    } else {
      console.error(`[atolye] ${err.message}`);
    }
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log(`[atolye] collector listening on http://${HOST}:${PORT}`);
  });
}

// ATOLYE_APP: bundled into the Mac app, where app.ts is the entry point
const isMain =
  !process.env.ATOLYE_APP &&
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const notifier = createNotifier({ settingsPath: getDefaultSettingsPath() });
  notifier.start();
  listen(createCollectorServer({ notifier }));
}
