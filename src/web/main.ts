import Phaser from 'phaser';
import type { WorkshopSnapshot } from '../shared/types.js';
import { subscribeWorkshopStream } from './data.js';
import { DEMO_FLOW_TIMING, isDemoMode, subscribeDemoStream } from './demo.js';
import { FLOOR_BG_HEX } from './game/draw.js';
import type { SeatMap } from './game/layout.js';
import { Ledger } from './ledger.js';
import { WorkshopSidePanel } from './game/panel.js';
import { EMPTY_MANIFEST, parseManifest, type SpriteManifest } from './game/sprites.js';
import { WorkshopScene, type DebugWorkerInfo } from './game/WorkshopScene.js';

declare global {
  interface Window {
    __atolye?: {
      game: Phaser.Game;
      workers: () => DebugWorkerInfo[];
    };
  }
}

const SEAT_STORAGE_KEY = 'atolye.seatMap.v2';
const demoMode = isDemoMode();

function getDeviceDpr(): number {
  return Math.min(3, Math.max(1, window.devicePixelRatio || 1));
}

function loadSeatMap(): SeatMap {
  if (demoMode) return {};
  try {
    const raw = window.localStorage.getItem(SEAT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const map: SeatMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const rec = v as Record<string, unknown>;
      if (
        typeof rec.seat === 'number' &&
        Number.isInteger(rec.seat) &&
        rec.seat >= 0 &&
        typeof rec.lastSeenMs === 'number' &&
        Number.isFinite(rec.lastSeenMs)
      ) {
        map[k] = { seat: rec.seat, lastSeenMs: rec.lastSeenMs };
      }
    }
    return map;
  } catch {
    return {};
  }
}

function saveSeatMap(seatMap: SeatMap): void {
  if (demoMode) return;
  try {
    window.localStorage.setItem(SEAT_STORAGE_KEY, JSON.stringify(seatMap));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

async function fetchSpriteManifest(): Promise<SpriteManifest> {
  try {
    const res = await fetch('/sprites/manifest.json', { cache: 'no-cache' });
    if (!res.ok) return EMPTY_MANIFEST;
    const data: unknown = await res.json();
    return parseManifest(data);
  } catch {
    return EMPTY_MANIFEST;
  }
}

const gameRoot = document.getElementById('game-root') as HTMLElement;
const bootOverlayEl = document.getElementById('boot-overlay');
const connEl = document.getElementById('conn-status') as HTMLElement;
const notifyToggleEl = document.getElementById('notify-toggle') as HTMLButtonElement | null;
const demoBadgeEl = document.getElementById('demo-badge');
const listOverlayEl = document.getElementById('list-overlay') as HTMLElement;
const sidePanelEl = document.getElementById('side-panel') as HTMLElement;

if (demoMode && demoBadgeEl) {
  demoBadgeEl.classList.remove('hidden');
}

let notificationsEnabled: boolean | null = null;
let notifyRequestPending = false;

function renderNotifyToggle(): void {
  if (!notifyToggleEl || demoMode || notificationsEnabled === null) return;
  notifyToggleEl.textContent = notificationsEnabled ? 'bildirim: açık' : 'bildirim: kapalı';
  notifyToggleEl.setAttribute('aria-pressed', notificationsEnabled ? 'true' : 'false');
  notifyToggleEl.classList.remove('hidden');
}

async function fetchNotificationState(): Promise<void> {
  if (!notifyToggleEl || demoMode) return;
  try {
    const res = await fetch('/api/notifications', { cache: 'no-store' });
    if (!res.ok) return;
    const data: unknown = await res.json();
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof (data as Record<string, unknown>).enabled === 'boolean'
    ) {
      notificationsEnabled = (data as { enabled: boolean }).enabled;
      renderNotifyToggle();
    }
  } catch {
    // Keep hidden while unknown
  }
}

if (!demoMode && notifyToggleEl) {
  void fetchNotificationState();
  notifyToggleEl.addEventListener('click', () => {
    if (notificationsEnabled === null || notifyRequestPending) return;
    const nextEnabled = !notificationsEnabled;
    notifyRequestPending = true;
    notifyToggleEl.disabled = true;

    void fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: nextEnabled }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data: unknown = await res.json();
        if (
          data &&
          typeof data === 'object' &&
          !Array.isArray(data) &&
          typeof (data as Record<string, unknown>).enabled === 'boolean'
        ) {
          notificationsEnabled = (data as { enabled: boolean }).enabled;
          renderNotifyToggle();
        }
      })
      .catch(() => {
        // Keep the old state on failure
      })
      .finally(() => {
        notifyRequestPending = false;
        notifyToggleEl.disabled = false;
      });
  });
}

