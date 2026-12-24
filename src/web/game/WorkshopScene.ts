import Phaser from 'phaser';
import type { WorkshopSnapshot } from '../../shared/types.js';
import {
  SPRITE_MANIFEST_REGISTRY_KEY,
  UI_FONT_FAMILY,
  applyWorkerSpriteFrame,
  depthForY,
  drawBubble,
  drawBundleStack,
  drawHangingCoat,
  drawIronStation,
  drawLedger,
  drawLongTable,
  drawMachineSeat,
  drawPieceStack,
  drawQcCoat,
  drawRoom,
  drawSlidingPiece,
  drawSteamPuff,
  drawWallTable,
  drawWorker,
  hasAnyWorkerPoseSheet,
  shouldShowBubble,
  updateWallClock,
  type BundleVisual,
  type ClockVisual,
  type HangingCoatVisual,
  type MachineSeatVisual,
  type WorkerDrawInput,
  type WorkerVisual,
} from './draw.js';
import {
  BUNDLE_FADE_MS,
  applyFlowSnapshot,
  createFlowState,
  mergeFlowSeats,
  notifyArrival,
  stepFlow,
  type FlowEvent,
  type FlowPose,
  type FlowState,
  type FlowTimingOptions,
  type FlowWorkerState,
  type WorkerFlowPhase,
} from './flow.js';
import {
  HUD_TOP_MARGIN,
  MAX_CSS_ZOOM,
  MIN_CSS_ZOOM,
  computeCameraFitCssZoom,
  computeWorkshopLayout,
  type BundleStackLayout,
  type HangingCoatLayout,
  type MachineSeatLayout,
  type SeatMap,
  type WorkshopLayout,
} from './layout.js';
import {
  BROWN_TABLE_U0,
  MACHINE_TABLE_U0,
  SEATED_WORKER_LIFT_WORLD_Y,
  computeRoomPath,
  computeSlotFootprint,
  type FloorPoint,
} from './room.js';
import {
  EMPTY_MANIFEST,
  assignWorkerVariants,
  directionFromDelta,
  iconsFrameSize,
  isPoseSheetKey,
  poseSheetFrameSize,
  spriteEntries,
  type SpriteKey,
  type SpriteManifest,
  type SpriteManifestEntry,
  type WalkDirection,
  type WorkerVariant,
} from './sprites.js';
import type { BubbleKind, StationZone, WorkerPose } from './station.js';

export interface WorkshopSceneCallbacks {
  onSelectStation: (projectPath: string) => void;
  onSelectActor: (projectPath: string, sessionId: string, helperId?: string) => void;
  onOpenLedger: () => void;
  onClearSelection: () => void;
  onSeatMapChange: (seatMap: SeatMap) => void;
  onFirstSnapshotDrawn?: () => void;
  flowTiming?: FlowTimingOptions;
}

export interface DebugWorkerInfo {
  id: string;
  x: number;
  y: number;
  u: number;
  scale: number;
  pose: FlowPose;
  phase: WorkerFlowPhase;
  variant: WorkerVariant | null;
}

interface WorkerEntry {
  id: string;
  projectPath: string;
  displayName: string;
  sessionId: string;
  helperId?: string;
  seatIndex?: number;
  breakSeatIndex?: number;
  station: StationZone | 'loiter';
  phase: WorkerFlowPhase;
  pose: FlowPose;
  handUp: boolean;
  carrying: boolean;
  carryingColorHex?: number;
  seatedAtDesk: boolean;
  isOrchestratorMain: boolean;
  showFootLabel: boolean;
  variant: WorkerVariant | null;
  direction: WalkDirection;
  walkStep: 0 | 1;
  curU: number;
  curY: number;
  targetU: number;
  targetY: number;
  targetX: number;
  visual: WorkerVisual;
  signature: string;
  bubble: Phaser.GameObjects.Container | null;
  bubbleKind: BubbleKind | null;
  walking: boolean;
  walkToken: number;
  walkAnimMs: number;
  effectTimerMs: number;
  phaseOffset: number;
}

const ZOOM_NOTCH_FACTOR = 1.12;
const WALK_SPEED_PX_S = 145;
const WALK_FRAME_MS = 160;
const FLOW_STEP_INTERVAL_MS = 250;
const CLOCK_UPDATE_INTERVAL_MS = 5_000;

const WALKING_FLOW_PHASES: ReadonlySet<WorkerFlowPhase> = new Set([
  'helper_to_orchestrator',
  'helper_to_machine',
  'helper_to_ortaci',
  'carrying_to_middle',
  'returning_from_middle',
  'walking_to_tea_corner',
  'walking_tea_to_seat',
  'walking_to_break',
  'returning_from_break',
  'walking_loiter',
  'leaving_front',
]);

export class WorkshopScene extends Phaser.Scene {
  private readonly callbacks: WorkshopSceneCallbacks;
  private readonly manifest: SpriteManifest;
  private seatMap: SeatMap;
  private pendingSnapshot: WorkshopSnapshot | null = null;
  private lastSnapshot: WorkshopSnapshot | null = null;
  private firstSnapshotDrawn = false;
  private ready = false;
  private userAdjustedCamera = false;
  private dpr =
    typeof window !== 'undefined'
      ? Math.min(3, Math.max(1, window.devicePixelRatio || 1))
      : 1;

  private roomContainer: Phaser.GameObjects.Container | null = null;
  private wallClock: ClockVisual | null = null;
  private clockAccumulatorMs = 0;
  private furnitureObjects: Phaser.GameObjects.GameObject[] = [];
  private pieceObjects: Phaser.GameObjects.GameObject[] = [];
  private droppedBundleVisuals: Array<{
    visual: BundleVisual;
    createdAtMs: number;
    expiresAtMs: number;
  }> = [];
  private worldWidth = 0;
  private worldHeight = 0;

  private currentLayout: WorkshopLayout | null = null;
  private flowState: FlowState = createFlowState();
  private stepAccumulatorMs = 0;

