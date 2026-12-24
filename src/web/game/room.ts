export interface Point2D {
  x: number;
  y: number;
}

export interface FloorPoint {
  u: number;
  y: number;
}

export interface FloorBox {
  name: string;
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SlotFootprint {
  u: number;
  y: number;
  x: number;
  nameCenterX: number;
  fontPx: number;
  maxChars: number;
  body: ScreenRect;
  name: ScreenRect;
}

export interface PerspectiveTableQuads {
  shadow: Point2D[];
  backLeftLeg: Point2D[];
  backRightLeg: Point2D[];
  leftLeg: Point2D[];
  rightLeg: Point2D[];
  innerSideFace: Point2D[] | null;
  frontPanel: Point2D[];
  top: Point2D[];
  frontEdge: Point2D[];
  topY0: number;
  topY1: number;
}

export const ROOM_BASE_WIDTH = 1600;
export const ROOM_HEIGHT = 1040;
export const ROOM_BACK_Y = 330;
export const ROOM_FRONT_Y = 1040;
export const ROOM_CEIL_Y = 100;
export const ROOM_BASE_BACK_HALF_W = 500;
export const ROOM_BASE_FRONT_HALF_W = 800;
export const ROOM_BACK_RATIO = ROOM_BASE_BACK_HALF_W / ROOM_BASE_FRONT_HALF_W; // 0.625

export const ROOM_MIN_ASPECT = 1.35;
export const ROOM_MAX_ASPECT = 2.0;

export const WORKER_SCALE_FACTOR = 1.28;
export const TABLE_HEIGHT = 62;
export const SEATED_WORKER_LIFT_WORLD_Y = 32;
export const LOITER_SLOT_GAP = 4;

export const MIN_MACHINE_ROWS = 10;
export const MAX_MACHINE_ROWS = 14;
export const IRON_STATION_COUNT = 4;

// Floor-space u bounds for all furniture (u in [-1, 1])
export const IRON_WORKER_U = -0.84;
export const IRON_TABLE_U0 = -0.8;
export const IRON_TABLE_U1 = -0.68;

export const LEFT_AISLE_U = -0.55;
export const QC_TABLE_U0 = -0.42;
export const QC_TABLE_U1 = -0.24;

export const CENTER_AISLE_U = -0.11;
export const ORTACI_TABLE_U0 = 0.02;
export const ORTACI_TABLE_U1 = 0.2;

export const RIGHT_AISLE_U = 0.33;
export const BROWN_TABLE_U0 = 0.46;
export const BROWN_TABLE_U1 = 0.55;
export const MACHINE_TABLE_U0 = 0.55;
export const MACHINE_TABLE_U1 = 0.76;
export const WALL_TABLE_U0 = 0.76;
export const WALL_TABLE_U1 = 0.97;
export const WALL_TABLE_STACK_U = WALL_TABLE_U0 + 0.032;
export const WALL_TABLE_LABEL_U = WALL_TABLE_U0 + 0.068;

export const LONG_TABLE_Y0 = 400;
export const LONG_TABLE_Y1 = 985;
/** The orchestrator's ledger lies on the front end of his table, in front of the bundles. */
export const LEDGER_U0 = 0.05;
export const LEDGER_U1 = 0.17;
export const LEDGER_Y0 = 922;
export const LEDGER_Y1 = 970;

export const TEA_CORNER_U = -0.74;
export const TEA_CORNER_Y = 372;
export const TEA_PICKUP_U = -0.62;
export const TEA_PICKUP_Y = 392;

export const COAT_RAIL_U0 = -0.44;
export const COAT_RAIL_U1 = 0.36;
export const COAT_RAIL_Y = 356;

export const BACK_CORRIDOR_Y = 386;
export const FRONT_CORRIDOR_Y = 1014;
export const FRONT_EXIT_U = CENTER_AISLE_U;
export const FRONT_EXIT_Y = ROOM_FRONT_Y;

export const CEILING_BEAM_TS = [0.12, 0.5, 0.9] as const;
export const CEILING_LAMP_US = [-0.52, 0.0, 0.42] as const;
export const CEILING_LAMP_SPANS: readonly (readonly [number, number])[] = [
  [0.18, 0.44],
  [0.56, 0.84],
];

export const AC_LEFT_WALL_YS = [475, 650, 845] as const;
/** Depth (0 = back wall, 1 = front) of the drawn wall units, hung just below the ceiling. */
export const AC_LEFT_WALL_TS = [0.14, 0.44, 0.78] as const;

export interface RoomGeometry {
  width: number;
  height: number;
  cx: number;
  backY: number;
  frontY: number;
  ceilY: number;
  backHalfW: number;
  frontHalfW: number;
  vanishingPoint: Point2D;
  half: (y: number) => number;
  x: (u: number, y: number) => number;
  uFromXY: (px: number, y: number) => number;
  scale: (y: number) => number;
  workerScale: (y: number) => number;
  project: (u: number, y: number) => Point2D;
  ceilingY: (t: number) => number;
  ceilingHalf: (t: number) => number;
  tableTopY: (y: number, h?: number) => number;
  tableQuads: (
    u0: number,
    u1: number,
    y0: number,
    y1: number,
    options?: { height?: number; showSideFace?: boolean },
  ) => PerspectiveTableQuads;
}

export function clampAspectRatio(aspectRatio?: number): number {
  if (aspectRatio === undefined || !Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    return ROOM_BASE_WIDTH / ROOM_HEIGHT;
  }
  return Math.max(ROOM_MIN_ASPECT, Math.min(ROOM_MAX_ASPECT, aspectRatio));
}

export function createRoomGeometry(aspectRatio?: number): RoomGeometry {
  const aspect = clampAspectRatio(aspectRatio);
  const width = Math.round(ROOM_HEIGHT * aspect);
  const height = ROOM_HEIGHT;
  const cx = width / 2;
  const frontHalfW = width / 2;
  const backHalfW = frontHalfW * ROOM_BACK_RATIO;
  const backY = ROOM_BACK_Y;
  const frontY = ROOM_FRONT_Y;
  const ceilY = ROOM_CEIL_Y;

  const half = (y: number): number =>
    backHalfW + ((frontHalfW - backHalfW) * (y - backY)) / (frontY - backY);

  const x = (u: number, y: number): number => cx + u * half(y);

  const uFromXY = (px: number, y: number): number => {
    const h = half(y);
    return h !== 0 ? (px - cx) / h : 0;
  };

  const scale = (y: number): number => half(y) / frontHalfW;

  const workerScale = (y: number): number => scale(y) * WORKER_SCALE_FACTOR;

  const project = (u: number, y: number): Point2D => ({ x: x(u, y), y });

  const ceilingY = (t: number): number => ceilY * (1 - t);

  const ceilingHalf = (t: number): number => backHalfW + (frontHalfW - backHalfW) * t;

  const tableTopY = (y: number, h = TABLE_HEIGHT): number => y - h * scale(y);

  const vanishingPoint: Point2D = {
    x: cx,
    y: backY - (backHalfW * (frontY - backY)) / (frontHalfW - backHalfW),
  };

  const tableQuads = (
    u0: number,
    u1: number,
    y0: number,
    y1: number,
    options?: { height?: number; showSideFace?: boolean },
  ): PerspectiveTableQuads => {
    const h = options?.height ?? TABLE_HEIGHT;
    const s0 = scale(y0);
    const s1 = scale(y1);
    const t0 = tableTopY(y0, h);
    const t1 = tableTopY(y1, h);

    const bx0 = x(u0, y0);
    const bx1 = x(u1, y0);
    const fx0 = x(u0, y1);
    const fx1 = x(u1, y1);

    const e0 = 10 * s0;
    const p0 = 34 * s0;
    const e1 = 10 * s1;
    const p1 = 34 * s1;

    const top: Point2D[] = [
      { x: bx0, y: t0 },
      { x: bx1, y: t0 },
      { x: fx1, y: t1 },
      { x: fx0, y: t1 },
    ];

    const frontEdge: Point2D[] = [
      { x: fx0, y: t1 },
      { x: fx1, y: t1 },
      { x: fx1, y: t1 + e1 },
      { x: fx0, y: t1 + e1 },
    ];

    const frontPanel: Point2D[] = [
      { x: fx0 + 16 * s1, y: t1 + e1 },
      { x: fx1 - 16 * s1, y: t1 + e1 },
      { x: fx1 - 16 * s1, y: t1 + e1 + p1 },
      { x: fx0 + 16 * s1, y: t1 + e1 + p1 },
    ];

    const leftLeg: Point2D[] = [
      { x: fx0 + 6 * s1, y: t1 },
      { x: fx0 + 16 * s1, y: t1 },
      { x: fx0 + 16 * s1, y: y1 },
      { x: fx0 + 6 * s1, y: y1 },
    ];

    const rightLeg: Point2D[] = [
      { x: fx1 - 16 * s1, y: t1 },
      { x: fx1 - 6 * s1, y: t1 },
      { x: fx1 - 6 * s1, y: y1 },
      { x: fx1 - 16 * s1, y: y1 },
    ];

    const backLeftLeg: Point2D[] = [
      { x: bx0 + 6 * s0, y: t0 },
      { x: bx0 + 14 * s0, y: t0 },
      { x: bx0 + 14 * s0, y: y0 },
      { x: bx0 + 6 * s0, y: y0 },
    ];

    const backRightLeg: Point2D[] = [
      { x: bx1 - 14 * s0, y: t0 },
      { x: bx1 - 6 * s0, y: t0 },
      { x: bx1 - 6 * s0, y: y0 },
      { x: bx1 - 14 * s0, y: y0 },
    ];

    const shadow: Point2D[] = [
      { x: bx0 - 4 * s0, y: y0 + 2 * s0 },
      { x: bx1 + 4 * s0, y: y0 + 2 * s0 },
      { x: fx1 + 6 * s1, y: y1 + 4 * s1 },
      { x: fx0 - 6 * s1, y: y1 + 4 * s1 },
    ];

    let innerSideFace: Point2D[] | null = null;
    if (options?.showSideFace && u0 * u1 > 0) {
      const uIn = Math.abs(u0) < Math.abs(u1) ? u0 : u1;
      const sx0 = x(uIn, y0);
      const sx1 = x(uIn, y1);
      innerSideFace = [
        { x: sx0, y: t0 },
        { x: sx1, y: t1 },
        { x: sx1, y: t1 + e1 + p1 },
        { x: sx0, y: t0 + e0 + p0 },
      ];
    }

    return {
      shadow,
      backLeftLeg,
      backRightLeg,
      leftLeg,
      rightLeg,
      innerSideFace,
      frontPanel,
      top,
      frontEdge,
      topY0: t0,
      topY1: t1,
    };
  };

  return {
    width,
    height,
    cx,
    backY,
    frontY,
    ceilY,
    backHalfW,
    frontHalfW,
    vanishingPoint,
    half,
    x,
    uFromXY,
    scale,
    workerScale,
    project,
    ceilingY,
    ceilingHalf,
    tableTopY,
    tableQuads,
  };
}

/**
 * Computes front floor-y coordinates for 10..14 machine rows in perspective.
 * Starts closer to the back wall so seated machinists and 14-row spacing stay roomy.
 */
export function computeMachineRowYs(count: number, room: RoomGeometry): number[] {
  const clamped = Math.max(MIN_MACHINE_ROWS, Math.min(MAX_MACHINE_ROWS, Math.floor(count)));

  const simulate = (startY: number, stepBase: number): number[] => {
    const out: number[] = [];
    let y = startY;
    for (let i = 0; i < clamped; i++) {
      out.push(y);
      y += stepBase * room.scale(y);
    }
    return out;
  };

  if (clamped === MIN_MACHINE_ROWS) {
    return simulate(392, 80);
  }

  const startY = 382;
  const targetLastY = 980;
  let lo = 30;
  let hi = 80;
  for (let iter = 0; iter < 20; iter++) {
    const mid = (lo + hi) / 2;
    const ys = simulate(startY, mid);
    if (ys[ys.length - 1]! > targetLastY) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return simulate(startY, (lo + hi) / 2);
}

/**
 * Computes front floor-y and back floor-y for the 4 ironing tables parallel to the left wall.
 */
export function computeIronRowSpecs(
  room: RoomGeometry,
): Array<{ index: number; y0: number; y1: number; workerU: number; workerY: number }> {
  const frontYs = [475, 615, 770, 945];
  return frontYs.map((y1, index) => {
    const s = room.scale(y1);
    const depth = 98 * s;
    const y0 = y1 - depth;
    const workerY = y1 - depth * 0.5;
    return {
      index,
      y0,
      y1,
      workerU: IRON_WORKER_U,
      workerY,
    };
  });
}

/**
 * Returns all solid furniture bounding boxes in floor (u, y) coordinates.
 */
export function computeFurnitureBoxes(
  room: RoomGeometry,
  machineRowYs: readonly number[],
): FloorBox[] {
  const boxes: FloorBox[] = [
    {
      name: 'qc-table',
      u0: QC_TABLE_U0,
      u1: QC_TABLE_U1,
      y0: LONG_TABLE_Y0,
      y1: LONG_TABLE_Y1,
    },
    {
      name: 'ortaci-table',
      u0: ORTACI_TABLE_U0,
      u1: ORTACI_TABLE_U1,
      y0: LONG_TABLE_Y0,
      y1: LONG_TABLE_Y1,
    },
    {
      name: 'tea-corner',
      u0: -0.86,
      u1: -0.62,
      y0: ROOM_BACK_Y,
      y1: TEA_CORNER_Y + 8,
    },
  ];

  for (const iron of computeIronRowSpecs(room)) {
    boxes.push({
      name: `iron-${iron.index}`,
      u0: IRON_TABLE_U0,
      u1: IRON_TABLE_U1,
      y0: iron.y0,
      y1: iron.y1,
    });
  }

  if (machineRowYs.length > 0) {
    const firstY = machineRowYs[0]!;
    const lastY = machineRowYs[machineRowYs.length - 1]!;
    const firstDepth = 30 * room.workerScale(firstY);
    boxes.push({
      name: 'machine-block',
      u0: BROWN_TABLE_U0,
      u1: WALL_TABLE_U1,
      y0: Math.min(370, firstY - firstDepth),
      y1: lastY + 1,
    });
  }

  return boxes;
}

/**
 * Checks whether a line segment in floor (u, y) space intersects the strict interior of a box.
 */
export function floorSegmentIntersectsBox(
  a: FloorPoint,
  b: FloorPoint,
  box: FloorBox,
  padU = 0.002,
  padY = 1,
): boolean {
  const u0 = box.u0 + padU;
  const u1 = box.u1 - padU;
  const y0 = box.y0 + padY;
  const y1 = box.y1 - padY;
  if (u0 >= u1 || y0 >= y1) return false;

  // Liang-Barsky clipping
  const du = b.u - a.u;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    clip(-du, a.u - u0) &&
    clip(du, u1 - a.u) &&
    clip(-dy, a.y - y0) &&
    clip(dy, y1 - a.y)
  ) {
    return t1 > t0 + 1e-6;
  }
  return false;
}

/**
 * Computes a collision-free floor-space path from `from` to `to` using the room's
 * three longitudinal aisles and front/back cross corridors, then projects to screen coordinates.
 */
export function computeRoomPath(
  from: FloorPoint,
  to: FloorPoint,
  room: RoomGeometry,
  boxes: readonly FloorBox[],
): FloorPoint[] {
  const distU = Math.abs(to.u - from.u);
  const distY = Math.abs(to.y - from.y);
  if (distU < 0.004 && distY < 3) {
    return [to];
  }

  const hitsAny = (p: FloorPoint, q: FloorPoint, ignoreNames?: ReadonlySet<string>): boolean =>
    boxes.some(
      (b) => (!ignoreNames || !ignoreNames.has(b.name)) && floorSegmentIntersectsBox(p, q, b),
    );

  // Direct walk if clear
  if (!hitsAny(from, to)) {
    return [to];
  }

  const nearestAisleU = (pt: FloorPoint): number => {
    // Ironers standing between left wall and ironing table step out through gaps to LEFT_AISLE_U
    if (pt.u < IRON_TABLE_U0) return LEFT_AISLE_U;
    if (pt.u > BROWN_TABLE_U0) return RIGHT_AISLE_U;
    const aisles = [LEFT_AISLE_U, CENTER_AISLE_U, RIGHT_AISLE_U];
    let best = aisles[0]!;
    let bestDist = Infinity;
    for (const au of aisles) {
      const d = Math.abs(pt.u - au);
      if (d < bestDist) {
        bestDist = d;
        best = au;
      }
    }
    return best;
  };

  const exitPoint = (pt: FloorPoint): FloorPoint[] => {
    const out: FloorPoint[] = [];
    // If seated in machine block (u >= BROWN_TABLE_U0), slide horizontally out to RIGHT_AISLE_U
    if (pt.u >= BROWN_TABLE_U0) {
      out.push({ u: RIGHT_AISLE_U, y: pt.y });
      return out;
    }
    // If standing at ironer spot (u <= IRON_TABLE_U0), step to nearest gap y between ironing tables then to LEFT_AISLE_U
    if (pt.u <= IRON_TABLE_U0) {
      const gapYs = [392, 505, 650, 810, 990];
      let bestGapY = gapYs[0]!;
      let bestD = Infinity;
      for (const gy of gapYs) {
        const d = Math.abs(pt.y - gy);
        if (d < bestD) {
          bestD = d;
          bestGapY = gy;
        }
      }
      out.push({ u: pt.u, y: bestGapY });
      out.push({ u: LEFT_AISLE_U, y: bestGapY });
      return out;
    }
    const au = nearestAisleU(pt);
    if (Math.abs(pt.u - au) > 0.01) {
      out.push({ u: au, y: pt.y });
    }
    return out;
  };

  const enterPoints = (pt: FloorPoint): FloorPoint[] => {
    if (pt.u >= BROWN_TABLE_U0) {
      return [{ u: RIGHT_AISLE_U, y: pt.y }, pt];
    }
    if (pt.u <= IRON_TABLE_U0) {
      const gapYs = [392, 505, 650, 810, 990];
      let bestGapY = gapYs[0]!;
      let bestD = Infinity;
      for (const gy of gapYs) {
        const d = Math.abs(pt.y - gy);
        if (d < bestD) {
          bestD = d;
          bestGapY = gy;
        }
      }
      return [
        { u: LEFT_AISLE_U, y: bestGapY },
        { u: pt.u, y: bestGapY },
        pt,
      ];
    }
    const au = nearestAisleU(pt);
    if (Math.abs(pt.u - au) > 0.01) {
      return [{ u: au, y: pt.y }, pt];
    }
    return [pt];
  };

  const startChain = exitPoint(from);
  const startNode = startChain.length > 0 ? startChain[startChain.length - 1]! : from;
  const endChain = enterPoints(to);
  const endNode = endChain[0]!;

  const waypoints: FloorPoint[] = [...startChain];

  if (Math.abs(startNode.u - endNode.u) > 0.02) {
    // Choose front or back cross-corridor based on shorter total vertical distance
    const frontCost = Math.abs(startNode.y - FRONT_CORRIDOR_Y) + Math.abs(endNode.y - FRONT_CORRIDOR_Y);
    const backCost = Math.abs(startNode.y - BACK_CORRIDOR_Y) + Math.abs(endNode.y - BACK_CORRIDOR_Y);
    const crossY = backCost < frontCost ? BACK_CORRIDOR_Y : FRONT_CORRIDOR_Y;
    waypoints.push({ u: startNode.u, y: crossY });
    waypoints.push({ u: endNode.u, y: crossY });
  }

  for (const pt of endChain) {
    waypoints.push(pt);
  }

  // Deduplicate consecutive identical points
  const cleaned: FloorPoint[] = [];
  for (const pt of waypoints) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.abs(prev.u - pt.u) > 0.002 || Math.abs(prev.y - pt.y) > 1.5) {
      cleaned.push(pt);
    }
  }
  return cleaned.length > 0 ? cleaned : [to];
}

