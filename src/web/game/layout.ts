import type {
  Activity,
  ProjectSnapshot,
  Status,
  WorkshopSnapshot,
} from '../../shared/types.js';
import {
  BROWN_TABLE_U0,
  BROWN_TABLE_U1,
  CENTER_AISLE_U,
  COAT_RAIL_U0,
  COAT_RAIL_U1,
  COAT_RAIL_Y,
  FRONT_EXIT_U,
  FRONT_EXIT_Y,
  IRON_STATION_COUNT,
  IRON_TABLE_U0,
  IRON_TABLE_U1,
  IRON_WORKER_U,
  LEFT_AISLE_U,
  LONG_TABLE_Y0,
  LONG_TABLE_Y1,
  MACHINE_TABLE_U0,
  MACHINE_TABLE_U1,
  MAX_MACHINE_ROWS,
  MIN_MACHINE_ROWS,
  ORTACI_TABLE_U0,
  ORTACI_TABLE_U1,
  QC_TABLE_U0,
  QC_TABLE_U1,
  RIGHT_AISLE_U,
  TEA_CORNER_U,
  TEA_CORNER_Y,
  TEA_PICKUP_U,
  TEA_PICKUP_Y,
  WALL_TABLE_LABEL_U,
  WALL_TABLE_STACK_U,
  WALL_TABLE_U0,
  WALL_TABLE_U1,
  computeFurnitureBoxes,
  computeIronRowSpecs,
  computeMachineRowYs,
  computeSlotFootprint,
  createRoomGeometry,
  generateLoiterSlots,
  slotsConflict,
  type FloorBox,
  type FloorPoint,
  type RoomGeometry,
} from './room.js';
import {
  stationFor,
  type BubbleKind,
  type StationZone,
  type WorkerPose,
} from './station.js';
import type { SpriteKey, SpriteManifestEntry } from './sprites.js';

export interface SeatRecord {
  seat: number;
  lastSeenMs: number;
}

export type SeatMap = Record<string, SeatRecord>;

export type ActorColorName = 'orange' | 'blue' | 'green' | 'grey';

export const ACTOR_COLORS: Record<ActorColorName, number> = {
  orange: 0xe87b35,
  blue: 0x4da6ff,
  green: 0x52c46d,
  grey: 0x9aa4b2,
};

export const PROJECT_COLORS = [
  0x263b5e, // navy
  0xc19a6b, // camel
  0x5c6b3c, // olive
  0x722f37, // burgundy
  0x3b3f46, // charcoal
  0xc99a2e, // mustard
  0x2c7873, // teal
  0xa84a28, // rust
  0x63395e, // plum
  0xc8b89a, // sand
  0x2d5a3d, // forest
  0x5b6e82, // slate
] as const;

export const SEAT_GRACE_MS = 10 * 60 * 1000;
export const WAIT_USER_SEAT_MS = 30 * 60 * 1000;
export const FINISHED_HELPER_MS = 30 * 60 * 1000;
export const TODAY_COAT_MS = 24 * 60 * 60 * 1000;
export const SESSION_WINDOW_MS = 72 * 60 * 60 * 1000;

export const MIN_MACHINE_SEATS = MIN_MACHINE_ROWS;
export const MAX_MACHINE_SEATS = MAX_MACHINE_ROWS;
export const MAX_TABLE_SPOTS = 6;
export const MAX_IRON_STATIONS = IRON_STATION_COUNT;
export const MAX_RAIL_COATS = 14;
export const MAX_BUNDLES_PER_PROJECT = 5;
export const MAX_ROOM_WORKERS = 26;

export const HUD_TOP_MARGIN = 48;
export const CAMERA_FIT_PAD_CSS = 6;
export const MIN_CSS_ZOOM = 0.4;
export const MAX_CSS_ZOOM = 3.0;

export function computeCameraFitCssZoom(
  worldWidth: number,
  worldHeight: number,
  viewportCssWidth: number,
  viewportCssHeight: number,
): number {
  if (worldWidth <= 0 || worldHeight <= 0) return 1;
  const availW = Math.max(1, viewportCssWidth - CAMERA_FIT_PAD_CSS * 2);
  const availH = Math.max(1, viewportCssHeight - HUD_TOP_MARGIN - CAMERA_FIT_PAD_CSS * 2);
  const fit = Math.min(availW / worldWidth, availH / worldHeight);
  return Math.max(MIN_CSS_ZOOM, Math.min(MAX_CSS_ZOOM, fit));
}