  private machineVisuals = new Map<number, { data: MachineSeatLayout; visual: MachineSeatVisual }>();
  private bundleVisuals: BundleVisual[] = [];
  private coatVisuals: HangingCoatVisual[] = [];
  private readonly workers = new Map<string, WorkerEntry>();
  private assignedVariants = new Map<string, WorkerVariant>();
  private readonly previousStates = new Map<string, { station: StationZone; pose: WorkerPose }>();

  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private camStartScrollX = 0;
  private camStartScrollY = 0;
  private hitInteractiveOnDown = false;

  constructor(
    initialSeatMap: SeatMap,
    callbacks: WorkshopSceneCallbacks,
    manifest: SpriteManifest = EMPTY_MANIFEST,
  ) {
    super('WorkshopScene');
    this.seatMap = { ...initialSeatMap };
    this.callbacks = callbacks;
    this.manifest = manifest;
  }

  getWorkersDebugInfo(): DebugWorkerInfo[] {
    const room = this.currentLayout?.room;
    const out: DebugWorkerInfo[] = [];
    for (const entry of this.workers.values()) {
      const x = entry.visual.container.x;
      const y = entry.visual.container.y;
      const u = room ? room.uFromXY(x, y) : entry.curU;
      const scale = room ? room.workerScale(y) : entry.visual.container.scaleX;
      out.push({
        id: entry.id,
        x: Math.round(x),
        y: Math.round(y),
        u: Math.round(u * 1000) / 1000,
        scale: Math.round(scale * 1000) / 1000,
        pose: entry.pose,
        phase: entry.phase,
        variant: entry.variant,
      });
    }
    return out;
  }

  preload(): void {
    const entries = spriteEntries(this.manifest);
    this.registry.set(SPRITE_MANIFEST_REGISTRY_KEY, entries);
    for (const [key, entry] of entries) {
      const url = `/sprites/${entry.file}`;
      if (key === 'icons') {
        const frame = iconsFrameSize(entry);
        if (frame) {
          this.load.spritesheet('icons', url, {
            frameWidth: frame.frameWidth,
            frameHeight: frame.frameHeight,
          });
        }
      } else if (isPoseSheetKey(key)) {
        const frame = poseSheetFrameSize(entry);
        if (frame) {
          this.load.spritesheet(key, url, {
            frameWidth: frame.frameWidth,
            frameHeight: frame.frameHeight,
          });
        }
      } else {
        this.load.image(key, url);
      }
    }
  }

  handleViewportResize(nextDpr: number): void {
    this.dpr = Math.min(3, Math.max(1, nextDpr));
    if (!this.ready) return;
    this.recomputeForViewportResize();
  }

  create(): void {
    this.ready = true;
    this.setupCameraControls();

    this.scale.on('resize', () => {
      this.recomputeForViewportResize();
    });

    const viewport = this.getViewportCssSize();
    const emptyLayout = computeWorkshopLayout(
      { generatedAt: new Date().toISOString(), projects: [] },
      this.seatMap,
      { sprites: this.getManifestEntries(), ...viewport },
    );
    this.currentLayout = emptyLayout;
    this.renderRoomAndFurniture(emptyLayout);
    this.fitCameraToRoom();

    if (this.pendingSnapshot) {
      const snap = this.pendingSnapshot;
      this.pendingSnapshot = null;
      this.applySnapshot(snap);
    }
  }

  private getViewportCssSize(): { viewportCssWidth: number; viewportCssHeight: number } {
    const cam = this.cameras?.main;
    if (cam && cam.width > 0 && cam.height > 0) {
      return {
        viewportCssWidth: cam.width / this.dpr,
        viewportCssHeight: cam.height / this.dpr,
      };
    }
    if (typeof window !== 'undefined') {
      return {
        viewportCssWidth: window.innerWidth,
        viewportCssHeight: window.innerHeight,
      };
    }
    return { viewportCssWidth: 0, viewportCssHeight: 0 };
  }

  private recomputeForViewportResize(): void {
    if (this.lastSnapshot) {
      this.applySnapshot(this.lastSnapshot);
    } else {
      const viewport = this.getViewportCssSize();
      const emptyLayout = computeWorkshopLayout(
        { generatedAt: new Date().toISOString(), projects: [] },
        this.seatMap,
        { sprites: this.getManifestEntries(), ...viewport },
      );
      this.currentLayout = emptyLayout;
      this.renderRoomAndFurniture(emptyLayout);
    }
    if (!this.userAdjustedCamera) {
      this.fitCameraToRoom();
    } else {
      this.updateCameraBounds(false);
      this.updateAllTextResolutions();
    }
  }

  applySnapshot(snapshot: WorkshopSnapshot): void {
    if (!this.ready) {
      this.pendingSnapshot = snapshot;
      return;
    }

    this.lastSnapshot = snapshot;
    const nowMs = Date.now();
    const viewport = this.getViewportCssSize();
    const baseLayout = computeWorkshopLayout(snapshot, this.seatMap, {
      previousStates: this.previousStates,
      sprites: this.getManifestEntries(),
      ...viewport,
    });
    this.seatMap = baseLayout.seatMap;
    this.callbacks.onSeatMapChange(this.seatMap);

    const activeIds = new Set(baseLayout.workers.map((w) => w.id));
    for (const id of [...this.previousStates.keys()]) {
      if (!activeIds.has(id)) {
        this.previousStates.delete(id);
      }
    }
    for (const w of baseLayout.workers) {
      if (w.station !== 'loiter') {
        this.previousStates.set(w.id, { station: w.station, pose: w.pose });
      }
    }

    const flowRes = applyFlowSnapshot(
      this.flowState,
      snapshot,
      baseLayout,
      nowMs,
      this.callbacks.flowTiming,
    );
    this.flowState = flowRes.state;

    const layout = mergeFlowSeats(baseLayout, this.flowState);
    this.currentLayout = layout;

    const sizeChanged =
      layout.worldWidth !== this.worldWidth || layout.worldHeight !== this.worldHeight;

    this.renderRoomAndFurniture(layout);
    this.renderPieces(layout);
    this.renderDroppedBundles(layout, nowMs);
    this.handleFlowEvents(flowRes.events, layout);
    this.syncFlowWorkers(layout);

    if (sizeChanged && !this.userAdjustedCamera) {
      this.fitCameraToRoom();
    } else if (sizeChanged) {
      this.updateCameraBounds(false);
    }
    this.updateAllTextResolutions();

    if (!this.firstSnapshotDrawn) {
      this.firstSnapshotDrawn = true;
      this.callbacks.onFirstSnapshotDrawn?.();
    }
  }