/**
 * Font size in CSS/world px for a loiterer's foot label: one size smaller at the back,
 * never below 10 CSS px.
 */
export function loiterNameFontPx(room: RoomGeometry, y: number): number {
  return Math.max(10, Math.round(11.5 * room.scale(y)));
}

/**
 * Maximum character length for a loiterer's foot label so names at the back shorten
 * cleanly with "…" instead of overflowing into adjacent tables or slots.
 */
export function loiterNameMaxChars(_room: RoomGeometry, y: number): number {
  if (y < 520) return 9;
  if (y < 720) return 10;
  return 12;
}

/**
 * Returns the conservative screen-space rectangle of a furniture box's visual slice
 * overlapping the vertical screen band [sy0, sy1], or null if disjoint vertically.
 */
export function furnitureSliceAtScreenY(
  room: RoomGeometry,
  box: FloorBox,
  sy0: number,
  sy1: number,
): ScreenRect | null {
  const topY = box.name === 'tea-corner' ? box.y0 - 40 : room.tableTopY(box.y0);
  const botY = box.y1 + 2;
  if (sy1 < topY || sy0 > botY) return null;

  const fyMin = Math.max(box.y0, Math.min(box.y1, sy0));
  const fyMax = Math.max(box.y0, Math.min(box.y1, sy1 + TABLE_HEIGHT + 2));

  const x0 = Math.min(room.x(box.u0, fyMin), room.x(box.u0, fyMax));
  const x1 = Math.max(room.x(box.u1, fyMin), room.x(box.u1, fyMax));
  return { x0, y0: topY, x1, y1: botY };
}