export interface MachineSeatLayout {
  seatIndex: number;
  u: number;
  y: number;
  y0: number;
  x: number;
  scale: number;
  workerScale: number;
  brownU0: number;
  brownU1: number;
  brownX: number;
  machineU0: number;
  machineU1: number;
  wallU0: number;
  wallU1: number;
  wallX: number;
  doneStackX: number;
  chairU: number;
  chairX: number;
  chairY: number;
  labelX: number;
  labelY: number;
  labelMaxWidth: number;
  occupied: boolean;
  seatedWorker: boolean;
  ownerActorId?: string;
  projectPath?: string;
  displayName?: string;
  sessionTitle?: string;
  fabricColorHex?: number;
  ownerColorHex?: number;
}

export interface LongTableLayout {
  kind: 'qc' | 'ortaci';
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  overflowCount: number;
}

export interface WallTableLayout {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

export interface TeaCornerLayout {
  u: number;
  y: number;
  x: number;
  pickupU: number;
  pickupY: number;
  pickupX: number;
}

export interface IronStationLayout {
  index: number;
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  workerU: number;
  workerX: number;
  workerY: number;
}

export interface BundleStackLayout {
  projectPath: string;
  displayName: string;
  count: number;
  colorHex: number;
  u: number;
  y: number;
  x: number;
}

export interface QcCoatLayout {
  workerId: string;
  projectPath: string;
  displayName: string;
  colorHex: number;
  u: number;
  y: number;
  x: number;
}

export interface HangingCoatLayout {
  id: string;
  projectPath: string;
  displayName: string;
  title: string;
  colorHex: number;
  u: number;
  y: number;
  x: number;
}

export type WorkerRole = 'active' | 'loiter' | 'finished_helper';

export interface WorkerLayout {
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
  lastTool?: string;
  lastCommand?: string;
  lastActivity: string;
  role: WorkerRole;
  isOrchestratorMain: boolean;
  seatIndex?: number;
  station: StationZone | 'loiter';
  pose: WorkerPose;
  handUp: boolean;
  bubble: BubbleKind | null;
  u: number;
  y: number;
  x: number;
}

export interface WorkshopLayout {
  room: RoomGeometry;
  seatMap: SeatMap;
  worldWidth: number;
  worldHeight: number;
  furnitureBoxes: FloorBox[];
  loiterSlots: FloorPoint[];
  teaCorner: TeaCornerLayout;
  coatRail: { u0: number; u1: number; y: number };
  frontExit: { u: number; y: number; x: number };
  machines: MachineSeatLayout[];
  machineOverflow: number;
  wallTable: WallTableLayout;
  qcTable: LongTableLayout;
  ortaciTable: LongTableLayout;
  ironStations: IronStationLayout[];
  ironOverflow: number;
  bundles: BundleStackLayout[];
  qcCoats: QcCoatLayout[];
  coats: HangingCoatLayout[];
  coatOverflow: number;
  workers: WorkerLayout[];
  sessionOverflow: number;
}

export interface LayoutOptions {
  nowMs?: number;
  previousStates?: ReadonlyMap<string, { station: StationZone; pose: WorkerPose }>;
  sprites?: ReadonlyMap<SpriteKey, SpriteManifestEntry>;
  viewportCssWidth?: number;
  viewportCssHeight?: number;
}

export function classifyModelColor(model?: string, helperKind?: 'subagent' | 'neon'): ActorColorName {
  if (helperKind === 'neon') return 'blue';
  if (!model) return 'grey';
  const lower = model.toLowerCase();
  if (lower.includes('claude')) return 'orange';
  if (lower.includes('gemini') || lower.includes('neon')) return 'blue';
  if (lower.includes('gpt') || lower.includes('codex') || lower.includes('o1') || lower.includes('o3')) {
    return 'green';
  }
  return 'grey';
}

function hashString(input: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

export function projectColor(projectPath: string): number {
  return PROJECT_COLORS[hashString(projectPath) % PROJECT_COLORS.length]!;
}

export function truncateProjectName(name: string, maxLen = 14): string {
  if (name.length <= maxLen) return name;
  return `${name.slice(0, Math.max(1, maxLen - 1))}…`;
}

function spreadY(y0: number, y1: number, count: number, index: number): number {
  if (count <= 1) return Math.round((y0 + y1) / 2);
  return Math.round(y0 + ((y1 - y0) * index) / (count - 1));
}

function parseMs(iso: string, fallback: number): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : fallback;
}

interface CandidateActor {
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
  lastTool?: string;
  lastCommand?: string;
  lastActivity: string;
  lastActivityMs: number;
  role: WorkerRole;
  isOrchestratorMain: boolean;
  needsMachine: boolean;
  station: StationZone | 'loiter';
  pose: WorkerPose;
  handUp: boolean;
  bubble: BubbleKind | null;
}

export function computeWorkshopLayout(
  snapshot: WorkshopSnapshot,
  savedSeatMap: SeatMap,
  options?: LayoutOptions,
): WorkshopLayout {
  const parsedGen = Date.parse(snapshot.generatedAt);
  const nowMs = options?.nowMs ?? (Number.isFinite(parsedGen) ? parsedGen : Date.now());
  const prevStates = options?.previousStates;

  let aspect: number | undefined;
  if (
    options?.viewportCssWidth &&
    options?.viewportCssHeight &&
    options.viewportCssWidth > 0 &&
    options.viewportCssHeight > HUD_TOP_MARGIN + 100
  ) {
    aspect = options.viewportCssWidth / (options.viewportCssHeight - HUD_TOP_MARGIN);
  }
  const room = createRoomGeometry(aspect);

  const rawCandidates: CandidateActor[] = [];
  const activeHelpersByProject = new Map<string, { project: ProjectSnapshot; count: number }>();

  interface CoatCandidate {
    id: string;
    projectPath: string;
    displayName: string;
    title: string;
    colorHex: number;
    lastActivityMs: number;
  }
  const coatCandidates: CoatCandidate[] = [];

  for (const project of snapshot.projects) {
    if (project.status === 'stored') continue;
    const pColor = projectColor(project.path);
    let projectActiveHelpers = 0;

    for (const session of project.sessions) {
      const sessionMs = parseMs(session.lastActivity, nowMs);
      const sessionAge = nowMs - sessionMs;
      const sessionActorId = `session:${project.path}:${session.id}`;

      const hasActiveHelper = session.helpers.some(
        (h) => h.status === 'active' && h.activity !== 'idle',
      );
      const isOrchestratorMain = Boolean(hasActiveHelper);

      // Coats: every session whose last turn finished today (within 24h, not actively working)
      const sessionTurnFinished =
        session.ended === true ||
        session.status === 'today' ||
        (session.status === 'active' && session.activity === 'waiting_user');
      if (sessionTurnFinished && sessionAge < TODAY_COAT_MS && session.status !== 'idle') {
        coatCandidates.push({
          id: sessionActorId,
          projectPath: project.path,
          displayName: project.displayName,
          title: session.title,
          colorHex: pColor,
          lastActivityMs: sessionMs,
        });
      }

      // Session actor eligibility:
      // - Ended via SessionEnd hook -> leaves (not included)
      // - Active working or waiting_approval or waiting_user < 30 min -> active actor
      // - Otherwise, if lastActivity within 72h -> loiter actor
      if (!session.ended) {
        const isWaitingTooLong =
          session.status === 'active' &&
          session.activity === 'waiting_user' &&
          sessionAge >= WAIT_USER_SEAT_MS;

        const sessionAssign = !isWaitingTooLong
          ? stationFor({
              status: session.status,
              activity: session.activity,
              lastCommand: session.lastCommand,
              isOrchestratorMain,
              previous: prevStates?.get(sessionActorId) ?? null,
            })
          : null;

        if (sessionAssign) {
          const colorName = classifyModelColor(session.model);
          const actor: CandidateActor = {
            id: sessionActorId,
            projectPath: project.path,
            displayName: project.displayName,
            sessionId: session.id,
            title: session.title,
            colorName,
            colorHex: ACTOR_COLORS[colorName],
            projectColorHex: pColor,
            status: session.status,
            activity: session.activity,
            lastActivity: session.lastActivity,
            lastActivityMs: sessionMs,
            role: 'active',
            isOrchestratorMain,
            needsMachine: !isOrchestratorMain,
            station: sessionAssign.station,
            pose: sessionAssign.pose,
            handUp: sessionAssign.handUp,
            bubble: sessionAssign.bubble,
          };
          if (session.model) actor.model = session.model;
          if (session.lastTool) actor.lastTool = session.lastTool;
          if (session.lastCommand) actor.lastCommand = session.lastCommand;
          rawCandidates.push(actor);
        } else if (sessionAge <= SESSION_WINDOW_MS) {
          // Idle / today / long-waiting session within 72h -> loiters in the aisles
          const colorName = classifyModelColor(session.model);
          const actor: CandidateActor = {
            id: sessionActorId,
            projectPath: project.path,
            displayName: project.displayName,
            sessionId: session.id,
            title: session.title,
            colorName,
            colorHex: ACTOR_COLORS[colorName],
            projectColorHex: pColor,
            status: session.status,
            activity: session.activity,
            lastActivity: session.lastActivity,
            lastActivityMs: sessionMs,
            role: 'loiter',
            isOrchestratorMain: false,
            needsMachine: false,
            station: 'loiter',
            pose: 'standing',
            handUp: false,
            bubble: null,
          };
          if (session.model) actor.model = session.model;
          if (session.lastTool) actor.lastTool = session.lastTool;
          if (session.lastCommand) actor.lastCommand = session.lastCommand;
          rawCandidates.push(actor);
        }
      }

      // Helpers (active or finished within 30 min)
      for (const helper of session.helpers) {
        const helperMs = parseMs(helper.lastActivity, nowMs);
        const helperAge = nowMs - helperMs;
        const helperActorId = `helper:${project.path}:${session.id}:${helper.id}`;

        const helperFinishedToday =
          (helper.status === 'today' || helper.activity === 'idle') &&
          helperAge < TODAY_COAT_MS &&
          helper.status !== 'idle' &&
          helper.status !== 'stored';
        if (helperFinishedToday) {
          coatCandidates.push({
            id: helperActorId,
            projectPath: project.path,
            displayName: project.displayName,
            title: helper.label,
            colorHex: pColor,
            lastActivityMs: helperMs,
          });
        }

        const helperAssign = stationFor({
          status: helper.status,
          activity: helper.activity,
          lastCommand: helper.lastCommand,
          isOrchestratorMain: false,
          previous: prevStates?.get(helperActorId) ?? null,
        });

        if (helperAssign) {
          projectActiveHelpers++;
          const colorName = classifyModelColor(
            helper.kind === 'neon' ? helper.label : session.model,
            helper.kind,
          );
          const actor: CandidateActor = {
            id: helperActorId,
            projectPath: project.path,
            displayName: project.displayName,
            sessionId: session.id,
            helperId: helper.id,
            helperKind: helper.kind,
            orchestratorId: sessionActorId,
            title: helper.label,
            colorName,
            colorHex: ACTOR_COLORS[colorName],
            projectColorHex: pColor,
            status: helper.status,
            activity: helper.activity,
            lastActivity: helper.lastActivity,
            lastActivityMs: helperMs,
            role: 'active',
            isOrchestratorMain: false,
            needsMachine: true,
            station: helperAssign.station,
            pose: helperAssign.pose,
            handUp: helperAssign.handUp,
            bubble: helperAssign.bubble,
          };
          if (helper.lastTool) actor.lastTool = helper.lastTool;
          if (helper.lastCommand) actor.lastCommand = helper.lastCommand;
          rawCandidates.push(actor);
        } else if (
          helper.status === 'today' &&
          helper.activity === 'idle' &&
          helperAge <= FINISHED_HELPER_MS
        ) {
          const colorName = classifyModelColor(
            helper.kind === 'neon' ? helper.label : session.model,
            helper.kind,
          );
          const actor: CandidateActor = {
            id: helperActorId,
            projectPath: project.path,
            displayName: project.displayName,
            sessionId: session.id,
            helperId: helper.id,
            helperKind: helper.kind,
            orchestratorId: sessionActorId,
            title: helper.label,
            colorName,
            colorHex: ACTOR_COLORS[colorName],
            projectColorHex: pColor,
            status: helper.status,
            activity: helper.activity,
            lastActivity: helper.lastActivity,
            lastActivityMs: helperMs,
            role: 'finished_helper',
            isOrchestratorMain: false,
            needsMachine: false,
            station: 'loiter',
            pose: 'standing',
            handUp: false,
            bubble: null,
          };
          if (helper.lastTool) actor.lastTool = helper.lastTool;
          if (helper.lastCommand) actor.lastCommand = helper.lastCommand;
          rawCandidates.push(actor);
        }
      }
    }

    if (projectActiveHelpers > 0) {
      activeHelpersByProject.set(project.path, { project, count: projectActiveHelpers });
    }
  }

  // Sort: active workers first, then finished helpers, then loiterers; newest first within each group
  const roleRank = (r: WorkerRole): number =>
    r === 'active' ? 0 : r === 'finished_helper' ? 1 : 2;
  rawCandidates.sort((a, b) => {
    const rd = roleRank(a.role) - roleRank(b.role);
    if (rd !== 0) return rd;
    if (b.lastActivityMs !== a.lastActivityMs) return b.lastActivityMs - a.lastActivityMs;
    return a.id.localeCompare(b.id);
  });

  const sessionOverflow = Math.max(0, rawCandidates.length - MAX_ROOM_WORKERS);
  const candidates = rawCandidates.slice(0, MAX_ROOM_WORKERS);

  // Machine seat assignment (stable, 10-minute grace period on freed seats)
  const activeMachineWorkers = candidates.filter((c) => c.needsMachine);
  const activeMachineIdSet = new Set(activeMachineWorkers.map((c) => c.id));

  const nextSeatMap: SeatMap = {};
  const occupiedSeats = new Set<number>();
  const seatByActorId = new Map<string, number>();

  for (const w of activeMachineWorkers) {
    const saved = savedSeatMap[w.id];
    if (
      saved &&
      Number.isInteger(saved.seat) &&
      saved.seat >= 0 &&
      saved.seat < MAX_MACHINE_SEATS &&
      !occupiedSeats.has(saved.seat)
    ) {
      occupiedSeats.add(saved.seat);
      seatByActorId.set(w.id, saved.seat);
      nextSeatMap[w.id] = { seat: saved.seat, lastSeenMs: nowMs };
    }
  }

  const reservedSeats = new Set<number>(occupiedSeats);
  for (const [actorId, rec] of Object.entries(savedSeatMap)) {
    if (activeMachineIdSet.has(actorId)) continue;
    if (
      Number.isInteger(rec.seat) &&
      rec.seat >= 0 &&
      rec.seat < MAX_MACHINE_SEATS &&
      nowMs - rec.lastSeenMs < SEAT_GRACE_MS &&
      !reservedSeats.has(rec.seat)
    ) {
      reservedSeats.add(rec.seat);
      nextSeatMap[actorId] = { seat: rec.seat, lastSeenMs: rec.lastSeenMs };
    }
  }

  let machineOverflow = 0;
  for (const w of activeMachineWorkers) {
    if (seatByActorId.has(w.id)) continue;
    let assigned = -1;
    for (let s = 0; s < MAX_MACHINE_SEATS; s++) {
      if (!reservedSeats.has(s)) {
        assigned = s;
        break;
      }
    }
    if (assigned === -1) {
      for (let s = 0; s < MAX_MACHINE_SEATS; s++) {
        if (!occupiedSeats.has(s)) {
          assigned = s;
          break;
        }
      }
    }
    if (assigned !== -1) {
      occupiedSeats.add(assigned);
      reservedSeats.add(assigned);
      seatByActorId.set(w.id, assigned);
      nextSeatMap[w.id] = { seat: assigned, lastSeenMs: nowMs };
    } else {
      machineOverflow++;
    }
  }

  const maxSeatIdx = Math.max(-1, ...occupiedSeats);
  const machineRowCount = Math.max(
    MIN_MACHINE_SEATS,
    Math.min(MAX_MACHINE_SEATS, maxSeatIdx + 1),
  );
  const machineRowYs = computeMachineRowYs(machineRowCount, room);

  const seatOwnerByIndex = new Map<number, CandidateActor>();
  for (const w of activeMachineWorkers) {
    const idx = seatByActorId.get(w.id);
    if (idx !== undefined) seatOwnerByIndex.set(idx, w);
  }

  const machines: MachineSeatLayout[] = machineRowYs.map((ry, seatIndex) => {
    const sc = room.scale(ry);
    const ws = room.workerScale(ry);
    const y0 = ry - 30 * ws;
    const u = (MACHINE_TABLE_U0 + MACHINE_TABLE_U1) / 2; // 0.655
    const brownU = (BROWN_TABLE_U0 + BROWN_TABLE_U1) / 2; // 0.505
    const wallU = (WALL_TABLE_U0 + WALL_TABLE_U1) / 2;
    const chairY = ry - 10 * ws;
    const doneStackX = room.x(WALL_TABLE_STACK_U, ry);
    const labelX = room.x(WALL_TABLE_LABEL_U, ry);
    const labelRightEdge = room.x(WALL_TABLE_U1 - 0.008, ry);
    const labelMaxWidth = Math.max(48, Math.floor(labelRightEdge - labelX));
    const owner = seatOwnerByIndex.get(seatIndex);

    const seat: MachineSeatLayout = {
      seatIndex,
      u,
      y: ry,
      y0,
      x: room.x(u, ry),
      scale: sc,
      workerScale: ws,
      brownU0: BROWN_TABLE_U0,
      brownU1: BROWN_TABLE_U1,
      brownX: room.x(brownU, ry),
      machineU0: MACHINE_TABLE_U0,
      machineU1: MACHINE_TABLE_U1,
      wallU0: WALL_TABLE_U0,
      wallU1: WALL_TABLE_U1,
      wallX: room.x(wallU, ry),
      doneStackX,
      chairU: u,
      chairX: room.x(u, chairY),
      chairY,
      labelX,
      labelY: room.tableTopY(ry) - 2 * sc,
      labelMaxWidth,
      occupied: Boolean(owner),
      seatedWorker: Boolean(owner && owner.station === 'machine'),
    };
    if (owner) {
      seat.ownerActorId = owner.id;
      seat.projectPath = owner.projectPath;
      seat.displayName = owner.displayName;
      seat.sessionTitle = owner.title;
      seat.fabricColorHex = owner.projectColorHex;
      seat.ownerColorHex = owner.colorHex;
    }
    return seat;
  });

  const wallTable: WallTableLayout = {
    u0: WALL_TABLE_U0,
    u1: WALL_TABLE_U1,
    y0: machines[0] ? Math.min(370, machines[0].y0) : 370,
    y1: machineRowYs[machineRowYs.length - 1]! + 1,
  };

  const ironSpecs = computeIronRowSpecs(room);
  const ironStations: IronStationLayout[] = ironSpecs.map((spec) => ({
    index: spec.index,
    u0: IRON_TABLE_U0,
    u1: IRON_TABLE_U1,
    y0: spec.y0,
    y1: spec.y1,
    workerU: spec.workerU,
    workerX: room.x(spec.workerU, spec.workerY),
    workerY: spec.workerY,
  }));

  const furnitureBoxes = computeFurnitureBoxes(room, machineRowYs);
  const loiterSlots = generateLoiterSlots(room, furnitureBoxes);

  // Partition active station workers
  const middleWorkers = candidates.filter((c) => c.role === 'active' && c.station === 'middle');
  const qcWorkers = candidates.filter(
    (c) => c.role === 'active' && (c.station === 'qc' || c.station === 'trim'),
  );
  const ironWorkers = candidates.filter((c) => c.role === 'active' && c.station === 'iron');
  const machineActiveWorkers = candidates.filter(
    (c) => c.role === 'active' && c.station === 'machine',
  );
  const loiterActors = candidates.filter((c) => c.role === 'loiter');
  const finishedHelpers = candidates.filter((c) => c.role === 'finished_helper');

  const qcTable: LongTableLayout = {
    kind: 'qc',
    u0: QC_TABLE_U0,
    u1: QC_TABLE_U1,
    y0: LONG_TABLE_Y0,
    y1: LONG_TABLE_Y1,
    overflowCount: Math.max(0, qcWorkers.length - MAX_TABLE_SPOTS),
  };

  const ortaciTable: LongTableLayout = {
    kind: 'ortaci',
    u0: ORTACI_TABLE_U0,
    u1: ORTACI_TABLE_U1,
    y0: LONG_TABLE_Y0,
    y1: LONG_TABLE_Y1,
    overflowCount: Math.max(0, middleWorkers.length - MAX_TABLE_SPOTS),
  };

  const ironOverflow = Math.max(0, ironWorkers.length - IRON_STATION_COUNT);

  const workers: WorkerLayout[] = [];
  const orchestratorPosById = new Map<string, FloorPoint>();

  const pushWorker = (
    c: CandidateActor,
    u: number,
    y: number,
    seatIndex?: number,
  ): void => {
    const w: WorkerLayout = {
      id: c.id,
      projectPath: c.projectPath,
      displayName: c.displayName,
      sessionId: c.sessionId,
      title: c.title,
      colorName: c.colorName,
      colorHex: c.colorHex,
      projectColorHex: c.projectColorHex,
      status: c.status,
      activity: c.activity,
      lastActivity: c.lastActivity,
      role: c.role,
      isOrchestratorMain: c.isOrchestratorMain,
      station: c.station,
      pose: c.pose,
      handUp: c.handUp,
      bubble: c.bubble,
      u,
      y,
      x: room.x(u, y),
    };
    if (c.helperId) w.helperId = c.helperId;
    if (c.helperKind) w.helperKind = c.helperKind;
    if (c.orchestratorId) w.orchestratorId = c.orchestratorId;
    if (c.model) w.model = c.model;
    if (c.lastTool) w.lastTool = c.lastTool;
    if (c.lastCommand) w.lastCommand = c.lastCommand;
    if (seatIndex !== undefined) w.seatIndex = seatIndex;
    workers.push(w);
  };

  // 1. Machine active workers
  for (const w of machineActiveWorkers) {
    const idx = seatByActorId.get(w.id);
    if (idx === undefined) continue;
    const seat = machines[idx]!;
    pushWorker(w, seat.chairU, seat.chairY, idx);
  }

  // 2. Orchestrators in the center aisle between QC and Ortacı tables
  const visibleMiddle = middleWorkers.slice(0, MAX_TABLE_SPOTS);
  visibleMiddle.forEach((w, i) => {
    const y = spreadY(485, 890, visibleMiddle.length, i);
    const u = CENTER_AISLE_U;
    orchestratorPosById.set(w.id, { u, y });
    pushWorker(w, u, y, seatByActorId.get(w.id));
  });

  // 3. QC & trim workers standing in the left aisle beside the QC table
  const visibleQc = qcWorkers.slice(0, MAX_TABLE_SPOTS);
  const qcCoats: QcCoatLayout[] = [];
  visibleQc.forEach((w, i) => {
    const y = spreadY(480, 900, visibleQc.length, i);
    const workerU = LEFT_AISLE_U + 0.04;
    pushWorker(w, workerU, y, seatByActorId.get(w.id));
    const coatU = (QC_TABLE_U0 + QC_TABLE_U1) / 2;
    qcCoats.push({
      workerId: w.id,
      projectPath: w.projectPath,
      displayName: w.displayName,
      colorHex: w.projectColorHex,
      u: coatU,
      y,
      x: room.x(coatU, y),
    });
  });

  // 4. Ironing workers standing between left wall and ironing table
  const visibleIron = ironWorkers.slice(0, IRON_STATION_COUNT);
  visibleIron.forEach((w, i) => {
    const station = ironStations[i]!;
    pushWorker(w, station.workerU, station.workerY, seatByActorId.get(w.id));
  });

  // 5. Loitering idle sessions + finished helpers (deterministic non-overlapping slots)
  const usedSlotIndices = new Set<number>();

  // Reserve slots whose body/name footprint conflicts with active standing workers (orchestrators, QC workers)
  const activeFootprints = workers
    .filter((w) => w.station !== 'machine' && w.station !== 'iron')
    .map((w) => computeSlotFootprint(room, w.u, w.y, furnitureBoxes));

  const isSlotClearOfActive = (slot: FloorPoint): boolean => {
    const fp = computeSlotFootprint(room, slot.u, slot.y, furnitureBoxes);
    return !activeFootprints.some((activeFp) => slotsConflict(fp, activeFp));
  };

  // Finished helpers loiter near their orchestrator
  for (const fh of finishedHelpers) {
    const orchPos = fh.orchestratorId ? orchestratorPosById.get(fh.orchestratorId) : undefined;
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < loiterSlots.length; i++) {
      if (usedSlotIndices.has(i)) continue;
      const slot = loiterSlots[i]!;
      if (!isSlotClearOfActive(slot)) continue;
      const d = orchPos
        ? Math.hypot((slot.u - orchPos.u) * 500, slot.y - orchPos.y)
        : Math.hypot((slot.u - RIGHT_AISLE_U) * 500, slot.y - 680);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      usedSlotIndices.add(bestIdx);
      const slot = loiterSlots[bestIdx]!;
      pushWorker(fh, slot.u, slot.y);
    }
  }

