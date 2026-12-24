import type { WorkshopSnapshot } from '../shared/types.js';

export type ConnectionState = 'connecting' | 'connected' | 'error';

export interface StreamHandlers {
  onSnapshot: (snapshot: WorkshopSnapshot) => void;
  onStatus?: (status: ConnectionState) => void;
}

export function subscribeWorkshopStream(
  handlers: StreamHandlers,
  url = '/api/stream',
): () => void {
  handlers.onStatus?.('connecting');
  const source = new EventSource(url);

  source.onopen = () => {
    handlers.onStatus?.('connected');
  };

  source.onmessage = (event: MessageEvent<string>) => {
    try {
      const snapshot = JSON.parse(event.data) as WorkshopSnapshot;
      handlers.onSnapshot(snapshot);
    } catch {
      // Ignore malformed SSE frame
    }
  };

  source.onerror = () => {
    handlers.onStatus?.('error');
  };

  return () => {
    source.close();
  };
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'bilinmeyen';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec} sn önce`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} sa önce`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} gün önce`;
}