/**
 * Returns true if a screen-space rectangle intersects any furniture rectangle (with optional pad).
 */
export function rectIntersectsFurniture(
  room: RoomGeometry,
  rect: ScreenRect,
  boxes: readonly FloorBox[],
  pad = 2,
): boolean {
  for (const box of boxes) {
    const slice = furnitureSliceAtScreenY(room, box, rect.y0 - pad, rect.y1 + pad);
    if (slice && rectsOverlap(rect, slice, pad)) {
      return true;
    }
  }
  return false;
}

/**
 * Computes the screen-space body and name rectangles reserved by a standing worker at (u, y).
 * When `boxes` is provided, nudges the name horizontally inside free floor if needed so the
 * full label width never touches adjacent furniture.
 */
export function computeSlotFootprint(
  room: RoomGeometry,
  u: number,
  y: number,
  boxes?: readonly FloorBox[],
): SlotFootprint {
  const x = room.x(u, y);
  const ws = room.workerScale(y);
  const fontPx = loiterNameFontPx(room, y);
  const maxChars = loiterNameMaxChars(room, y);
  const bodyHalfW = 20 * ws;
  const bodyH = 85 * ws;
  // Width accounts for model dot (8px) + gap + truncated label text
  const nameHalfW = Math.ceil((maxChars * fontPx * 0.6 + 12) / 2);
  const nameTop = y + 4;
  const nameBottom = nameTop + fontPx + 4;

  let nameCenterX = x;
  if (boxes && boxes.length > 0) {
    let leftBound = 4;
    let rightBound = room.width - 4;
    const margin = 3;
    for (const box of boxes) {
      const slice = furnitureSliceAtScreenY(room, box, nameTop - margin, nameBottom + margin);
      if (!slice) continue;
      if (slice.x1 <= x + 4 && slice.x1 + margin > leftBound) {
        leftBound = slice.x1 + margin;
      }
      if (slice.x0 >= x - 4 && slice.x0 - margin < rightBound) {
        rightBound = slice.x0 - margin;
      }
    }
    if (rightBound - leftBound >= nameHalfW * 2) {
      const clamped = Math.max(leftBound + nameHalfW, Math.min(rightBound - nameHalfW, x));
      const maxShift = Math.min(28, nameHalfW);
      nameCenterX = Math.max(x - maxShift, Math.min(x + maxShift, clamped));
    }
  }

  return {
    u,
    y,
    x,
    nameCenterX,
    fontPx,
    maxChars,
    body: {
      x0: x - bodyHalfW,
      y0: y - bodyH,
      x1: x + bodyHalfW,
      y1: y,
    },
    name: {
      x0: nameCenterX - nameHalfW,
      y0: nameTop,
      x1: nameCenterX + nameHalfW,
      y1: nameBottom,
    },
  };
}