  update(time: number, delta: number): void {
    const t = time * 0.001;
    const nowMs = Date.now();

    if (this.wallClock) {
      this.clockAccumulatorMs += delta;
      if (this.clockAccumulatorMs >= CLOCK_UPDATE_INTERVAL_MS) {
        this.clockAccumulatorMs = 0;
        updateWallClock(this.wallClock, new Date(nowMs));
      }
    }

    if (this.currentLayout) {
      this.stepAccumulatorMs += delta;
      if (this.stepAccumulatorMs >= FLOW_STEP_INTERVAL_MS) {
        this.stepAccumulatorMs = 0;
        const prevBundleCount = this.flowState.droppedBundles.length;
        const stepRes = stepFlow(
          this.flowState,
          this.currentLayout,
          nowMs,
          this.callbacks.flowTiming,
        );
        this.flowState = stepRes.state;
        if (stepRes.events.length > 0) {
          this.handleFlowEvents(stepRes.events, this.currentLayout);
        }
        this.syncFlowWorkers(this.currentLayout);
        if (this.flowState.droppedBundles.length !== prevBundleCount) {
          this.renderDroppedBundles(this.currentLayout, nowMs);
        }
      }
    }

    for (const item of this.droppedBundleVisuals) {
      const remaining = Math.max(0, item.expiresAtMs - nowMs);
      const ratio = Math.min(1, remaining / BUNDLE_FADE_MS);
      const alpha = ratio > 0.2 ? 1 : Math.max(0.1, ratio / 0.2);
      item.visual.container.setAlpha(alpha);
    }

    const seatedSeats = new Set<number>();
    for (const entry of this.workers.values()) {
      const activeSeat = entry.seatedAtDesk ? (entry.breakSeatIndex ?? entry.seatIndex) : undefined;
      if (!entry.walking && activeSeat !== undefined) {
        seatedSeats.add(activeSeat);
      }
    }

    const hasPoseSheets = hasAnyWorkerPoseSheet(this);
    for (const [seatIndex, item] of this.machineVisuals) {
      item.visual.chairContainer.setVisible(!(hasPoseSheets && seatedSeats.has(seatIndex)));
    }

    const room = this.currentLayout?.room;
    for (const entry of this.workers.values()) {
      const cx = entry.visual.container.x;
      const cy = entry.visual.container.y;

      // Continuous perspective scale & depth sort by floor y
      if (room) {
        const ws = room.workerScale(cy);
        entry.visual.container.setScale(ws);
        entry.curU = room.uFromXY(cx, cy);
        entry.curY = cy;
      }
      // An ironer stands left of the table and reaches over it, so draw him above the table front (y1)
      const atIron = room && entry.pose === 'ironing' && !entry.walking && !entry.handUp;
      entry.visual.container.setDepth(depthForY(atIron ? cy + 60 * room.scale(cy) : cy));
      entry.visual.hoverLabel.setPosition(
        Math.round(cx),
        Math.round(cy + entry.visual.hoverLabelOffsetY),
      );

      const p = t + entry.phaseOffset;
      // Keep every seated pose AND arriving/leaving behind a machine table at the same raised seat height
      let desiredLift = entry.seatedAtDesk ? -SEATED_WORKER_LIFT_WORLD_Y : 0;
      if (!entry.seatedAtDesk && entry.curU > BROWN_TABLE_U0) {
        const blend = Math.max(
          0,
          Math.min(1, (entry.curU - BROWN_TABLE_U0) / (MACHINE_TABLE_U0 - BROWN_TABLE_U0)),
        );
        desiredLift = -SEATED_WORKER_LIFT_WORLD_Y * blend;
      }
      const liftDelta = desiredLift - entry.visual.baseSeatLift;
      entry.visual.bodyGroup.y = liftDelta;

      if (entry.walking) {
        entry.walkAnimMs += delta;
        const nextStep = (Math.floor(entry.walkAnimMs / WALK_FRAME_MS) % 2) as 0 | 1;
        if (entry.visual.spriteImage && entry.variant) {
          if (nextStep !== entry.walkStep) {
            entry.walkStep = nextStep;
            applyWorkerSpriteFrame(this, entry.visual.spriteImage, entry.variant, entry.pose, {
              handUp: entry.handUp,
              walking: true,
              carrying: entry.carrying,
              direction: entry.direction,
              walkStep: entry.walkStep,
              isOrtaci: entry.isOrchestratorMain,
              seatedTea: false,
            });
          }
        } else {
          entry.visual.bodyGroup.y = liftDelta - Math.abs(Math.sin(p * 14)) * 3;
        }
      } else {
        const pose = entry.pose;
        if (pose === 'sewing' && !entry.handUp) {
          entry.visual.bodyGroup.y = liftDelta + Math.round(Math.sin(p * 12));
        } else if (pose === 'ironing' && !entry.handUp) {
          entry.effectTimerMs += delta;
          if (entry.effectTimerMs >= 650) {
            entry.effectTimerMs = 0;
            const s = room ? room.scale(cy) : 1;
            this.spawnSteamPuff(cx + 22 * s, cy + entry.visual.effectOffsetY, 0.42 * s);
          }
        } else if (pose === 'smoking') {
          entry.effectTimerMs += delta;
          if (entry.effectTimerMs >= 1100) {
            entry.effectTimerMs = 0;
            const s = room ? room.scale(cy) : 1;
            this.spawnSteamPuff(cx + 8 * s, cy + entry.visual.effectOffsetY - 10 * s, 0.3 * s);
          }
        }
      }

      if (entry.bubble && entry.bubbleKind) {
        const showBubble = shouldShowBubble(entry.bubbleKind, entry.walking, false);
        entry.bubble.setVisible(showBubble);
        if (showBubble) {
          const baseX = cx + entry.visual.bubbleOffsetX;
          const baseY = cy + entry.visual.bubbleOffsetY;
          const bob =
            entry.bubbleKind === 'waiting_approval'
              ? -Math.abs(Math.sin(p * 6)) * 4
              : Math.sin(p * 2.8) * 2;
          entry.bubble.setPosition(Math.round(baseX), Math.round(baseY + bob));
        }
      }
    }
  }