const panel = new WorkshopSidePanel(sidePanelEl);
const ledger = new Ledger(document.getElementById('ledger') as HTMLElement, demoMode);
document.getElementById('ledger-button')?.addEventListener('click', () => ledger.toggle());

let activeScene: WorkshopScene | null = null;
let bufferedSnapshot: WorkshopSnapshot | null = null;

function handleSnapshot(snapshot: WorkshopSnapshot): void {
  panel.setSnapshot(snapshot);
  if (activeScene) {
    activeScene.applySnapshot(snapshot);
  } else {
    bufferedSnapshot = snapshot;
  }
}

if (demoMode) {
  connEl.textContent = 'demo';
  connEl.className = 'hud-conn connected';

  subscribeDemoStream({
    onSnapshot: handleSnapshot,
  });
} else {
  subscribeWorkshopStream({
    onStatus(status) {
      if (status === 'connected') {
        connEl.textContent = 'bağlı';
        connEl.className = 'hud-conn connected';
        if (notificationsEnabled === null) {
          void fetchNotificationState();
        }
      } else if (status === 'error') {
        connEl.textContent = 'yeniden bağlanıyor…';
        connEl.className = 'hud-conn error';
      } else {
        connEl.textContent = 'bağlanıyor…';
        connEl.className = 'hud-conn connecting';
      }
    },
    onSnapshot: handleSnapshot,
  });
}

void fetchSpriteManifest().then((manifest) => {
  const scene = new WorkshopScene(
    loadSeatMap(),
    {
      onSelectStation(projectPath) {
        panel.selectStation(projectPath);
      },
      onSelectActor(projectPath, sessionId, helperId) {
        panel.selectActor(projectPath, sessionId, helperId);
      },
      onOpenLedger() {
        ledger.open();
      },
      onClearSelection() {
        panel.close();
      },
      onSeatMapChange(seatMap) {
        saveSeatMap(seatMap);
      },
      onFirstSnapshotDrawn() {
        bootOverlayEl?.remove();
      },
      ...(demoMode ? { flowTiming: DEMO_FLOW_TIMING } : {}),
    },
    manifest,
  );
  activeScene = scene;

  const initialDpr = getDeviceDpr();

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: gameRoot,
    backgroundColor: FLOOR_BG_HEX,
    antialias: true,
    pixelArt: false,
    roundPixels: false,
    render: {
      antialias: true,
      pixelArt: false,
      roundPixels: false,
      mipmapFilter: 'LINEAR_MIPMAP_LINEAR',
    },
    audio: { noAudio: true },
    scale: {
      mode: Phaser.Scale.NONE,
      width: Math.max(1, Math.round(window.innerWidth * initialDpr)),
      height: Math.max(1, Math.round(window.innerHeight * initialDpr)),
      zoom: 1 / initialDpr,
    },
    scene: [scene],
  });

  if (demoMode) {
    window.__atolye = {
      game,
      workers: () => scene.getWorkersDebugInfo(),
    };
  }

  window.addEventListener('resize', () => {
    const dpr = getDeviceDpr();
    const w = Math.max(1, Math.round(window.innerWidth * dpr));
    const h = Math.max(1, Math.round(window.innerHeight * dpr));
    game.scale.setZoom(1 / dpr);
    game.scale.resize(w, h);
    scene.handleViewportResize(dpr);
  });

  if (bufferedSnapshot) {
    const snap = bufferedSnapshot;
    bufferedSnapshot = null;
    scene.applySnapshot(snap);
  }
});

window.setInterval(() => {
  panel.refreshTimestamps();
}, 15_000);

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (ledger.isOpen()) {
      ledger.close();
      return;
    }
    panel.close();
    listOverlayEl.classList.add('hidden');
  } else if (event.key === 'd' || event.key === 'D') {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    ledger.toggle();
  } else if (event.key === 'l' || event.key === 'L') {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    listOverlayEl.classList.toggle('hidden');
  }
});