export function rectsOverlap(a: ScreenRect, b: ScreenRect, gap = 0): boolean {
  return (
    a.x0 < b.x1 + gap &&
    a.x1 + gap > b.x0 &&
    a.y0 < b.y1 + gap &&
    a.y1 + gap > b.y0
  );
}

/**
 * Returns true if two standing slot footprints conflict (body-body, name-name, or body-name).
 */
export function slotsConflict(
  a: SlotFootprint,
  b: SlotFootprint,
  gap = LOITER_SLOT_GAP,
): boolean {
  return (
    rectsOverlap(a.body, b.body, gap) ||
    rectsOverlap(a.name, b.name, gap) ||
    rectsOverlap(a.body, b.name, gap) ||
    rectsOverlap(a.name, b.body, gap)
  );
}

/**
 * Screen-space rectangles for floor signs (ÜTÜ, MAKİNELER) that no loiter slot may cover.
 */
export function computeFloorSignRects(
  room: RoomGeometry,
): Array<{ name: string; rect: ScreenRect }> {
  const utuX = room.x(-0.74, 985);
  const makX = room.x(0.655, 1004);
  return [
    {
      name: 'ÜTÜ',
      rect: { x0: utuX - 28, y0: 984, x1: utuX + 28, y1: 1010 },
    },
    {
      name: 'MAKİNELER',
      rect: { x0: makX - 48, y0: 996, x1: makX + 48, y1: 1022 },
    },
  ];
}