  // Idle sessions: deterministic slot per id
  for (const loiterer of loiterActors) {
    if (loiterSlots.length === 0) break;
    const startIdx = hashString(loiterer.id) % loiterSlots.length;
    let picked = -1;
    for (let offset = 0; offset < loiterSlots.length; offset++) {
      const idx = (startIdx + offset) % loiterSlots.length;
      if (usedSlotIndices.has(idx)) continue;
      if (!isSlotClearOfActive(loiterSlots[idx]!)) continue;
      picked = idx;
      break;
    }
    if (picked === -1) {
      for (let offset = 0; offset < loiterSlots.length; offset++) {
        const idx = (startIdx + offset) % loiterSlots.length;
        if (!usedSlotIndices.has(idx)) {
          picked = idx;
          break;
        }
      }
    }
    if (picked !== -1) {
      usedSlotIndices.add(picked);
      const slot = loiterSlots[picked]!;
      pushWorker(loiterer, slot.u, slot.y);
    }
  }

  // Bundles on the ortacı table for projects with active helpers
  const bundleList = [...activeHelpersByProject.values()];
  const ortaciCenterU = (ORTACI_TABLE_U0 + ORTACI_TABLE_U1) / 2;
  const bundles: BundleStackLayout[] = bundleList.map((item, idx) => {
    const y = spreadY(485, 880, bundleList.length, idx);
    return {
      projectPath: item.project.path,
      displayName: item.project.displayName,
      count: Math.min(MAX_BUNDLES_PER_PROJECT, item.count),
      colorHex: projectColor(item.project.path),
      u: ortaciCenterU,
      y,
      x: room.x(ortaciCenterU, y),
    };
  });

