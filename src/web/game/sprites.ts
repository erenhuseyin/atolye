import type { FlowPose } from './flow.js';

export const MACHINIST_VARIANTS = ['a', 'b', 'c', 'd'] as const;
export type MachinistVariant = (typeof MACHINIST_VARIANTS)[number];
export type WorkerVariant = MachinistVariant | 'ortaci';

export const POSE_SHEET_KEYS = [
  'worker-a-walk',
  'worker-a-work',
  'worker-a-idle',
  'worker-b-walk',
  'worker-b-work',
  'worker-b-idle',
  'worker-c-walk',
  'worker-c-work',
  'worker-c-idle',
  'worker-d-walk',
  'worker-d-work',
  'worker-d-idle',
  'ortaci-walk',
  'ortaci-work',
  'ortaci-idle',
] as const;

export type PoseSheetKey = (typeof POSE_SHEET_KEYS)[number];

export const KNOWN_SPRITE_KEYS = [
  'pvc-window',
  'ac-side',
  'machine-table',
  'chair',
  'piece-stack',
  'piece-single',
  'coat-flat',
  'coat-hanging',
  'tea-corner',
  'icons',
  ...POSE_SHEET_KEYS,
] as const;

export type SpriteKey = (typeof KNOWN_SPRITE_KEYS)[number];

const KNOWN_KEY_SET: ReadonlySet<string> = new Set(KNOWN_SPRITE_KEYS);
const POSE_SHEET_KEY_SET: ReadonlySet<string> = new Set(POSE_SHEET_KEYS);

export const POSE_FRAME_COUNT = 8;
export const ICON_FRAME_COUNT = 6;

export const WALK_FRAME = {
  front1: 0,
  front2: 1,
  side1: 2,
  side2: 3,
  back1: 4,
  back2: 5,
  handup: 6,
  carry: 7,
} as const;

export const WORK_FRAME = {
  sewing: 0,
  clipboard: 0,
  standing: 1,
  inspecting: 2,
  trimming: 3,
  ironing: 4,
  smoking: 5,
  newspaper: 6,
  tea: 7,
} as const;

export const IDLE_FRAME = {
  ironSide1: 0,
  ironSide2: 1,
  pointing: 0,
  writing: 1,
  armsFolded: 2,
  handsBehind: 3,
  stretching: 4,
  chatting: 5,
  wipingNeck: 6,
  teaSeated: 7,
} as const;

export const ICON_FRAME = {
  alert: 0,
  dots: 1,
  question: 2,
  tea: 3,
  paper: 4,
  steam: 5,
} as const;

export type IconFrameName = keyof typeof ICON_FRAME;
export type WalkDirection = 'down' | 'up' | 'left' | 'right';

export interface SpriteManifestEntry {
  file: string;
  width: number;
  height: number;
  scale?: number;
  frameWidth?: number;
  frameHeight?: number;
  baselineOffset?: number;
  sliceTop?: number;
  sliceBottom?: number;
  plainEndWidth?: number;
}

export interface SpriteManifest {
  scale?: number;
  sprites: SpriteManifestEntry[];
}

export function entryScale(entry: SpriteManifestEntry | undefined): number {
  if (!entry || !entry.scale || !Number.isFinite(entry.scale) || entry.scale <= 0) {
    return 1;
  }
  return entry.scale;
}

export function spriteWorldWidth(entry: SpriteManifestEntry): number {
  const s = entryScale(entry);
  return entry.width > 0 ? entry.width / s : 0;
}

export function spriteWorldHeight(entry: SpriteManifestEntry): number {
  const s = entryScale(entry);
  return entry.height > 0 ? entry.height / s : 0;
}

export function spriteWorldFrameWidth(entry: SpriteManifestEntry): number {
  const s = entryScale(entry);
  const w = entry.frameWidth ?? entry.width;
  return w > 0 ? w / s : 0;
}

export function spriteWorldFrameHeight(entry: SpriteManifestEntry): number {
  const s = entryScale(entry);
  const h = entry.frameHeight ?? entry.height;
  return h > 0 ? h / s : 0;
}