  private getManifestEntries(): ReadonlyMap<SpriteKey, SpriteManifestEntry> | undefined {
    return this.registry.get(SPRITE_MANIFEST_REGISTRY_KEY) as
      | Map<SpriteKey, SpriteManifestEntry>
      | undefined;
  }

  private renderRoomAndFurniture(layout: WorkshopLayout): void {
    if (
      !this.roomContainer ||
      this.worldWidth !== layout.worldWidth ||
      this.worldHeight !== layout.worldHeight
    ) {
      this.worldWidth = layout.worldWidth;
      this.worldHeight = layout.worldHeight;
      if (this.roomContainer) {
        this.roomContainer.destroy(true);
      }
      const drawn = drawRoom(this, layout);
      this.roomContainer = drawn.container;
      this.wallClock = drawn.clock;
    }

    for (const obj of this.furnitureObjects) {
      obj.destroy(true);
    }
    this.furnitureObjects = [];

    for (const item of this.machineVisuals.values()) {
      item.visual.rowContainer.destroy(true);
      item.visual.machineContainer.destroy(true);
      item.visual.chairContainer.destroy(true);
      item.visual.labelText?.destroy(true);
      item.visual.fullHoverLabel?.destroy(true);
    }
    this.machineVisuals.clear();

    for (const b of this.bundleVisuals) {
      b.container.destroy(true);
      b.hoverLabel.destroy(true);
    }
    this.bundleVisuals = [];

    for (const c of this.coatVisuals) {
      c.container.destroy(true);
      c.hoverLabel.destroy(true);
    }
    this.coatVisuals = [];

    const room = layout.room;

    // Long middle tables & right continuous wall table
    this.furnitureObjects.push(drawLongTable(this, layout.qcTable, room));
    this.furnitureObjects.push(drawLongTable(this, layout.ortaciTable, room));
    this.furnitureObjects.push(drawWallTable(this, layout.wallTable, room));

    // 4 ironing tables along the left wall
    for (const iron of layout.ironStations) {
      this.furnitureObjects.push(drawIronStation(this, iron, room));
    }

    // QC coats lying flat on QC table
    for (const qcCoat of layout.qcCoats) {
      this.furnitureObjects.push(drawQcCoat(this, qcCoat, room, layout.qcTable.y1));
    }

    // Machine rows (10..14)
    const wallTableDepthY = layout.wallTable.y1;
    for (const seat of layout.machines) {
      const visual = drawMachineSeat(this, seat, room, wallTableDepthY);
      if (visual.hitArea && seat.projectPath) {
        const path = seat.projectPath;
        visual.hitArea.on('pointerover', () => {
          visual.fullHoverLabel?.setVisible(true);
        });
        visual.hitArea.on('pointerout', () => {
          visual.fullHoverLabel?.setVisible(false);
        });
        visual.hitArea.on('pointerdown', () => {
          this.hitInteractiveOnDown = true;
        });
        visual.hitArea.on('pointerup', () => {
          if (!this.dragMoved) {
            this.callbacks.onSelectStation(path);
          }
        });
      }
      this.machineVisuals.set(seat.seatIndex, { data: seat, visual });
    }

    // Bundles on the ortacı table
    for (const bundle of layout.bundles) {
      this.bundleVisuals.push(this.createBundleVisual(bundle, room, layout.ortaciTable.y1));
    }

    const book = drawLedger(this, room, layout.ortaciTable.y1);
    book.hitArea.on('pointerover', () => book.hoverLabel.setVisible(true));
    book.hitArea.on('pointerout', () => book.hoverLabel.setVisible(false));
    book.hitArea.on('pointerdown', () => {
      this.hitInteractiveOnDown = true;
    });
    book.hitArea.on('pointerup', () => {
      if (!this.dragMoved) this.callbacks.onOpenLedger();
    });
    this.furnitureObjects.push(book.container, book.hoverLabel);

    // Hanging coats on back-wall rail
    for (const coat of layout.coats) {
      this.coatVisuals.push(this.createCoatVisual(coat, room));
    }
    if (layout.coatOverflow > 0) {
      const railEndX = room.x(layout.coatRail.u1, layout.coatRail.y) + 18;
      const railTopY = layout.coatRail.y - 62 * room.scale(layout.coatRail.y);
      const ov = this.add
        .text(railEndX, railTopY, `+${layout.coatOverflow}`, {
          fontFamily: UI_FONT_FAMILY,
          fontSize: '11px',
          fontStyle: '600',
          color: '#5a636e',
        })
        .setOrigin(0, 0.5);
      ov.setDepth(depthForY(layout.coatRail.y + 1));
      this.furnitureObjects.push(ov);
    }

    // Front overflow text for sessions beyond the 26-man cap
    if (layout.sessionOverflow > 0) {
      const ovText = this.add
        .text(room.cx + room.frontHalfW * 0.94, room.frontY - 18, `+${layout.sessionOverflow} oturum daha`, {
          fontFamily: UI_FONT_FAMILY,
          fontSize: '12px',
          fontStyle: '500',
          color: '#4b5563',
        })
        .setOrigin(1, 0.5);
      ovText.setDepth(depthForY(room.frontY + 10));
      this.furnitureObjects.push(ovText);
    }
  }