  // Hanging coats on the back-wall rail (finished today, max 14 + overflow)
  coatCandidates.sort((a, b) => b.lastActivityMs - a.lastActivityMs || a.id.localeCompare(b.id));
  const coatOverflow = Math.max(0, coatCandidates.length - MAX_RAIL_COATS);
  const visibleCoats = coatCandidates.slice(0, MAX_RAIL_COATS);
  const coats: HangingCoatLayout[] = visibleCoats.map((c, idx) => {
    const u =
      visibleCoats.length === 1
        ? (COAT_RAIL_U0 + COAT_RAIL_U1) / 2
        : COAT_RAIL_U0 + ((COAT_RAIL_U1 - COAT_RAIL_U0) * idx) / (visibleCoats.length - 1);
    return {
      id: c.id,
      projectPath: c.projectPath,
      displayName: c.displayName,
      title: c.title,
      colorHex: c.colorHex,
      u,
      y: COAT_RAIL_Y,
      x: room.x(u, COAT_RAIL_Y),
    };
  });

  return {
    room,
    seatMap: nextSeatMap,
    worldWidth: room.width,
    worldHeight: room.height,
    furnitureBoxes,
    loiterSlots,
    teaCorner: {
      u: TEA_CORNER_U,
      y: TEA_CORNER_Y,
      x: room.x(TEA_CORNER_U, TEA_CORNER_Y),
      pickupU: TEA_PICKUP_U,
      pickupY: TEA_PICKUP_Y,
      pickupX: room.x(TEA_PICKUP_U, TEA_PICKUP_Y),
    },
    coatRail: { u0: COAT_RAIL_U0, u1: COAT_RAIL_U1, y: COAT_RAIL_Y },
    frontExit: {
      u: FRONT_EXIT_U,
      y: FRONT_EXIT_Y,
      x: room.x(FRONT_EXIT_U, FRONT_EXIT_Y),
    },
    machines,
    machineOverflow,
    wallTable,
    qcTable,
    ortaciTable,
    ironStations,
    ironOverflow,
    bundles,
    qcCoats,
    coats,
    coatOverflow,
    workers,
    sessionOverflow,
  };
}