export function spriteWorldBaselineOffset(entry: SpriteManifestEntry): number {
  const s = entryScale(entry);
  const b = entry.baselineOffset ?? 0;
  return b > 0 ? b / s : 0;
}

export const EMPTY_MANIFEST: SpriteManifest = { sprites: [] };

export function isPoseSheetKey(key: SpriteKey): key is PoseSheetKey {
  return POSE_SHEET_KEY_SET.has(key);
}

export function spriteKeyFromFile(file: string): SpriteKey | null {
  if (!file || file.includes('/') || file.includes('\\')) return null;
  const lower = file.toLowerCase();
  if (!lower.endsWith('.png')) return null;
  const stem = lower.slice(0, -4);
  return KNOWN_KEY_SET.has(stem) ? (stem as SpriteKey) : null;
}

function parsePositiveInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.floor(val);
  }
  return undefined;
}

function parseNonNegativeInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return Math.floor(val);
  }
  return undefined;
}

export function parseManifest(raw: unknown): SpriteManifest {
  if (!raw || typeof raw !== 'object') {
    return { sprites: [] };
  }
  const rawObj = raw as { scale?: unknown; sprites?: unknown };
  const topScale =
    typeof rawObj.scale === 'number' && Number.isFinite(rawObj.scale) && rawObj.scale > 0
      ? rawObj.scale
      : undefined;
  const candidate = rawObj.sprites;
  if (!Array.isArray(candidate)) {
    return { sprites: [] };
  }

  const seen = new Set<SpriteKey>();
  const sprites: SpriteManifestEntry[] = [];

  for (const item of candidate) {
    let file: string | null = null;
    let width = 0;
    let height = 0;
    let scale: number | undefined = topScale;
    let frameWidth: number | undefined;
    let frameHeight: number | undefined;
    let baselineOffset: number | undefined;
    let sliceTop: number | undefined;
    let sliceBottom: number | undefined;
    let plainEndWidth: number | undefined;

    if (typeof item === 'string') {
      file = item;
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (typeof rec.file === 'string') {
        file = rec.file;
      }
      width = parsePositiveInt(rec.width) ?? 0;
      height = parsePositiveInt(rec.height) ?? 0;
      if (typeof rec.scale === 'number' && Number.isFinite(rec.scale) && rec.scale > 0) {
        scale = rec.scale;
      }
      frameWidth = parsePositiveInt(rec.frameWidth);
      frameHeight = parsePositiveInt(rec.frameHeight);
      baselineOffset = parseNonNegativeInt(rec.baselineOffset);
      sliceTop = parsePositiveInt(rec.sliceTop);
      sliceBottom = parsePositiveInt(rec.sliceBottom);
      plainEndWidth = parsePositiveInt(rec.plainEndWidth);
    }

    if (!file) continue;
    const key = spriteKeyFromFile(file);
    if (!key || seen.has(key)) continue;

    seen.add(key);
    const entry: SpriteManifestEntry = { file, width, height };
    if (scale !== undefined) entry.scale = scale;
    if (frameWidth !== undefined) entry.frameWidth = frameWidth;
    if (frameHeight !== undefined) entry.frameHeight = frameHeight;
    if (baselineOffset !== undefined) entry.baselineOffset = baselineOffset;
    if (sliceTop !== undefined) entry.sliceTop = sliceTop;
    if (sliceBottom !== undefined) entry.sliceBottom = sliceBottom;
    if (plainEndWidth !== undefined) entry.plainEndWidth = plainEndWidth;
    sprites.push(entry);
  }

  const out: SpriteManifest = { sprites };
  if (topScale !== undefined) out.scale = topScale;
  return out;
}

export function stripFrameSize(
  entry: SpriteManifestEntry,
  frameCount: number,
): { frameWidth: number; frameHeight: number } | null {
  const frameWidth =
    entry.frameWidth && entry.frameWidth > 0
      ? Math.floor(entry.frameWidth)
      : Math.floor(entry.width / frameCount);
  const frameHeight =
    entry.frameHeight && entry.frameHeight > 0
      ? Math.floor(entry.frameHeight)
      : Math.floor(entry.height);
  if (frameWidth <= 0 || frameHeight <= 0) return null;
  if (entry.width > 0 && frameWidth * frameCount > entry.width) return null;
  if (entry.height > 0 && frameHeight > entry.height) return null;
  return { frameWidth, frameHeight };
}