  private renderPieces(layout: WorkshopLayout): void {
    for (const obj of this.pieceObjects) {
      obj.destroy(true);
    }
    this.pieceObjects = [];

    const room = layout.room;
    const wallDepthY = layout.wallTable.y1 + 1;
    for (const seat of layout.machines) {
      const pieces = this.flowState.piecesBySeat[seat.seatIndex];
      if (!pieces) continue;
      const topY = room.tableTopY(seat.y) - 4 * seat.workerScale;

      if (pieces.incoming > 0) {
        const stack = drawPieceStack(
          this,
          seat.brownX,
          topY,
          pieces.incoming,
          pieces.colorHex,
          seat.workerScale,
          seat.y + 0.25,
        );
        if (stack) this.pieceObjects.push(stack);
      }
      if (pieces.done > 0) {
        const stack = drawPieceStack(
          this,
          seat.doneStackX,
          topY,
          pieces.done,
          pieces.colorHex,
          seat.workerScale * 0.75,
          wallDepthY + seat.seatIndex * 0.01,
        );
        if (stack) this.pieceObjects.push(stack);
      }
    }
  }

  private renderDroppedBundles(layout: WorkshopLayout, nowMs: number): void {
    for (const item of this.droppedBundleVisuals) {
      item.visual.container.destroy(true);
      item.visual.hoverLabel.destroy(true);
    }
    this.droppedBundleVisuals = [];

    const bundles = this.flowState.droppedBundles;
    if (bundles.length === 0) return;

    const room = layout.room;
    const ortaciCenterU = (layout.ortaciTable.u0 + layout.ortaciTable.u1) / 2;
    bundles.forEach((b, idx) => {
      const y =
        bundles.length === 1
          ? 690
          : Math.round(480 + ((890 - 480) * idx) / (bundles.length - 1));
      const remaining = Math.max(0, b.expiresAtMs - nowMs);
      const ratio = Math.min(1, remaining / BUNDLE_FADE_MS);
      const alpha = ratio > 0.2 ? 1 : Math.max(0.1, ratio / 0.2);

      const layoutBundle: BundleStackLayout = {
        projectPath: b.projectPath,
        displayName: b.displayName,
        count: 3,
        colorHex: b.colorHex,
        u: ortaciCenterU,
        y,
        x: room.x(ortaciCenterU, y),
      };
      const visual = this.createBundleVisual(layoutBundle, room, layout.ortaciTable.y1, alpha);
      this.droppedBundleVisuals.push({
        visual,
        createdAtMs: b.createdAtMs,
        expiresAtMs: b.expiresAtMs,
      });
    });
  }

  private handleFlowEvents(events: FlowEvent[], layout: WorkshopLayout): void {
    const room = layout.room;
    for (const ev of events) {
      if (ev.type === 'sew_piece' && ev.movedPiece) {
        const seat = layout.machines[ev.seatIndex];
        if (seat) {
          const piece = drawSlidingPiece(
            this,
            seat.brownX,
            room.tableTopY(seat.y) - 6 * seat.scale,
            ev.colorHex,
            seat.workerScale,
          );
          this.tweens.add({
            targets: piece,
            x: seat.doneStackX,
            duration: 420,
            ease: 'Sine.easeInOut',
            onComplete: () => piece.destroy(),
          });
        }
      }
    }
  }

  private createBundleVisual(
    bundle: BundleStackLayout,
    room: WorkshopLayout['room'],
    tableDepthY: number,
    alpha = 1,
  ): BundleVisual {
    const visual = drawBundleStack(this, bundle, room, tableDepthY, alpha);
    visual.hitArea.on('pointerover', () => visual.hoverLabel.setVisible(true));
    visual.hitArea.on('pointerout', () => visual.hoverLabel.setVisible(false));
    visual.hitArea.on('pointerdown', () => {
      this.hitInteractiveOnDown = true;
    });
    visual.hitArea.on('pointerup', () => {
      if (!this.dragMoved) this.callbacks.onSelectStation(bundle.projectPath);
    });
    return visual;
  }

  private createCoatVisual(
    coat: HangingCoatLayout,
    room: WorkshopLayout['room'],
  ): HangingCoatVisual {
    const visual = drawHangingCoat(this, coat, room);
    visual.hitArea.on('pointerover', () => visual.hoverLabel.setVisible(true));
    visual.hitArea.on('pointerout', () => visual.hoverLabel.setVisible(false));
    visual.hitArea.on('pointerdown', () => {
      this.hitInteractiveOnDown = true;
    });
    visual.hitArea.on('pointerup', () => {
      if (!this.dragMoved) this.callbacks.onSelectStation(coat.projectPath);
    });
    return visual;
  }

  private workerSignature(w: FlowWorkerState): string {
    return `${w.pose}|${w.handUp}|${w.bubble ?? ''}|${w.colorHex}|${w.projectColorHex}|${w.carrying}|${w.carryingColorHex ?? ''}|${w.seatedAtDesk}|${w.title}`;
  }

