import type { Activity, Status, WorkshopSnapshot } from '../../shared/types.js';
import {
  WAIT_USER_SEAT_MS,
  type ActorColorName,
  type MachineSeatLayout,
  type WorkerLayout,
  type WorkerRole,
  type WorkshopLayout,
} from './layout.js';
import {
  BROWN_TABLE_U0,
  CENTER_AISLE_U,
  ORTACI_TABLE_U0,
  ORTACI_TABLE_U1,
  QC_TABLE_U0,
  QC_TABLE_U1,
  computeSlotFootprint,
  slotsConflict,
  type FloorPoint,
} from './room.js';
import type { BubbleKind, StationZone, WorkerPose } from './station.js';

export const MAX_PIECES = 10;
export const BUNDLE_FADE_MS = 10 * 60 * 1000;
export const IDLE_LEAVE_MS = 30 * 60 * 1000;

export const BETWEEN_BREAKS_MIN_MS = 20_000;
export const BETWEEN_BREAKS_MAX_MS = 55_000;

export const HELPER_SEW_MIN_MS = 20_000;
export const HELPER_SEW_MAX_MS = 40_000;

export const LOITER_MOVE_MIN_MS = 18_000;
export const LOITER_MOVE_MAX_MS = 45_000;

export type BreakKind = 'smoke' | 'newspaper' | 'tea';

export const BREAK_KINDS: readonly BreakKind[] = ['smoke', 'newspaper', 'tea'];

export type IdleActivityKind = 'walk' | 'smoke' | 'look_table' | 'tea';

export const IDLE_ACTIVITY_KINDS: readonly IdleActivityKind[] = [
  'walk',
  'smoke',
  'look_table',
  'tea',
];

export const NEIGHBOUR_RADIUS_PX = 185;

export const BREAK_DURATION_RANGES: Record<BreakKind, readonly [number, number]> = {
  smoke: [25_000, 50_000],
  newspaper: [35_000, 75_000],
  tea: [25_000, 55_000],
};

export interface FlowTimingOptions {
  betweenBreaksRange?: readonly [number, number];
  breakDurationRanges?: Partial<Record<BreakKind, readonly [number, number]>>;
  helperSewRange?: readonly [number, number];
  loiterMoveRange?: readonly [number, number];
  cycleBreakKinds?: boolean;
}

export type FlowPose =
  | WorkerPose
  | 'ortaci-standing'
  | 'ortaci-carrying'
  | 'carrying'
  | 'smoking'
  | 'newspaper'
  | 'tea'
  | 'loiter-arms'
  | 'loiter-behind'
  | 'loiter-stretch'
  | 'loiter-chat'
  | 'loiter-wipe';

export const LOITER_POSES: readonly FlowPose[] = [
  'loiter-arms',
  'loiter-behind',
  'loiter-stretch',
  'loiter-chat',
  'loiter-wipe',
];

export type WorkerFlowPhase =
  | 'working'
  | 'helper_to_orchestrator'
  | 'helper_to_machine'
  | 'helper_sewing'
  | 'helper_to_ortaci'
  | 'carrying_to_middle'
  | 'returning_from_middle'
  | 'idle_between_breaks'
  | 'walking_to_tea_corner'
  | 'walking_tea_to_seat'
  | 'walking_to_break'
  | 'on_break'
  | 'returning_from_break'
  | 'loitering'
  | 'walking_loiter'
  | 'leaving_front';

export interface MachinePieces {
  incoming: number;
  done: number;
  colorHex: number;
}