export function iconsFrameSize(
  entry: SpriteManifestEntry,
): { frameWidth: number; frameHeight: number } | null {
  return stripFrameSize(entry, ICON_FRAME_COUNT);
}

export function poseSheetFrameSize(
  entry: SpriteManifestEntry,
): { frameWidth: number; frameHeight: number } | null {
  return stripFrameSize(entry, POSE_FRAME_COUNT);
}

export function spriteEntries(
  manifest: SpriteManifest | null | undefined,
): Map<SpriteKey, SpriteManifestEntry> {
  const map = new Map<SpriteKey, SpriteManifestEntry>();
  if (!manifest || !Array.isArray(manifest.sprites)) {
    return map;
  }

  for (const entry of manifest.sprites) {
    if (!entry || typeof entry.file !== 'string') continue;
    const key = spriteKeyFromFile(entry.file);
    if (!key || map.has(key)) continue;
    if (key === 'icons' && !iconsFrameSize(entry)) continue;
    if (isPoseSheetKey(key) && !poseSheetFrameSize(entry)) continue;
    map.set(key, entry);
  }

  return map;
}

export function spriteSet(manifest: SpriteManifest | null | undefined): Set<SpriteKey> {
  return new Set(spriteEntries(manifest).keys());
}

export function variantSheetKey(
  variant: WorkerVariant,
  sheet: 'walk' | 'work' | 'idle',
): PoseSheetKey {
  if (variant === 'ortaci') {
    if (sheet === 'walk') return 'ortaci-walk';
    if (sheet === 'idle') return 'ortaci-idle';
    return 'ortaci-work';
  }
  return `worker-${variant}-${sheet}` as PoseSheetKey;
}