  private toDrawInput(
    w: FlowWorkerState,
    x: number,
    y: number,
    scale: number,
    variant?: WorkerVariant | null,
  ): WorkerDrawInput {
    const showFootLabel = !w.seatedAtDesk;
    const layout = this.currentLayout;
    const fp = layout
      ? computeSlotFootprint(
          layout.room,
          layout.room.uFromXY(x, y),
          y,
          layout.furnitureBoxes,
        )
      : null;
    const input: WorkerDrawInput = {
      id: w.id,
      displayName: w.displayName,
      title: w.title,
      colorHex: w.colorHex,
      projectColorHex: w.projectColorHex,
      pose: w.pose,
      handUp: w.handUp,
      x,
      y,
      scale,
      footLabelFontPx: fp ? fp.fontPx : 11,
      footLabelMaxChars: fp ? fp.maxChars : 12,
      footLabelOffsetX: fp ? fp.nameCenterX - fp.x : 0,
      carrying: w.carrying,
      isOrchestratorMain: w.isOrchestratorMain,
      showFootLabel,
      seatedAtDesk: w.seatedAtDesk,
    };
    if (w.carryingColorHex !== undefined) input.carryingColorHex = w.carryingColorHex;
    if (variant !== undefined) input.variant = variant;
    return input;
  }

  private getAvailableSpriteSet(): Set<SpriteKey> {
    const map = this.getManifestEntries();
    const set = new Set<SpriteKey>();
    if (map) {
      for (const key of map.keys()) {
        if (this.textures.exists(key)) set.add(key);
      }
    }
    return set;
  }

  private destroyWorkerEntry(entry: WorkerEntry): void {
    this.tweens.killTweensOf(entry.visual.container);
    entry.visual.container.destroy(true);
    entry.visual.hoverLabel.destroy(true);
    entry.bubble?.destroy(true);
  }

  private syncFlowWorkers(layout: WorkshopLayout): void {
    const flowWorkers = Object.values(this.flowState.workers);
    const nextIds = new Set(flowWorkers.map((w) => w.id));

    for (const [id, entry] of this.workers) {
      if (!nextIds.has(id)) {
        this.destroyWorkerEntry(entry);
        this.workers.delete(id);
      }
    }

    this.assignedVariants = assignWorkerVariants(
      flowWorkers.map((w) => ({
        id: w.id,
        isOrtaci: w.isOrchestratorMain,
        x: w.targetX,
        y: w.targetY,
      })),
      this.assignedVariants,
      this.getAvailableSpriteSet(),
    );

    const room = layout.room;
    for (const fw of flowWorkers) {
      const sig = this.workerSignature(fw);
      const existing = this.workers.get(fw.id);

      if (!existing) {
        const entry = this.createWorkerEntry(fw, sig, fw.targetU, fw.targetY, false, 'down', room);
        this.workers.set(fw.id, entry);
        continue;
      }

      const curX = existing.visual.container.x;
      const curY = existing.visual.container.y;
      const curU = room.uFromXY(curX, curY);
      const targetChanged =
        Math.hypot(fw.targetX - existing.targetX, fw.targetY - existing.targetY) >= 4;
      const needsWalk = Math.hypot(fw.targetX - curX, fw.targetY - curY) >= 4;

      if (needsWalk && (!existing.walking || targetChanged)) {
        this.destroyWorkerEntry(existing);
        const floorPath = computeRoomPath(
          { u: curU, y: curY },
          { u: fw.targetU, y: fw.targetY },
          room,
          layout.furnitureBoxes,
        );
        const firstScreen = floorPath[0]
          ? room.project(floorPath[0].u, floorPath[0].y)
          : { x: fw.targetX, y: fw.targetY };
        const initialDir = directionFromDelta(firstScreen.x - curX, firstScreen.y - curY);

        const walkingEntry = this.createWorkerEntry(fw, sig, curU, curY, true, initialDir, room);
        walkingEntry.walking = true;
        walkingEntry.walkToken = existing.walkToken + 1;
        this.workers.set(fw.id, walkingEntry);
        this.walkAlongPath(fw.id, walkingEntry.walkToken, floorPath, 0);
      } else if (!existing.walking && WALKING_FLOW_PHASES.has(fw.phase)) {
        // Already at destination for a walking phase (zero-distance walk): settle arrival immediately
        const nowMs = Date.now();
        const arrivedRes = notifyArrival(
          this.flowState,
          fw.id,
          layout,
          nowMs,
          this.callbacks.flowTiming,
        );
        this.flowState = arrivedRes.state;
        const settled = this.flowState.workers[fw.id];
        this.destroyWorkerEntry(existing);
        if (!settled) {
          this.workers.delete(fw.id);
        } else {
          const settledSig = this.workerSignature(settled);
          const rebuilt = this.createWorkerEntry(
            settled,
            settledSig,
            curU,
            curY,
            false,
            'down',
            room,
          );
          rebuilt.walkToken = existing.walkToken;
          this.workers.set(fw.id, rebuilt);
        }
      } else if (!existing.walking && existing.signature !== sig) {
        this.destroyWorkerEntry(existing);
        const rebuilt = this.createWorkerEntry(fw, sig, fw.targetU, fw.targetY, false, 'down', room);
        rebuilt.walkToken = existing.walkToken;
        this.workers.set(fw.id, rebuilt);
      } else {
        existing.phase = fw.phase;
        existing.pose = fw.pose;
        existing.handUp = fw.handUp;
        existing.carrying = fw.carrying;
        existing.seatedAtDesk = fw.seatedAtDesk;
        existing.station = fw.station;
        existing.targetU = fw.targetU;
        existing.targetY = fw.targetY;
        existing.targetX = fw.targetX;
        existing.signature = sig;
        if (fw.seatIndex !== undefined) existing.seatIndex = fw.seatIndex;
        if (fw.breakSeatIndex !== undefined) existing.breakSeatIndex = fw.breakSeatIndex;
      }
    }
  }