/**
 * Generates deterministic loiter slots spread across all three aisles (two staggered columns
 * per aisle) and free front floor, reserving each man plus his name line plus a gap so no
 * slot's body or name rectangle touches another slot's body or name rectangle, any furniture
 * rectangle, or the floor signs (ÜTÜ, MAKİNELER). Guarantees at least 26 slots.
 */
export function generateLoiterSlots(
  room: RoomGeometry,
  boxes: readonly FloorBox[],
): FloorPoint[] {
  const colA = [420, 535, 660, 795, 945];
  const colB = [480, 600, 730, 870, 1006];

  const candidates: FloorPoint[] = [];

  // Interleave across the 3 aisles so lower-count crowds spread naturally across the whole shop.
  // Two staggered columns per aisle; computeSlotFootprint keeps each name fully on free floor.
  const maxRows = Math.max(colA.length, colB.length);
  for (let r = 0; r < maxRows; r++) {
    if (r < colA.length) {
      candidates.push(
        { u: -0.615, y: colA[r]! },
        { u: -0.175, y: colA[r]! },
        { u: 0.265, y: colA[r]! },
      );
    }
    if (r < colB.length) {
      candidates.push(
        { u: -0.485, y: colB[r]! },
        { u: -0.045, y: colB[r]! },
        { u: 0.395, y: colB[r]! },
      );
    }
  }

  // Additional free aisle-front / back-corridor slots (never blocking long-table fronts or floor signs)
  candidates.push(
    { u: -0.615, y: 1006 },
    { u: -0.175, y: 1006 },
    { u: 0.265, y: 1006 },
    { u: 0.46, y: 1006 },
    { u: -0.55, y: 392 },
    { u: -0.11, y: 392 },
    { u: 0.33, y: 392 },
  );

  const floorSigns = computeFloorSignRects(room);
  const valid: FloorPoint[] = [];
  const acceptedFootprints: SlotFootprint[] = [];

  for (const c of candidates) {
    // Keep away from furniture boxes in floor space
    const inBox = boxes.some(
      (b) => c.u >= b.u0 - 0.02 && c.u <= b.u1 + 0.02 && c.y >= b.y0 - 4 && c.y <= b.y1 + 4,
    );
    if (inBox) continue;

    const fp = computeSlotFootprint(room, c.u, c.y, boxes);

    // Keep full name line inside the room canvas
    if (fp.name.y1 > room.height - 2) continue;
    if (fp.name.x0 < 4 || fp.name.x1 > room.width - 4) continue;

    // No name rectangle may intersect any furniture rectangle
    if (rectIntersectsFurniture(room, fp.name, boxes, 2)) continue;

    // Never cover floor signs ÜTÜ or MAKİNELER
    const hitsSign = floorSigns.some(
      (s) =>
        rectsOverlap(fp.body, s.rect, LOITER_SLOT_GAP) ||
        rectsOverlap(fp.name, s.rect, LOITER_SLOT_GAP),
    );
    if (hitsSign) continue;

    // No body/name overlap with any already accepted slot
    const conflict = acceptedFootprints.some((existing) =>
      slotsConflict(fp, existing, LOITER_SLOT_GAP),
    );
    if (conflict) continue;

    valid.push(c);
    acceptedFootprints.push(fp);
  }
  return valid;
}