function stableHash(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function availableMachinistVariants(
  available: ReadonlySet<SpriteKey>,
): MachinistVariant[] {
  return MACHINIST_VARIANTS.filter(
    (v) =>
      available.has(variantSheetKey(v, 'walk')) || available.has(variantSheetKey(v, 'work')),
  );
}

/**
 * Picks a stable variant for a worker from the variants present in the manifest.
 * Orchestrator mains and the NPC courier "sen" use `ortaci` (falling back to an
 * existing machinist variant if `ortaci` sheets are missing).
 */
export function chooseWorkerVariant(
  workerId: string,
  isOrtaci: boolean,
  available: ReadonlySet<SpriteKey>,
): WorkerVariant | null {
  const hasOrtaci = available.has('ortaci-walk') || available.has('ortaci-work');
  const machinists = availableMachinistVariants(available);

  if (isOrtaci) {
    if (hasOrtaci) return 'ortaci';
    return machinists[0] ?? null;
  }

  if (machinists.length > 0) {
    return machinists[stableHash(workerId) % machinists.length]!;
  }
  return hasOrtaci ? 'ortaci' : null;
}

export const NEIGHBOUR_VARIANT_RADIUS_PX = 190;

/**
 * Assigns variants to all currently visible workers so that:
 * - Already-present workers keep their previously assigned variant (stable while present).
 * - New machinists avoid matching immediate neighbours' variants when positions (x, y) are given,
 *   then pick the least-used available machinist variant (deterministic tie-break).
 * - Orchestrator mains / NPCs use `ortaci` (falling back to least-used machinist if absent).
 */
export function assignWorkerVariants(
  workers: ReadonlyArray<{ id: string; isOrtaci: boolean; x?: number; y?: number }>,
  previous: ReadonlyMap<string, WorkerVariant>,
  available: ReadonlySet<SpriteKey>,
): Map<string, WorkerVariant> {
  const hasOrtaci = available.has('ortaci-walk') || available.has('ortaci-work');
  const machinists = availableMachinistVariants(available);
  const machinistSet = new Set<WorkerVariant>(machinists);

  const result = new Map<string, WorkerVariant>();
  const posById = new Map<string, { x: number; y: number }>();
  const counts = new Map<MachinistVariant, number>();
  for (const v of machinists) counts.set(v, 0);

  const pending: Array<{ id: string; isOrtaci: boolean; x?: number; y?: number }> = [];

  for (const w of workers) {
    if (w.x !== undefined && w.y !== undefined) {
      posById.set(w.id, { x: w.x, y: w.y });
    }
    const prev = previous.get(w.id);
    if (w.isOrtaci) {
      if (hasOrtaci) {
        result.set(w.id, 'ortaci');
        continue;
      }
      if (prev && prev !== 'ortaci' && machinistSet.has(prev)) {
        result.set(w.id, prev);
        counts.set(prev, (counts.get(prev) ?? 0) + 1);
        continue;
      }
      pending.push(w);
    } else {
      if (prev && prev !== 'ortaci' && machinistSet.has(prev)) {
        result.set(w.id, prev);
        counts.set(prev, (counts.get(prev) ?? 0) + 1);
        continue;
      }
      pending.push(w);
    }
  }

  // Sort pending deterministically by position (top-to-bottom, left-to-right) when positions exist
  // so adjacent slots are coloured cleanly like a graph colouring
  pending.sort((a, b) => {
    const ay = a.y ?? 0;
    const by = b.y ?? 0;
    if (ay !== by) return ay - by;
    const ax = a.x ?? 0;
    const bx = b.x ?? 0;
    if (ax !== bx) return ax - bx;
    return a.id.localeCompare(b.id);
  });

  for (const w of pending) {
    if (machinists.length > 0) {
      const neighbourVariants = new Set<WorkerVariant>();
      if (w.x !== undefined && w.y !== undefined) {
        for (const [otherId, otherVar] of result) {
          const op = posById.get(otherId);
          if (!op) continue;
          if (Math.hypot(w.x - op.x, w.y - op.y) <= NEIGHBOUR_VARIANT_RADIUS_PX) {
            neighbourVariants.add(otherVar);
          }
        }
      }

      const distinctPool = machinists.filter((v) => !neighbourVariants.has(v));
      const pool = distinctPool.length > 0 ? distinctPool : machinists;

      let minCount = Infinity;
      for (const v of pool) {
        const c = counts.get(v) ?? 0;
        if (c < minCount) minCount = c;
      }
      const leastUsed = pool.filter((v) => (counts.get(v) ?? 0) === minCount);
      const picked = leastUsed[stableHash(w.id) % leastUsed.length]!;
      result.set(w.id, picked);
      counts.set(picked, (counts.get(picked) ?? 0) + 1);
    } else if (hasOrtaci) {
      result.set(w.id, 'ortaci');
    }
  }

  return result;
}

export interface ResolveWorkerFrameInput {
  variant: WorkerVariant;
  pose: FlowPose;
  handUp?: boolean;
  walking?: boolean;
  carrying?: boolean;
  direction?: WalkDirection;
  walkStep?: 0 | 1;
  isOrtaci?: boolean;
  hasIdleSheet?: boolean;
  seatedTea?: boolean;
}

export interface ResolvedWorkerFrame {
  sheetKey: PoseSheetKey;
  frame: number;
  flipX: boolean;
}

/**
 * Maps a worker's variant, pose, walking state, carrying state and direction
 * to the exact pose sheet key, frame index, and horizontal mirror flag.
 */
export function resolveWorkerFrame(input: ResolveWorkerFrameInput): ResolvedWorkerFrame {
  const {
    variant,
    pose,
    handUp = false,
    walking = false,
    carrying = false,
    direction = 'down',
    walkStep = 0,
    isOrtaci = variant === 'ortaci',
    hasIdleSheet = false,
    seatedTea = false,
  } = input;

  const walkKey = variantSheetKey(variant, 'walk');
  const workKey = variantSheetKey(variant, 'work');
  const idleKey = variantSheetKey(variant, 'idle');

  if (walking) {
    if (carrying || pose === 'carrying' || pose === 'ortaci-carrying') {
      if (direction === 'up') {
        return { sheetKey: walkKey, frame: WALK_FRAME.back1 + walkStep, flipX: false };
      }
      return { sheetKey: walkKey, frame: WALK_FRAME.carry, flipX: direction === 'left' };
    }

    switch (direction) {
      case 'right':
        return { sheetKey: walkKey, frame: WALK_FRAME.side1 + walkStep, flipX: false };
      case 'left':
        return { sheetKey: walkKey, frame: WALK_FRAME.side1 + walkStep, flipX: true };
      case 'up':
        return { sheetKey: walkKey, frame: WALK_FRAME.back1 + walkStep, flipX: false };
      case 'down':
      default:
        return { sheetKey: walkKey, frame: WALK_FRAME.front1 + walkStep, flipX: false };
    }
  }

  if (handUp) {
    return { sheetKey: walkKey, frame: WALK_FRAME.handup, flipX: false };
  }

  switch (pose) {
    case 'sewing':
    case 'seated':
      return { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.sewing, flipX: false };
    case 'ortaci-standing':
      return { sheetKey: workKey, frame: WORK_FRAME.clipboard, flipX: false };
    case 'standing':
      return { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.standing, flipX: false };
    case 'inspecting':
      return { sheetKey: workKey, frame: WORK_FRAME.inspecting, flipX: false };
    case 'trimming':
      return { sheetKey: workKey, frame: WORK_FRAME.trimming, flipX: false };
    case 'ironing':
      // Ironer stands between left wall and ironing table:
      // use idle sheet ironSide1/ironSide2 when present, else front-facing work ironing frame.
      if (hasIdleSheet && !isOrtaci) {
        return { sheetKey: idleKey, frame: IDLE_FRAME.ironSide1 + walkStep, flipX: false };
      }
      return { sheetKey: workKey, frame: WORK_FRAME.ironing, flipX: false };
    case 'smoking':
      return { sheetKey: workKey, frame: WORK_FRAME.smoking, flipX: false };
    case 'newspaper':
      return { sheetKey: workKey, frame: WORK_FRAME.newspaper, flipX: false };
    case 'tea':
      if (seatedTea && hasIdleSheet) {
        return { sheetKey: idleKey, frame: IDLE_FRAME.teaSeated, flipX: false };
      }
      return { sheetKey: workKey, frame: WORK_FRAME.tea, flipX: false };
    case 'loiter-arms':
      return hasIdleSheet
        ? { sheetKey: idleKey, frame: IDLE_FRAME.armsFolded, flipX: false }
        : { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.standing, flipX: false };
    case 'loiter-behind':
      return hasIdleSheet
        ? { sheetKey: idleKey, frame: IDLE_FRAME.handsBehind, flipX: false }
        : { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.standing, flipX: false };
    case 'loiter-stretch':
      return hasIdleSheet
        ? { sheetKey: idleKey, frame: IDLE_FRAME.stretching, flipX: false }
        : { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.standing, flipX: false };
    case 'loiter-chat':
      return hasIdleSheet
        ? { sheetKey: idleKey, frame: IDLE_FRAME.chatting, flipX: false }
        : { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.standing, flipX: false };
    case 'loiter-wipe':
      return hasIdleSheet
        ? { sheetKey: idleKey, frame: IDLE_FRAME.wipingNeck, flipX: false }
        : { sheetKey: workKey, frame: isOrtaci ? WORK_FRAME.clipboard : WORK_FRAME.standing, flipX: false };
    case 'carrying':
    case 'ortaci-carrying':
      return { sheetKey: walkKey, frame: WALK_FRAME.carry, flipX: false };
  }
}

export function directionFromDelta(dx: number, dy: number): WalkDirection {
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left';
  }
  return dy >= 0 ? 'down' : 'up';
}

export function computePixelScale(
  texWidth: number,
  texHeight: number,
  targetWidth: number,
  targetHeight: number,
): number {
  if (texWidth <= 0 || texHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    return 1;
  }
  const fit = Math.min(targetWidth / texWidth, targetHeight / texHeight);
  return fit >= 1 ? Math.floor(fit) : fit;
}