  private walkAlongPath(
    workerId: string,
    token: number,
    floorWaypoints: FloorPoint[],
    index: number,
  ): void {
    const entry = this.workers.get(workerId);
    const layout = this.currentLayout;
    if (!entry || entry.walkToken !== token || !layout) return;

    const room = layout.room;

    if (index >= floorWaypoints.length) {
      entry.walking = false;
      const nowMs = Date.now();
      const res = notifyArrival(
        this.flowState,
        workerId,
        layout,
        nowMs,
        this.callbacks.flowTiming,
      );
      this.flowState = res.state;
      this.renderPieces(layout);
      if (res.events.some((e) => e.type === 'bundle_dropped')) {
        this.renderDroppedBundles(layout, nowMs);
      }
      this.handleFlowEvents(res.events, layout);

      const updated = this.flowState.workers[workerId];
      if (!updated) {
        this.destroyWorkerEntry(entry);
        this.workers.delete(workerId);
      } else {
        const curX = entry.visual.container.x;
        const curY = entry.visual.container.y;
        const curU = room.uFromXY(curX, curY);
        const sig = this.workerSignature(updated);
        this.destroyWorkerEntry(entry);
        const arrived = this.createWorkerEntry(updated, sig, curU, curY, false, 'down', room);
        arrived.walkToken = token;
        arrived.walking = false;
        this.workers.set(workerId, arrived);
        this.syncFlowWorkers(layout);
      }
      return;
    }

    const nextFloor = floorWaypoints[index]!;
    const nextScreen = room.project(nextFloor.u, nextFloor.y);
    const dx = nextScreen.x - entry.visual.container.x;
    const dy = nextScreen.y - entry.visual.container.y;
    entry.direction = directionFromDelta(dx, dy);
    if (entry.visual.spriteImage && entry.variant) {
      applyWorkerSpriteFrame(this, entry.visual.spriteImage, entry.variant, entry.pose, {
        handUp: entry.handUp,
        walking: true,
        carrying: entry.carrying,
        direction: entry.direction,
        walkStep: entry.walkStep,
        isOrtaci: entry.isOrchestratorMain,
        seatedTea: false,
      });
    }

    const dist = Math.hypot(dx, dy);
    const duration = Math.max(60, Math.round((dist / WALK_SPEED_PX_S) * 1000));

    this.tweens.add({
      targets: entry.visual.container,
      x: nextScreen.x,
      y: nextScreen.y,
      duration,
      ease: 'Linear',
      onComplete: () => {
        this.walkAlongPath(workerId, token, floorWaypoints, index + 1);
      },
    });
  }

  private createWorkerEntry(
    fw: FlowWorkerState,
    signature: string,
    u: number,
    y: number,
    walking: boolean,
    direction: WalkDirection,
    room: WorkshopLayout['room'],
  ): WorkerEntry {
    const x = room.x(u, y);
    const scale = room.workerScale(y);
    const walkPose: FlowPose = fw.carrying
      ? fw.isOrchestratorMain
        ? 'ortaci-carrying'
        : 'carrying'
      : fw.isOrchestratorMain
        ? 'ortaci-standing'
        : 'standing';
    const variant = this.assignedVariants.get(fw.id) ?? null;
    const visual = drawWorker(this, this.toDrawInput(fw, x, y, scale, variant), {
      walking,
      poseOverride: walking ? walkPose : fw.pose,
      direction,
    });
    this.applyTextResolutionToTree(visual.container);
    this.applyTextResolutionToTree(visual.hoverLabel);

    let bubble: Phaser.GameObjects.Container | null = null;
    if (fw.bubble) {
      bubble = drawBubble(
        this,
        fw.bubble,
        Math.round(x + visual.bubbleOffsetX),
        Math.round(y + visual.bubbleOffsetY),
        room.scale(y),
      );
      bubble.setVisible(shouldShowBubble(fw.bubble, walking, false));
      this.applyTextResolutionToTree(bubble);
    }

    const entry: WorkerEntry = {
      id: fw.id,
      projectPath: fw.projectPath,
      displayName: fw.displayName,
      sessionId: fw.sessionId,
      station: fw.station,
      phase: fw.phase,
      pose: fw.pose,
      handUp: fw.handUp,
      carrying: fw.carrying,
      seatedAtDesk: fw.seatedAtDesk,
      isOrchestratorMain: fw.isOrchestratorMain,
      showFootLabel: !fw.seatedAtDesk,
      variant: visual.variant,
      direction,
      walkStep: 0,
      curU: u,
      curY: y,
      targetU: fw.targetU,
      targetY: fw.targetY,
      targetX: fw.targetX,
      visual,
      signature,
      bubble,
      bubbleKind: fw.bubble,
      walking,
      walkToken: 0,
      walkAnimMs: 0,
      effectTimerMs: 0,
      phaseOffset: (fw.id.length * 0.73) % 6.28,
    };
    if (fw.helperId) entry.helperId = fw.helperId;
    if (fw.seatIndex !== undefined) entry.seatIndex = fw.seatIndex;
    if (fw.breakSeatIndex !== undefined) entry.breakSeatIndex = fw.breakSeatIndex;
    if (fw.carryingColorHex !== undefined) entry.carryingColorHex = fw.carryingColorHex;

    visual.hitArea.on('pointerover', () => visual.hoverLabel.setVisible(true));
    visual.hitArea.on('pointerout', () => visual.hoverLabel.setVisible(false));
    visual.hitArea.on(
      'pointerdown',
      (
        _pointer: Phaser.Input.Pointer,
        _localX: number,
        _localY: number,
        event: Phaser.Types.Input.EventData,
      ) => {
        event.stopPropagation();
        this.hitInteractiveOnDown = true;
      },
    );
    visual.hitArea.on(
      'pointerup',
      (
        _pointer: Phaser.Input.Pointer,
        _localX: number,
        _localY: number,
        event: Phaser.Types.Input.EventData,
      ) => {
        event.stopPropagation();
        if (!this.dragMoved) {
          this.callbacks.onSelectActor(fw.projectPath, fw.sessionId, fw.helperId);
        }
      },
    );

    return entry;
  }