export interface DroppedBundle {
  id: string;
  projectPath: string;
  displayName: string;
  colorHex: number;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface FlowWorkerState {
  id: string;
  projectPath: string;
  displayName: string;
  sessionId: string;
  helperId?: string;
  helperKind?: 'subagent' | 'neon';
  orchestratorId?: string;
  title: string;
  model?: string;
  colorName: ActorColorName;
  colorHex: number;
  projectColorHex: number;
  status: Status;
  activity: Activity;
  lastActivity: string;
  lastActivityMs: number;
  lastTool?: string;
  lastCommand?: string;
  role: WorkerRole;
  isOrchestratorMain: boolean;
  seatIndex?: number;
  breakSeatIndex?: number;
  homeU: number;
  homeY: number;
  homeX: number;
  station: StationZone | 'loiter';
  basePose: WorkerPose;
  handUp: boolean;
  bubble: BubbleKind | null;

  phase: WorkerFlowPhase;
  pose: FlowPose;
  targetU: number;
  targetY: number;
  targetX: number;
  carrying: boolean;
  carryingColorHex?: number;
  seatedAtDesk: boolean;
  breakKind?: BreakKind;
  lastBreakKind?: BreakKind;
  idleActivity?: IdleActivityKind;
  phaseEndsAtMs?: number;
  rngState: number;
}

export type FlowEvent =
  | {
      type: 'sew_piece';
      actorId: string;
      seatIndex: number;
      colorHex: number;
      movedPiece: boolean;
    }
  | {
      type: 'bundle_dropped';
      bundle: DroppedBundle;
    }
  | {
      type: 'break_started';
      actorId: string;
      breakKind: BreakKind;
    }
  | {
      type: 'worker_left';
      actorId: string;
    };

export interface FlowState {
  workers: Record<string, FlowWorkerState>;
  piecesBySeat: Record<number, MachinePieces>;
  droppedBundles: DroppedBundle[];
  nextBundleSeq: number;
}

export interface FlowResult {
  state: FlowState;
  events: FlowEvent[];
}

const WORKING_ACTIVITIES: ReadonlySet<Activity> = new Set([
  'thinking',
  'reading',
  'writing',
  'running',
  'delegating',
]);

export function createFlowState(): FlowState {
  return {
    workers: {},
    piecesBySeat: {},
    droppedBundles: [],
    nextBundleSeq: 1,
  };
}

export function seedFromWorkerId(workerId: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < workerId.length; i++) {
    h ^= workerId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 0x9e3779b9 : h;
}

export function nextSeededRandom(state: number): { value: number; nextState: number } {
  let t = (state + 0x6d2b79f5) >>> 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

function randomRangeInt(
  rngState: number,
  min: number,
  max: number,
): { value: number; nextState: number } {
  const { value, nextState } = nextSeededRandom(rngState);
  return {
    value: min + Math.floor(value * (max - min + 1)),
    nextState,
  };
}

function parseTimestamp(iso: string, fallbackMs: number): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

function isWorkingActivity(status: Status, activity: Activity): boolean {
  return status === 'active' && WORKING_ACTIVITIES.has(activity);
}

function defaultPoseForWorker(isOrchestratorMain: boolean, basePose: WorkerPose): FlowPose {
  if (isOrchestratorMain) return 'ortaci-standing';
  return basePose;
}

function pickLoiterPose(rngState: number): { pose: FlowPose; nextState: number } {
  const { value, nextState } = nextSeededRandom(rngState);
  const idx = Math.floor(value * LOITER_POSES.length);
  return { pose: LOITER_POSES[idx] ?? 'loiter-arms', nextState };
}

export function getWorkerIdleActivity(w: FlowWorkerState): IdleActivityKind | null {
  if (w.role !== 'loiter') return null;
  if (w.idleActivity) return w.idleActivity;
  if (w.phase === 'walking_loiter') return 'walk';
  if (
    w.phase === 'walking_to_tea_corner' ||
    w.phase === 'walking_tea_to_seat' ||
    ((w.phase === 'walking_to_break' || w.phase === 'on_break') && w.breakKind === 'tea')
  ) {
    return 'tea';
  }
  if ((w.phase === 'walking_to_break' || w.phase === 'on_break') && w.breakKind === 'smoke') {
    return 'smoke';
  }
  return null;
}

export function isLongTableAdjacentSlot(slot: FloorPoint): boolean {
  // Stand beside the long QC or Ortacı table in an adjacent aisle, never in front of the table or on its front legs.
  if (slot.y < 430 || slot.y > 910) return false;
  const besideQcLeft = slot.u < QC_TABLE_U0 - 0.04 && slot.u > QC_TABLE_U0 - 0.14;
  const inCenterAisle = slot.u > QC_TABLE_U1 + 0.04 && slot.u < ORTACI_TABLE_U0 - 0.04;
  const besideOrtaciRight = slot.u > ORTACI_TABLE_U1 + 0.04 && slot.u < BROWN_TABLE_U0 - 0.04;
  return besideQcLeft || inCenterAisle || besideOrtaciRight;
}

function isSpotReservedByOther(
  workerId: string,
  candidate: FloorPoint,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
): boolean {
  const candFp = computeSlotFootprint(
    layout.room,
    candidate.u,
    candidate.y,
    layout.furnitureBoxes,
  );
  for (const [id, other] of Object.entries(workers)) {
    if (id === workerId) continue;
    if (other.seatedAtDesk || other.phase === 'leaving_front' || other.station === 'iron') {
      continue;
    }
    const otherFp = computeSlotFootprint(
      layout.room,
      other.targetU,
      other.targetY,
      layout.furnitureBoxes,
    );
    if (slotsConflict(candFp, otherFp)) {
      return true;
    }
  }
  // Always reserve active standing stations from layout (orchestrators, QC/trim workers)
  // even before they are inserted into `workers` during snapshot application.
  for (const lw of layout.workers) {
    if (lw.id === workerId) continue;
    if (lw.station !== 'middle' && lw.station !== 'qc' && lw.station !== 'trim') continue;
    if (workers[lw.id]) continue;
    const activeFp = computeSlotFootprint(layout.room, lw.u, lw.y, layout.furnitureBoxes);
    if (slotsConflict(candFp, activeFp)) {
      return true;
    }
  }
  return false;
}

function pickFreeSlot(
  workerId: string,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
  options?: {
    preferNear?: FloorPoint;
    rngState?: number;
    excludeSpot?: FloorPoint;
    adjacentToLongTable?: boolean;
  },
): { slot: FloorPoint | null; nextState: number } {
  const rng = options?.rngState ?? 1;
  const free: FloorPoint[] = [];

  for (const slot of layout.loiterSlots) {
    if (
      options?.excludeSpot &&
      Math.abs(slot.u - options.excludeSpot.u) < 0.005 &&
      Math.abs(slot.y - options.excludeSpot.y) < 3
    ) {
      continue;
    }
    if (options?.adjacentToLongTable && !isLongTableAdjacentSlot(slot)) {
      continue;
    }
    if (isSpotReservedByOther(workerId, slot, workers, layout)) continue;
    free.push(slot);
  }

  if (free.length === 0) {
    return { slot: null, nextState: rng };
  }

  const pool = free;

  if (options?.preferNear) {
    const ref = layout.room.project(options.preferNear.u, options.preferNear.y);
    let best = pool[0]!;
    let bestDist = Infinity;
    for (const s of pool) {
      const p = layout.room.project(s.u, s.y);
      const d = Math.hypot(p.x - ref.x, p.y - ref.y);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return { slot: best, nextState: rng };
  }

  const { value, nextState } = nextSeededRandom(rng);
  const picked = pool[Math.floor(value * pool.length)] ?? pool[0]!;
  return { slot: picked, nextState };
}

function neighbourIdleActivities(
  workerId: string,
  pos: FloorPoint,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
): Set<IdleActivityKind> {
  const taken = new Set<IdleActivityKind>();
  const p = layout.room.project(pos.u, pos.y);
  const radius = NEIGHBOUR_RADIUS_PX * Math.max(0.75, layout.room.scale(pos.y));
  for (const [id, other] of Object.entries(workers)) {
    if (id === workerId) continue;
    const act = getWorkerIdleActivity(other);
    if (!act) continue;
    const op = layout.room.project(other.targetU, other.targetY);
    if (Math.hypot(p.x - op.x, p.y - op.y) <= radius) {
      taken.add(act);
    }
  }
  return taken;
}

function isTeaCornerBusy(
  workerId: string,
  workers: Record<string, FlowWorkerState>,
): boolean {
  for (const [id, other] of Object.entries(workers)) {
    if (id === workerId) continue;
    if (other.phase === 'walking_to_tea_corner') return true;
  }
  return false;
}

function findFreeMachineSeat(
  worker: FlowWorkerState,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
  avoidActivity?: IdleActivityKind,
): number | undefined {
  if (worker.seatIndex !== undefined && layout.machines[worker.seatIndex]) {
    return worker.seatIndex;
  }
  const taken = new Set<number>();
  for (const [id, w] of Object.entries(workers)) {
    if (id === worker.id) continue;
    if (w.seatIndex !== undefined) taken.add(w.seatIndex);
    if (w.breakSeatIndex !== undefined) taken.add(w.breakSeatIndex);
  }
  for (const m of layout.machines) {
    if (m.occupied || taken.has(m.seatIndex)) continue;
    if (
      avoidActivity &&
      neighbourIdleActivities(worker.id, { u: m.chairU, y: m.chairY }, workers, layout).has(
        avoidActivity,
      )
    ) {
      continue;
    }
    return m.seatIndex;
  }
  return undefined;
}

function pickSmokeSpot(
  worker: FlowWorkerState,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
): { spot: FloorPoint; nextState: number } {
  const { slot, nextState } = pickFreeSlot(worker.id, workers, layout, {
    rngState: worker.rngState,
    excludeSpot: { u: worker.targetU, y: worker.targetY },
  });
  if (slot) return { spot: slot, nextState };
  // Keep current reserved spot if no other free slot exists
  return { spot: { u: worker.targetU, y: worker.targetY }, nextState };
}

function orchestratorSpotFor(
  worker: FlowWorkerState,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
): FloorPoint {
  let anchor: FloorPoint = { u: CENTER_AISLE_U, y: 660 };
  if (worker.orchestratorId) {
    const orch = layout.workers.find((w) => w.id === worker.orchestratorId);
    if (orch) anchor = { u: orch.u, y: orch.y };
  } else {
    const anyOrch = layout.workers.find((w) => w.isOrchestratorMain);
    if (anyOrch) anchor = { u: anyOrch.u, y: anyOrch.y };
  }
  const { slot } = pickFreeSlot(worker.id, workers, layout, { preferNear: anchor });
  if (slot) return slot;
  return { u: worker.targetU, y: worker.targetY };
}

function ortaciDropSpot(
  worker: FlowWorkerState,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
  seatIndex?: number,
): FloorPoint {
  const seat = seatIndex !== undefined ? layout.machines[seatIndex] : undefined;
  const y = seat ? Math.max(440, Math.min(910, seat.y)) : 680;
  const anchor: FloorPoint = { u: ORTACI_TABLE_U1 + 0.08, y };
  const { slot } = pickFreeSlot(worker.id, workers, layout, {
    preferNear: anchor,
    adjacentToLongTable: true,
  });
  if (slot) return slot;
  const { slot: fallback } = pickFreeSlot(worker.id, workers, layout, { preferNear: anchor });
  if (fallback) return fallback;
  return { u: worker.targetU, y: worker.targetY };
}

function homeCoordsFor(worker: WorkerLayout, layout: WorkshopLayout): FloorPoint {
  if (worker.seatIndex !== undefined && layout.machines[worker.seatIndex]) {
    const seat = layout.machines[worker.seatIndex]!;
    return { u: seat.chairU, y: seat.chairY };
  }
  return { u: worker.u, y: worker.y };
}

function startIdleBetweenBreaks(
  worker: FlowWorkerState,
  layout: WorkshopLayout,
  nowMs: number,
  timing?: FlowTimingOptions,
): FlowWorkerState {
  const [minWait, maxWait] = timing?.betweenBreaksRange ?? [
    BETWEEN_BREAKS_MIN_MS,
    BETWEEN_BREAKS_MAX_MS,
  ];
  const { value: waitMs, nextState } = randomRangeInt(worker.rngState, minWait, maxWait);
  const next: FlowWorkerState = {
    ...worker,
    phase: 'idle_between_breaks',
    pose: worker.isOrchestratorMain ? 'ortaci-standing' : 'seated',
    targetU: worker.homeU,
    targetY: worker.homeY,
    targetX: layout.room.x(worker.homeU, worker.homeY),
    carrying: false,
    seatedAtDesk: !worker.isOrchestratorMain && worker.seatIndex !== undefined,
    phaseEndsAtMs: nowMs + waitMs,
    rngState: nextState,
  };
  delete next.breakKind;
  delete next.breakSeatIndex;
  delete next.idleActivity;
  delete next.carryingColorHex;
  return next;
}

function startLoitering(
  worker: FlowWorkerState,
  layout: WorkshopLayout,
  nowMs: number,
  timing?: FlowTimingOptions,
): FlowWorkerState {
  const [minWait, maxWait] = timing?.loiterMoveRange ?? [LOITER_MOVE_MIN_MS, LOITER_MOVE_MAX_MS];
  const { value: waitMs, nextState: s1 } = randomRangeInt(worker.rngState, minWait, maxWait);
  const { pose, nextState: s2 } = pickLoiterPose(s1);
  const next: FlowWorkerState = {
    ...worker,
    phase: 'loitering',
    pose,
    targetU: worker.targetU,
    targetY: worker.targetY,
    targetX: layout.room.x(worker.targetU, worker.targetY),
    carrying: false,
    seatedAtDesk: false,
    phaseEndsAtMs: nowMs + waitMs,
    rngState: s2,
  };
  delete next.breakKind;
  delete next.breakSeatIndex;
  delete next.idleActivity;
  delete next.carryingColorHex;
  return next;
}

function startLoiterActivity(
  worker: FlowWorkerState,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
  nowMs: number,
  timing?: FlowTimingOptions,
): { worker: FlowWorkerState; startedActivity: IdleActivityKind | null } {
  const forbidden = neighbourIdleActivities(
    worker.id,
    { u: worker.targetU, y: worker.targetY },
    workers,
    layout,
  );
  if (isTeaCornerBusy(worker.id, workers)) {
    forbidden.add('tea');
  }

  const allowed = IDLE_ACTIVITY_KINDS.filter((a) => !forbidden.has(a));
  if (allowed.length === 0) {
    return { worker: startLoitering(worker, layout, nowMs, timing), startedActivity: null };
  }

  const { value: pickVal, nextState: s1 } = nextSeededRandom(worker.rngState);
  const chosen = allowed[Math.floor(pickVal * allowed.length)] ?? allowed[0]!;
  let w: FlowWorkerState = { ...worker, rngState: s1 };

  if (chosen === 'walk') {
    const { slot, nextState } = pickFreeSlot(w.id, workers, layout, {
      rngState: w.rngState,
      excludeSpot: { u: w.targetU, y: w.targetY },
    });
    w.rngState = nextState;
    if (!slot) {
      return { worker: startLoitering(w, layout, nowMs, timing), startedActivity: null };
    }
    // Also make sure target spot neighbours aren't already walking
    if (neighbourIdleActivities(w.id, slot, workers, layout).has('walk')) {
      return { worker: startLoitering(w, layout, nowMs, timing), startedActivity: null };
    }
    w.phase = 'walking_loiter';
    w.pose = 'standing';
    w.idleActivity = 'walk';
    w.targetU = slot.u;
    w.targetY = slot.y;
    w.targetX = layout.room.x(slot.u, slot.y);
    w.seatedAtDesk = false;
    delete w.breakKind;
    delete w.breakSeatIndex;
    delete w.phaseEndsAtMs;
    return { worker: w, startedActivity: 'walk' };
  }

  if (chosen === 'smoke') {
    const [minDur, maxDur] = timing?.breakDurationRanges?.smoke ?? BREAK_DURATION_RANGES.smoke;
    const { value: durMs, nextState } = randomRangeInt(w.rngState, minDur, maxDur);
    w.rngState = nextState;
    w.phase = 'on_break';
    w.pose = 'smoking';
    w.breakKind = 'smoke';
    w.lastBreakKind = 'smoke';
    w.idleActivity = 'smoke';
    w.seatedAtDesk = false;
    w.phaseEndsAtMs = nowMs + durMs;
    delete w.breakSeatIndex;
    return { worker: w, startedActivity: 'smoke' };
  }

  if (chosen === 'look_table') {
    const curSlot: FloorPoint = { u: w.targetU, y: w.targetY };
    const [minDur, maxDur] = [18_000, 35_000];
    if (isLongTableAdjacentSlot(curSlot)) {
      const { value: durMs, nextState } = randomRangeInt(w.rngState, minDur, maxDur);
      w.rngState = nextState;
      w.phase = 'on_break';
      w.pose = 'inspecting';
      w.idleActivity = 'look_table';
      w.seatedAtDesk = false;
      w.phaseEndsAtMs = nowMs + durMs;
      delete w.breakKind;
      delete w.breakSeatIndex;
      return { worker: w, startedActivity: 'look_table' };
    }
    const { slot, nextState } = pickFreeSlot(w.id, workers, layout, {
      rngState: w.rngState,
      adjacentToLongTable: true,
    });
    w.rngState = nextState;
    if (!slot || neighbourIdleActivities(w.id, slot, workers, layout).has('look_table')) {
      return { worker: startLoitering(w, layout, nowMs, timing), startedActivity: null };
    }
    w.phase = 'walking_to_break';
    w.pose = 'standing';
    w.idleActivity = 'look_table';
    w.targetU = slot.u;
    w.targetY = slot.y;
    w.targetX = layout.room.x(slot.u, slot.y);
    w.seatedAtDesk = false;
    delete w.breakKind;
    delete w.breakSeatIndex;
    delete w.phaseEndsAtMs;
    return { worker: w, startedActivity: 'look_table' };
  }

  // chosen === 'tea'
  w.phase = 'walking_to_tea_corner';
  w.pose = 'standing';
  w.breakKind = 'tea';
  w.lastBreakKind = 'tea';
  w.idleActivity = 'tea';
  w.targetU = layout.teaCorner.pickupU;
  w.targetY = layout.teaCorner.pickupY;
  w.targetX = layout.teaCorner.pickupX;
  w.carrying = false;
  w.seatedAtDesk = false;
  delete w.phaseEndsAtMs;
  delete w.breakSeatIndex;
  return { worker: w, startedActivity: 'tea' };
}

export function applyFlowSnapshot(
  prevState: FlowState,
  snapshot: WorkshopSnapshot,
  layout: WorkshopLayout,
  nowMs?: number,
  timing?: FlowTimingOptions,
): FlowResult {
  const parsedGen = Date.parse(snapshot.generatedAt);
  const now = nowMs ?? (Number.isFinite(parsedGen) ? parsedGen : Date.now());
  const events: FlowEvent[] = [];

  const nextWorkers: Record<string, FlowWorkerState> = {};
  const nextPieces: Record<number, MachinePieces> = {};
  for (const [k, v] of Object.entries(prevState.piecesBySeat)) {
    nextPieces[Number(k)] = { ...v };
  }
  const nextDroppedBundles = prevState.droppedBundles.filter((b) => now < b.expiresAtMs);

  const layoutIds = new Set(layout.workers.map((w) => w.id));

  // Track ended sessions so they walk out the front edge cleanly
  const endedSessionIds = new Set<string>();
  for (const project of snapshot.projects) {
    for (const session of project.sessions) {
      if (session.ended) {
        endedSessionIds.add(`session:${project.path}:${session.id}`);
      }
    }
  }

  for (const lw of layout.workers) {
    const prev = prevState.workers[lw.id];
    const lastActivityMs = parseTimestamp(lw.lastActivity, now);
    const home = homeCoordsFor(lw, layout);

    const base: FlowWorkerState = {
      id: lw.id,
      projectPath: lw.projectPath,
      displayName: lw.displayName,
      sessionId: lw.sessionId,
      title: lw.title,
      colorName: lw.colorName,
      colorHex: lw.colorHex,
      projectColorHex: lw.projectColorHex,
      status: lw.status,
      activity: lw.activity,
      lastActivity: lw.lastActivity,
      lastActivityMs,
      role: lw.role,
      isOrchestratorMain: lw.isOrchestratorMain,
      homeU: home.u,
      homeY: home.y,
      homeX: layout.room.x(home.u, home.y),
      station: lw.station,
      basePose: lw.pose,
      handUp: lw.handUp,
      bubble: lw.bubble,
      phase: prev?.phase ?? (lw.role === 'active' ? 'working' : 'loitering'),
      pose: prev?.pose ?? defaultPoseForWorker(lw.isOrchestratorMain, lw.pose),
      targetU: prev?.targetU ?? lw.u,
      targetY: prev?.targetY ?? lw.y,
      targetX: layout.room.x(prev?.targetU ?? lw.u, prev?.targetY ?? lw.y),
      carrying: prev?.carrying ?? false,
      seatedAtDesk: prev?.seatedAtDesk ?? false,
      rngState: prev?.rngState ?? seedFromWorkerId(lw.id),
    };
    if (lw.helperId) base.helperId = lw.helperId;
    if (lw.helperKind) base.helperKind = lw.helperKind;
    if (lw.orchestratorId) base.orchestratorId = lw.orchestratorId;
    if (lw.model) base.model = lw.model;
    if (lw.lastTool) base.lastTool = lw.lastTool;
    if (lw.lastCommand) base.lastCommand = lw.lastCommand;
    if (lw.seatIndex !== undefined) base.seatIndex = lw.seatIndex;
    if (prev?.breakSeatIndex !== undefined) base.breakSeatIndex = prev.breakSeatIndex;
    if (prev?.carryingColorHex !== undefined) base.carryingColorHex = prev.carryingColorHex;
    if (prev?.breakKind !== undefined) base.breakKind = prev.breakKind;
    if (prev?.lastBreakKind !== undefined) base.lastBreakKind = prev.lastBreakKind;
    if (prev?.idleActivity !== undefined) base.idleActivity = prev.idleActivity;
    if (prev?.phaseEndsAtMs !== undefined) base.phaseEndsAtMs = prev.phaseEndsAtMs;

    const nowWorking = lw.role === 'active' && isWorkingActivity(lw.status, lw.activity);
    const prevWasWorking =
      prev !== undefined && prev.role === 'active' && isWorkingActivity(prev.status, prev.activity);

    // Sewing piece animation on tool step while active at machine
    if (
      prev &&
      nowWorking &&
      !lw.isOrchestratorMain &&
      lw.seatIndex !== undefined &&
      lw.lastActivity !== prev.lastActivity
    ) {
      const pieces = nextPieces[lw.seatIndex] ?? {
        incoming: 0,
        done: 0,
        colorHex: lw.projectColorHex,
      };
      if (pieces.incoming > 0) {
        pieces.incoming -= 1;
        pieces.done = Math.min(MAX_PIECES, pieces.done + 1);
        pieces.colorHex = lw.projectColorHex;
        nextPieces[lw.seatIndex] = pieces;
        events.push({
          type: 'sew_piece',
          actorId: lw.id,
          seatIndex: lw.seatIndex,
          colorHex: lw.projectColorHex,
          movedPiece: true,
        });
      } else {
        events.push({
          type: 'sew_piece',
          actorId: lw.id,
          seatIndex: lw.seatIndex,
          colorHex: lw.projectColorHex,
          movedPiece: false,
        });
      }
    }

    let worker = base;

    if (lw.role === 'active') {
      if (nowWorking || lw.activity === 'waiting_approval') {
        const isHelperAtMachine =
          Boolean(lw.helperId) &&
          lw.station === 'machine' &&
          lw.seatIndex !== undefined &&
          lw.activity !== 'waiting_approval';

        if (isHelperAtMachine) {
          // Visible circulation cycle for active helpers:
          // helper_to_orchestrator -> helper_to_machine -> helper_sewing (20-40s) -> helper_to_ortaci -> repeat
          const inCycle =
            prev &&
            (prev.phase === 'helper_to_orchestrator' ||
              prev.phase === 'helper_to_machine' ||
              prev.phase === 'helper_sewing' ||
              prev.phase === 'helper_to_ortaci');

          if (!inCycle) {
            // Stagger helpers across the cycle so machines are visibly manned while others circulate
            const seatIdx = lw.seatIndex!;
            const seat = layout.machines[seatIdx];
            const [minSew, maxSew] = timing?.helperSewRange ?? [HELPER_SEW_MIN_MS, HELPER_SEW_MAX_MS];
            const { value: sewMs, nextState } = randomRangeInt(worker.rngState, minSew, maxSew);
            worker.rngState = nextState;

            if (seat && seatIdx % 3 !== 2) {
              worker.phase = 'helper_sewing';
              worker.pose = 'sewing';
              worker.targetU = seat.chairU;
              worker.targetY = seat.chairY;
              worker.targetX = seat.chairX;
              worker.carrying = false;
              worker.seatedAtDesk = true;
              worker.phaseEndsAtMs = now + Math.round(sewMs * (0.4 + 0.3 * (seatIdx % 2)));
              delete worker.carryingColorHex;
            } else {
              const orchSpot = orchestratorSpotFor(worker, nextWorkers, layout);
              worker.phase = 'helper_to_orchestrator';
              worker.pose = 'standing';
              worker.targetU = orchSpot.u;
              worker.targetY = orchSpot.y;
              worker.targetX = layout.room.x(orchSpot.u, orchSpot.y);
              worker.carrying = false;
              worker.seatedAtDesk = false;
              delete worker.carryingColorHex;
              delete worker.phaseEndsAtMs;
            }
          } else {
            // Preserve current helper cycle phase & target
            worker.phase = prev.phase;
            worker.pose = prev.pose;
            worker.targetU = prev.targetU;
            worker.targetY = prev.targetY;
            worker.targetX = layout.room.x(prev.targetU, prev.targetY);
            worker.carrying = prev.carrying;
            worker.seatedAtDesk = prev.phase === 'helper_sewing';
            if (prev.carryingColorHex !== undefined) {
              worker.carryingColorHex = prev.carryingColorHex;
            }
            if (prev.phaseEndsAtMs !== undefined) {
              worker.phaseEndsAtMs = prev.phaseEndsAtMs;
            }
          }
        } else {
          // Standard active worker (or helper temporarily at QC/trim/iron/approval)
          worker.phase = 'working';
          worker.pose = defaultPoseForWorker(lw.isOrchestratorMain, lw.pose);
          worker.targetU = lw.u;
          worker.targetY = lw.y;
          worker.targetX = lw.x;
          worker.carrying = false;
          worker.seatedAtDesk = !lw.isOrchestratorMain && lw.station === 'machine';
          delete worker.carryingColorHex;
          delete worker.breakKind;
          delete worker.breakSeatIndex;
          delete worker.phaseEndsAtMs;
        }
      } else if (lw.activity === 'waiting_user') {
        // Waiting for user (< 30 min): stays at seat, can take breaks (tea/newspaper at desk, smoke in aisle)
        const pieces = lw.seatIndex !== undefined ? nextPieces[lw.seatIndex] : undefined;
        if (
          prevWasWorking &&
          !lw.isOrchestratorMain &&
          lw.seatIndex !== undefined &&
          pieces &&
          pieces.done > 0
        ) {
          pieces.done = 0;
          const drop = ortaciDropSpot(worker, nextWorkers, layout, lw.seatIndex);
          worker.phase = 'carrying_to_middle';
          worker.pose = 'carrying';
          worker.targetU = drop.u;
          worker.targetY = drop.y;
          worker.targetX = layout.room.x(drop.u, drop.y);
          worker.carrying = true;
          worker.carryingColorHex = lw.projectColorHex;
          worker.seatedAtDesk = false;
          delete worker.breakKind;
          delete worker.phaseEndsAtMs;
        } else if (
          prev &&
          (prev.phase === 'carrying_to_middle' ||
            prev.phase === 'returning_from_middle' ||
            prev.phase === 'idle_between_breaks' ||
            prev.phase === 'walking_to_tea_corner' ||
            prev.phase === 'walking_tea_to_seat' ||
            prev.phase === 'walking_to_break' ||
            prev.phase === 'on_break' ||
            prev.phase === 'returning_from_break')
        ) {
          worker.phase = prev.phase;
          worker.pose = prev.pose;
          worker.targetU = prev.targetU;
          worker.targetY = prev.targetY;
          worker.targetX = layout.room.x(prev.targetU, prev.targetY);
          worker.carrying = prev.carrying;
          worker.seatedAtDesk = prev.seatedAtDesk;
        } else {
          worker = startIdleBetweenBreaks(worker, layout, now, timing);
        }
      }
    } else if (lw.role === 'finished_helper') {
      // Finished helper loiters near orchestrator until 30 min, then leaves via front edge
      if (now - lastActivityMs >= IDLE_LEAVE_MS) {
        worker.phase = 'leaving_front';
        worker.pose = 'standing';
        worker.targetU = layout.frontExit.u;
        worker.targetY = layout.frontExit.y;
        worker.targetX = layout.frontExit.x;
        worker.carrying = false;
        worker.seatedAtDesk = false;
      } else if (!prev || (prev.phase !== 'loitering' && prev.phase !== 'walking_loiter')) {
        let target: FloorPoint = { u: lw.u, y: lw.y };
        if (isSpotReservedByOther(worker.id, target, nextWorkers, layout)) {
          const { slot } = pickFreeSlot(worker.id, nextWorkers, layout, { preferNear: target });
          if (slot) target = slot;
        }
        worker.targetU = target.u;
        worker.targetY = target.y;
        worker.targetX = layout.room.x(target.u, target.y);
        worker = startLoitering(worker, layout, now, timing);
      }
    } else {
      // Idle session loitering in the aisles
      const inLoiterFlow =
        prev &&
        (prev.phase === 'loitering' ||
          prev.phase === 'walking_loiter' ||
          prev.phase === 'walking_to_tea_corner' ||
          prev.phase === 'walking_tea_to_seat' ||
          prev.phase === 'walking_to_break' ||
          prev.phase === 'on_break' ||
          prev.phase === 'returning_from_break');
      if (!inLoiterFlow) {
        let target: FloorPoint = { u: lw.u, y: lw.y };
        if (isSpotReservedByOther(worker.id, target, nextWorkers, layout)) {
          const { slot, nextState } = pickFreeSlot(worker.id, nextWorkers, layout, {
            rngState: worker.rngState,
          });
          worker.rngState = nextState;
          if (slot) target = slot;
        }
        worker.targetU = target.u;
        worker.targetY = target.y;
        worker.targetX = layout.room.x(target.u, target.y);
        worker = startLoitering(worker, layout, now, timing);
      }
    }

    nextWorkers[worker.id] = worker;
  }

  // Ensure ~1/4 of loiterers are doing an idle activity right away (never two neighbours doing the same thing)
  const allLoiterers = Object.values(nextWorkers).filter((w) => w.role === 'loiter');
  if (allLoiterers.length >= 2) {
    const targetActive = Math.max(1, Math.round(allLoiterers.length * 0.25));
    let activeCount = allLoiterers.filter((w) => getWorkerIdleActivity(w) !== null).length;
    for (const lw of allLoiterers) {
      if (activeCount >= targetActive) break;
      if (lw.phase !== 'loitering' || prevState.workers[lw.id]) continue;
      const res = startLoiterActivity(lw, nextWorkers, layout, now, timing);
      if (res.startedActivity) {
        nextWorkers[lw.id] = res.worker;
        activeCount++;
      }
    }
  }

  // Keep workers that are walking out the front edge (e.g. SessionEnd or expired finished helper)
  for (const [id, prev] of Object.entries(prevState.workers)) {
    if (nextWorkers[id]) continue;
    if (prev.phase === 'leaving_front') {
      nextWorkers[id] = { ...prev };
    } else if (endedSessionIds.has(id) || prev.role === 'finished_helper') {
      nextWorkers[id] = {
        ...prev,
        phase: 'leaving_front',
        pose: 'standing',
        targetU: layout.frontExit.u,
        targetY: layout.frontExit.y,
        targetX: layout.frontExit.x,
        carrying: false,
        seatedAtDesk: false,
      };
    } else if (!layoutIds.has(id) && prev.helperId && prev.seatIndex !== undefined) {
      // Helper disappeared cleanly without being retained
      const pieces = nextPieces[prev.seatIndex];
      if (pieces) pieces.done = 0;
    }
  }

  return {
    state: {
      workers: nextWorkers,
      piecesBySeat: nextPieces,
      droppedBundles: nextDroppedBundles,
      nextBundleSeq: prevState.nextBundleSeq,
    },
    events,
  };
}

function startBreakForWorker(
  worker: FlowWorkerState,
  workers: Record<string, FlowWorkerState>,
  layout: WorkshopLayout,
  nowMs: number,
  timing?: FlowTimingOptions,
): { worker: FlowWorkerState; breakKind: BreakKind } {
  const { value: randVal, nextState } = nextSeededRandom(worker.rngState);
  let kind: BreakKind;
  if (timing?.cycleBreakKinds) {
    const prevKind = worker.lastBreakKind ?? worker.breakKind;
    const prevIdx = prevKind ? BREAK_KINDS.indexOf(prevKind) : -1;
    kind = BREAK_KINDS[(prevIdx + 1) % BREAK_KINDS.length]!;
  } else {
    kind = BREAK_KINDS[Math.floor(randVal * BREAK_KINDS.length)] ?? 'tea';
  }

  if (kind === 'tea') {
    // Walk to tea corner first, pick up a glass, then walk to own/free seat (never sit at tea corner!)
    const next: FlowWorkerState = {
      ...worker,
      phase: 'walking_to_tea_corner',
      pose: 'standing',
      breakKind: 'tea',
      lastBreakKind: 'tea',
      targetU: layout.teaCorner.pickupU,
      targetY: layout.teaCorner.pickupY,
      targetX: layout.teaCorner.pickupX,
      carrying: false,
      seatedAtDesk: false,
      rngState: nextState,
    };
    delete next.phaseEndsAtMs;
    delete next.breakSeatIndex;
    return { worker: next, breakKind: 'tea' };
  }

  if (kind === 'newspaper') {
    // Read newspaper seated at own machine, or a free machine, or standing if none free
    const seatIdx = findFreeMachineSeat(worker, workers, layout);
    if (seatIdx !== undefined && layout.machines[seatIdx]) {
      const seat = layout.machines[seatIdx]!;
      const alreadyAtSeat =
        Math.abs(worker.targetU - seat.chairU) < 0.01 &&
        Math.abs(worker.targetY - seat.chairY) < 4;
      if (alreadyAtSeat) {
        const [minDur, maxDur] =
          timing?.breakDurationRanges?.newspaper ?? BREAK_DURATION_RANGES.newspaper;
        const { value: durMs, nextState: s2 } = randomRangeInt(nextState, minDur, maxDur);
        const next: FlowWorkerState = {
          ...worker,
          phase: 'on_break',
          pose: 'newspaper',
          breakKind: 'newspaper',
          lastBreakKind: 'newspaper',
          breakSeatIndex: seatIdx,
          targetU: seat.chairU,
          targetY: seat.chairY,
          targetX: seat.chairX,
          carrying: false,
          seatedAtDesk: true,
          phaseEndsAtMs: nowMs + durMs,
          rngState: s2,
        };
        return { worker: next, breakKind: 'newspaper' };
      }
      const next: FlowWorkerState = {
        ...worker,
        phase: 'walking_to_break',
        pose: 'standing',
        breakKind: 'newspaper',
        lastBreakKind: 'newspaper',
        breakSeatIndex: seatIdx,
        targetU: seat.chairU,
        targetY: seat.chairY,
        targetX: seat.chairX,
        carrying: false,
        seatedAtDesk: false,
        rngState: nextState,
      };
      delete next.phaseEndsAtMs;
      return { worker: next, breakKind: 'newspaper' };
    }
    const { spot, nextState: s2 } = pickSmokeSpot({ ...worker, rngState: nextState }, workers, layout);
    const next: FlowWorkerState = {
      ...worker,
      phase: 'walking_to_break',
      pose: 'standing',
      breakKind: 'newspaper',
      lastBreakKind: 'newspaper',
      targetU: spot.u,
      targetY: spot.y,
      targetX: layout.room.x(spot.u, spot.y),
      carrying: false,
      seatedAtDesk: false,
      rngState: s2,
    };
    delete next.phaseEndsAtMs;
    delete next.breakSeatIndex;
    return { worker: next, breakKind: 'newspaper' };
  }

  // Smoke: stand in a reserved free aisle slot
  const { spot, nextState: s2 } = pickSmokeSpot({ ...worker, rngState: nextState }, workers, layout);
  const next: FlowWorkerState = {
    ...worker,
    phase: 'walking_to_break',
    pose: 'standing',
    breakKind: 'smoke',
    lastBreakKind: 'smoke',
    targetU: spot.u,
    targetY: spot.y,
    targetX: layout.room.x(spot.u, spot.y),
    carrying: false,
    seatedAtDesk: false,
    rngState: s2,
  };
  delete next.phaseEndsAtMs;
  delete next.breakSeatIndex;
  return { worker: next, breakKind: 'smoke' };
}

export function stepFlow(
  prevState: FlowState,
  layout: WorkshopLayout,
  nowMs: number,
  timing?: FlowTimingOptions,
): FlowResult {
  const events: FlowEvent[] = [];
  // Live map updated as each worker reserves a new spot in this tick so two workers never pick the same slot
  const liveWorkers: Record<string, FlowWorkerState> = {};
  for (const [id, w] of Object.entries(prevState.workers)) {
    liveWorkers[id] = { ...w };
  }
  const nextPieces: Record<number, MachinePieces> = {};
  for (const [k, v] of Object.entries(prevState.piecesBySeat)) {
    nextPieces[Number(k)] = { ...v };
  }
  const nextDroppedBundles = prevState.droppedBundles.filter((b) => nowMs < b.expiresAtMs);

  const totalLoiterers = Object.values(liveWorkers).filter((w) => w.role === 'loiter').length;
  const targetActiveLoiterers = Math.max(1, Math.round(totalLoiterers * 0.25));
  let activeLoiterers = Object.values(liveWorkers).filter(
    (w) => getWorkerIdleActivity(w) !== null,
  ).length;

  for (const id of Object.keys(prevState.workers)) {
    let worker = { ...liveWorkers[id]! };

    // 1. Helper sewing timer finished -> pick up finished stack and bring to ortacı table
    if (
      worker.phase === 'helper_sewing' &&
      worker.phaseEndsAtMs !== undefined &&
      nowMs >= worker.phaseEndsAtMs
    ) {
      if (worker.seatIndex !== undefined && nextPieces[worker.seatIndex]) {
        nextPieces[worker.seatIndex]!.done = 0;
      }
      const drop = ortaciDropSpot(worker, liveWorkers, layout, worker.seatIndex);
      worker.phase = 'helper_to_ortaci';
      worker.pose = 'carrying';
      worker.targetU = drop.u;
      worker.targetY = drop.y;
      worker.targetX = layout.room.x(drop.u, drop.y);
      worker.carrying = true;
      worker.carryingColorHex = worker.projectColorHex;
      worker.seatedAtDesk = false;
      delete worker.phaseEndsAtMs;
      liveWorkers[id] = worker;
      continue;
    }

    // 2. Finished helper exceeded 30 min -> leave through front edge
    if (
      worker.role === 'finished_helper' &&
      worker.phase !== 'leaving_front' &&
      nowMs - worker.lastActivityMs >= IDLE_LEAVE_MS
    ) {
      worker.phase = 'leaving_front';
      worker.pose = 'standing';
      worker.targetU = layout.frontExit.u;
      worker.targetY = layout.frontExit.y;
      worker.targetX = layout.frontExit.x;
      worker.carrying = false;
      worker.seatedAtDesk = false;
      delete worker.phaseEndsAtMs;
      liveWorkers[id] = worker;
      continue;
    }

    // 3. Waiting-user idle between breaks -> start a break (tea/newspaper/smoke)
    if (
      worker.phase === 'idle_between_breaks' &&
      worker.phaseEndsAtMs !== undefined &&
      nowMs >= worker.phaseEndsAtMs
    ) {
      if (nowMs - worker.lastActivityMs >= WAIT_USER_SEAT_MS) {
        // After 30 min waiting_user, transition to loitering in aisles
        const { spot, nextState } = pickSmokeSpot(worker, liveWorkers, layout);
        worker.rngState = nextState;
        worker.phase = 'walking_loiter';
        worker.pose = 'standing';
        worker.targetU = spot.u;
        worker.targetY = spot.y;
        worker.targetX = layout.room.x(spot.u, spot.y);
        worker.seatedAtDesk = false;
        delete worker.phaseEndsAtMs;
        liveWorkers[id] = worker;
        continue;
      }
      const started = startBreakForWorker(worker, liveWorkers, layout, nowMs, timing);
      worker = started.worker;
      events.push({ type: 'break_started', actorId: id, breakKind: started.breakKind });
      liveWorkers[id] = worker;
      continue;
    }

    // 4. Break finished -> return to seat (or standing loiter)
    if (
      worker.phase === 'on_break' &&
      worker.phaseEndsAtMs !== undefined &&
      nowMs >= worker.phaseEndsAtMs
    ) {
      if (worker.role === 'loiter') {
        if (getWorkerIdleActivity(worker) !== null) {
          activeLoiterers = Math.max(0, activeLoiterers - 1);
        }
        const curSpot: FloorPoint = { u: worker.targetU, y: worker.targetY };
        if (worker.seatedAtDesk || isSpotReservedByOther(id, curSpot, liveWorkers, layout)) {
          const { spot, nextState } = pickSmokeSpot(worker, liveWorkers, layout);
          worker.rngState = nextState;
          worker.phase = 'walking_loiter';
          worker.pose = 'standing';
          worker.targetU = spot.u;
          worker.targetY = spot.y;
          worker.targetX = layout.room.x(spot.u, spot.y);
          worker.seatedAtDesk = false;
          delete worker.breakKind;
          delete worker.breakSeatIndex;
          delete worker.idleActivity;
          delete worker.phaseEndsAtMs;
        } else {
          worker = startLoitering(worker, layout, nowMs, timing);
        }
      } else {
        worker.phase = 'returning_from_break';
        worker.pose = worker.isOrchestratorMain ? 'ortaci-standing' : 'standing';
        worker.targetU = worker.homeU;
        worker.targetY = worker.homeY;
        worker.targetX = worker.homeX;
        worker.seatedAtDesk = false;
        delete worker.breakKind;
        delete worker.breakSeatIndex;
        delete worker.idleActivity;
        delete worker.phaseEndsAtMs;
      }
      liveWorkers[id] = worker;
      continue;
    }

    // 5. Loitering timer expired -> keep ~1/4 of loiterers doing something, rest standing; no two neighbours do the same thing
    if (
      worker.phase === 'loitering' &&
      worker.phaseEndsAtMs !== undefined &&
      nowMs >= worker.phaseEndsAtMs
    ) {
      if (worker.role === 'loiter' && activeLoiterers < targetActiveLoiterers) {
        const res = startLoiterActivity(worker, liveWorkers, layout, nowMs, timing);
        worker = res.worker;
        if (res.startedActivity) {
          activeLoiterers++;
          if (worker.breakKind) {
            events.push({ type: 'break_started', actorId: id, breakKind: worker.breakKind });
          }
        }
      } else if (worker.role === 'finished_helper' && layout.loiterSlots.length > 0) {
        const { slot, nextState } = pickFreeSlot(id, liveWorkers, layout, {
          rngState: worker.rngState,
          excludeSpot: { u: worker.targetU, y: worker.targetY },
        });
        worker.rngState = nextState;
        if (slot) {
          worker.phase = 'walking_loiter';
          worker.pose = 'standing';
          worker.targetU = slot.u;
          worker.targetY = slot.y;
          worker.targetX = layout.room.x(slot.u, slot.y);
          worker.seatedAtDesk = false;
          delete worker.phaseEndsAtMs;
        } else {
          worker = startLoitering(worker, layout, nowMs, timing);
        }
      } else {
        worker = startLoitering(worker, layout, nowMs, timing);
      }
      liveWorkers[id] = worker;
      continue;
    }

    liveWorkers[id] = worker;
  }

  return {
    state: {
      workers: liveWorkers,
      piecesBySeat: nextPieces,
      droppedBundles: nextDroppedBundles,
      nextBundleSeq: prevState.nextBundleSeq,
    },
    events,
  };
}

export function notifyArrival(
  prevState: FlowState,
  actorId: string,
  layout: WorkshopLayout,
  nowMs: number,
  timing?: FlowTimingOptions,
): FlowResult {
  const existing = prevState.workers[actorId];
  if (!existing) {
    return { state: prevState, events: [] };
  }

  const events: FlowEvent[] = [];
  const nextWorkers: Record<string, FlowWorkerState> = { ...prevState.workers };
  const nextPieces: Record<number, MachinePieces> = {};
  for (const [k, v] of Object.entries(prevState.piecesBySeat)) {
    nextPieces[Number(k)] = { ...v };
  }
  const nextDroppedBundles = [...prevState.droppedBundles];
  let nextBundleSeq = prevState.nextBundleSeq;

  let worker = { ...existing };

  switch (worker.phase) {
    case 'helper_to_orchestrator': {
      // Pick up a stack from orchestrator and carry it to helper's machine
      const seat = worker.seatIndex !== undefined ? layout.machines[worker.seatIndex] : undefined;
      if (seat) {
        worker.phase = 'helper_to_machine';
        worker.pose = 'carrying';
        worker.targetU = seat.chairU;
        worker.targetY = seat.chairY;
        worker.targetX = seat.chairX;
        worker.carrying = true;
        worker.carryingColorHex = worker.projectColorHex;
        worker.seatedAtDesk = false;
      } else {
        worker.phase = 'working';
        worker.pose = 'standing';
      }
      nextWorkers[actorId] = worker;
      break;
    }

    case 'helper_to_machine': {
      // Drop stack on brown table and sew for 20-40s
      if (worker.seatIndex !== undefined) {
        nextPieces[worker.seatIndex] = {
          incoming: Math.min(MAX_PIECES, (nextPieces[worker.seatIndex]?.incoming ?? 0) + 5),
          done: nextPieces[worker.seatIndex]?.done ?? 0,
          colorHex: worker.projectColorHex,
        };
      }
      const [minSew, maxSew] = timing?.helperSewRange ?? [HELPER_SEW_MIN_MS, HELPER_SEW_MAX_MS];
      const { value: sewMs, nextState } = randomRangeInt(worker.rngState, minSew, maxSew);
      worker.phase = 'helper_sewing';
      worker.pose = 'sewing';
      worker.carrying = false;
      worker.seatedAtDesk = true;
      worker.phaseEndsAtMs = nowMs + sewMs;
      worker.rngState = nextState;
      delete worker.carryingColorHex;
      nextWorkers[actorId] = worker;
      break;
    }

    case 'helper_to_ortaci': {
      // Drop finished bundle on ortacı table, then head back to orchestrator
      const bundle: DroppedBundle = {
        id: `bundle-${nextBundleSeq++}`,
        projectPath: worker.projectPath,
        displayName: worker.displayName,
        colorHex: worker.projectColorHex,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + BUNDLE_FADE_MS,
      };
      nextDroppedBundles.push(bundle);
      events.push({ type: 'bundle_dropped', bundle });

      const orchSpot = orchestratorSpotFor(worker, nextWorkers, layout);
      worker.phase = 'helper_to_orchestrator';
      worker.pose = 'standing';
      worker.targetU = orchSpot.u;
      worker.targetY = orchSpot.y;
      worker.targetX = layout.room.x(orchSpot.u, orchSpot.y);
      worker.carrying = false;
      worker.seatedAtDesk = false;
      delete worker.carryingColorHex;
      nextWorkers[actorId] = worker;
      break;
    }

    case 'carrying_to_middle': {
      const bundle: DroppedBundle = {
        id: `bundle-${nextBundleSeq++}`,
        projectPath: worker.projectPath,
        displayName: worker.displayName,
        colorHex: worker.projectColorHex,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + BUNDLE_FADE_MS,
      };
      nextDroppedBundles.push(bundle);
      events.push({ type: 'bundle_dropped', bundle });

      worker.phase = 'returning_from_middle';
      worker.pose = 'standing';
      worker.targetU = worker.homeU;
      worker.targetY = worker.homeY;
      worker.targetX = worker.homeX;
      worker.carrying = false;
      worker.seatedAtDesk = false;
      delete worker.carryingColorHex;
      nextWorkers[actorId] = worker;
      break;
    }

    case 'returning_from_middle': {
      nextWorkers[actorId] = startIdleBetweenBreaks(worker, layout, nowMs, timing);
      break;
    }

    case 'walking_to_tea_corner': {
      // Picked up tea glass at tea corner -> walk to own machine, or free machine, or aisle spot
      const seatIdx = findFreeMachineSeat(worker, prevState.workers, layout, 'tea');
      if (seatIdx !== undefined && layout.machines[seatIdx]) {
        const seat = layout.machines[seatIdx]!;
        worker.phase = 'walking_tea_to_seat';
        worker.pose = 'tea';
        worker.breakSeatIndex = seatIdx;
        worker.targetU = seat.chairU;
        worker.targetY = seat.chairY;
        worker.targetX = seat.chairX;
        worker.seatedAtDesk = false;
      } else {
        const { spot, nextState } = pickSmokeSpot(worker, nextWorkers, layout);
        worker.rngState = nextState;
        worker.phase = 'walking_tea_to_seat';
        worker.pose = 'tea';
        worker.targetU = spot.u;
        worker.targetY = spot.y;
        worker.targetX = layout.room.x(spot.u, spot.y);
        worker.seatedAtDesk = false;
        delete worker.breakSeatIndex;
      }
      nextWorkers[actorId] = worker;
      break;
    }

    case 'walking_tea_to_seat':
    case 'walking_to_break': {
      if (worker.idleActivity === 'look_table') {
        const { value: durMs, nextState } = randomRangeInt(worker.rngState, 18_000, 35_000);
        worker.phase = 'on_break';
        worker.pose = 'inspecting';
        worker.seatedAtDesk = false;
        worker.phaseEndsAtMs = nowMs + durMs;
        worker.rngState = nextState;
        nextWorkers[actorId] = worker;
        break;
      }
      const kind = worker.breakKind ?? 'tea';
      const [minDur, maxDur] = timing?.breakDurationRanges?.[kind] ?? BREAK_DURATION_RANGES[kind];
      const { value: durMs, nextState } = randomRangeInt(worker.rngState, minDur, maxDur);
      worker.phase = 'on_break';
      worker.pose = kind === 'smoke' ? 'smoking' : kind === 'newspaper' ? 'newspaper' : 'tea';
      worker.seatedAtDesk =
        (kind === 'tea' || kind === 'newspaper') && worker.breakSeatIndex !== undefined;
      worker.phaseEndsAtMs = nowMs + durMs;
      worker.rngState = nextState;
      nextWorkers[actorId] = worker;
      break;
    }

    case 'returning_from_break': {
      nextWorkers[actorId] = startIdleBetweenBreaks(worker, layout, nowMs, timing);
      break;
    }

    case 'walking_loiter': {
      nextWorkers[actorId] = startLoitering(worker, layout, nowMs, timing);
      break;
    }

    case 'leaving_front': {
      delete nextWorkers[actorId];
      events.push({ type: 'worker_left', actorId });
      break;
    }

    default:
      nextWorkers[actorId] = worker;
      break;
  }

  return {
    state: {
      workers: nextWorkers,
      piecesBySeat: nextPieces,
      droppedBundles: nextDroppedBundles,
      nextBundleSeq,
    },
    events,
  };
}

/**
 * Merges flow-state desk occupancy (e.g. a loiterer drinking tea or reading a newspaper
 * at a free machine seat) back into the layout's machine seats.
 */
export function mergeFlowSeats(
  layout: WorkshopLayout,
  flowState: FlowState,
): WorkshopLayout {
  const seatedByIndex = new Map<number, FlowWorkerState>();
  for (const w of Object.values(flowState.workers)) {
    const idx = w.seatedAtDesk ? (w.breakSeatIndex ?? w.seatIndex) : w.seatIndex;
    if (idx !== undefined && !seatedByIndex.has(idx)) {
      seatedByIndex.set(idx, w);
    }
  }

  const machines: MachineSeatLayout[] = layout.machines.map((seat) => {
    const fw = seatedByIndex.get(seat.seatIndex);
    if (!fw) return seat;
    const isActuallySeated =
      fw.seatedAtDesk ||
      fw.phase === 'helper_sewing' ||
      (fw.phase === 'working' && fw.station === 'machine') ||
      (fw.phase === 'idle_between_breaks' && fw.seatIndex === seat.seatIndex);

    return {
      ...seat,
      occupied: seat.occupied || isActuallySeated,
      seatedWorker: isActuallySeated,
      ownerActorId: seat.ownerActorId ?? fw.id,
      projectPath: seat.projectPath ?? fw.projectPath,
      displayName: seat.displayName ?? fw.displayName,
      sessionTitle: seat.sessionTitle ?? fw.title,
      fabricColorHex: seat.fabricColorHex ?? fw.projectColorHex,
      ownerColorHex: seat.ownerColorHex ?? fw.colorHex,
    };
  });

  return { ...layout, machines };
}