  private spawnSteamPuff(x: number, y: number, scale = 0.45): void {
    const puff = drawSteamPuff(this, x + (Math.random() - 0.5) * 10, y, scale);
    this.tweens.add({
      targets: puff,
      y: y - 24,
      scaleX: (puff as Phaser.GameObjects.Image).scaleX * 1.7,
      scaleY: (puff as Phaser.GameObjects.Image).scaleY * 1.7,
      alpha: 0,
      duration: 850,
      ease: 'Sine.easeOut',
      onComplete: () => puff.destroy(),
    });
  }

  private setupCameraControls(): void {
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStartX = pointer.x;
      this.dragStartY = pointer.y;
      const cam = this.cameras.main;
      this.camStartScrollX = cam.scrollX;
      this.camStartScrollY = cam.scrollY;
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!this.isDragging || !pointer.isDown) return;
      const dx = pointer.x - this.dragStartX;
      const dy = pointer.y - this.dragStartY;
      if (Math.hypot(dx, dy) > 6) {
        this.dragMoved = true;
      }
      if (!this.dragMoved) return;

      const cam = this.cameras.main;
      if (this.canPan()) {
        this.userAdjustedCamera = true;
        cam.scrollX = this.camStartScrollX - dx / cam.zoom;
        cam.scrollY = this.camStartScrollY - dy / cam.zoom;
        this.clampCamera();
      }
    });

    this.input.on('pointerup', () => {
      const wasClickOnEmptyFloor = !this.dragMoved && !this.hitInteractiveOnDown;
      this.isDragging = false;
      this.hitInteractiveOnDown = false;
      if (wasClickOnEmptyFloor) {
        this.callbacks.onClearSelection();
      }
    });

    this.input.on(
      'wheel',
      (
        pointer: Phaser.Input.Pointer,
        _gameObjects: Phaser.GameObjects.GameObject[],
        _deltaX: number,
        deltaY: number,
      ) => {
        if (deltaY === 0) return;
        const cam = this.cameras.main;
        const before = cam.getWorldPoint(pointer.x, pointer.y);
        const factor = deltaY > 0 ? 1 / ZOOM_NOTCH_FACTOR : ZOOM_NOTCH_FACTOR;
        const minZoom = MIN_CSS_ZOOM * this.dpr;
        const maxZoom = MAX_CSS_ZOOM * this.dpr;
        const nextZoom = Phaser.Math.Clamp(cam.zoom * factor, minZoom, maxZoom);
        if (nextZoom === cam.zoom) return;

        this.userAdjustedCamera = true;
        cam.setZoom(nextZoom);

        const after = cam.getWorldPoint(pointer.x, pointer.y);
        cam.scrollX += before.x - after.x;
        cam.scrollY += before.y - after.y;
        this.clampCamera();
        this.updateAllTextResolutions();
      },
    );
  }

  private hudClearancePx(): number {
    return HUD_TOP_MARGIN * this.dpr;
  }

  private fitCameraToRoom(): void {
    const cam = this.cameras.main;
    if (!cam || this.worldHeight <= 0 || this.worldWidth <= 0) return;
    const cssZoom = computeCameraFitCssZoom(
      this.worldWidth,
      this.worldHeight,
      cam.width / this.dpr,
      cam.height / this.dpr,
    );
    cam.setZoom(cssZoom * this.dpr);
    this.updateCameraBounds(true);
    this.updateAllTextResolutions();
  }

  private canPan(): boolean {
    const cam = this.cameras.main;
    const viewW = cam.width / cam.zoom;
    const viewH = (cam.height - this.hudClearancePx()) / cam.zoom;
    return this.worldWidth > viewW || this.worldHeight > viewH;
  }

  private updateCameraBounds(recenter: boolean): void {
    const cam = this.cameras.main;
    if (!cam) return;
    const hudPx = this.hudClearancePx();
    const viewW = cam.width / cam.zoom;
    const viewH = cam.height / cam.zoom;
    const hudWorld = hudPx / cam.zoom;

    if (recenter) {
      cam.centerOn(this.worldWidth / 2, this.worldHeight / 2 - hudWorld / 2);
    }

    if (this.worldWidth <= viewW) {
      cam.scrollX = (this.worldWidth - cam.width) / 2;
    }
    if (this.worldHeight <= viewH - hudWorld) {
      cam.scrollY = (this.worldHeight - hudWorld - cam.height) / 2;
    }
    this.clampCamera();
  }

  private clampCamera(): void {
    const cam = this.cameras.main;
    const margin = 40;
    const viewW = cam.width / cam.zoom;
    const viewH = cam.height / cam.zoom;
    const hudWorld = this.hudClearancePx() / cam.zoom;

    if (this.worldWidth > viewW) {
      const minX = -margin - (cam.width - viewW) / 2;
      const maxX = this.worldWidth - viewW + margin - (cam.width - viewW) / 2;
      cam.scrollX = Phaser.Math.Clamp(cam.scrollX, minX, maxX);
    }
    if (this.worldHeight > viewH - hudWorld) {
      const minY = -hudWorld - margin - (cam.height - viewH) / 2;
      const maxY = this.worldHeight - viewH + margin - (cam.height - viewH) / 2;
      cam.scrollY = Phaser.Math.Clamp(cam.scrollY, minY, maxY);
    }
  }

  private desiredTextResolution(): number {
    const cam = this.cameras.main;
    const zoom = cam ? cam.zoom : this.dpr;
    return Math.min(6, Math.max(1, Math.round(zoom * 100) / 100));
  }

  private applyTextResolutionToTree(obj: Phaser.GameObjects.GameObject | null | undefined): void {
    if (!obj) return;
    const res = this.desiredTextResolution();
    if (obj instanceof Phaser.GameObjects.Text) {
      if (obj.style.resolution !== res) {
        obj.setResolution(res);
      }
    } else if (obj instanceof Phaser.GameObjects.Container) {
      for (const child of obj.list) {
        this.applyTextResolutionToTree(child);
      }
    }
  }

  private updateAllTextResolutions(): void {
    for (const child of this.children.list) {
      this.applyTextResolutionToTree(child);
    }
  }
}
