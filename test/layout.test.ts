import { describe, expect, it } from 'vitest';
import type { ProjectSnapshot, WorkshopSnapshot } from '../src/shared/types.js';
import { lightenTintColor, shouldShowBubble } from '../src/web/game/draw.js';
import {
  ACTOR_COLORS,
  MAX_IRON_STATIONS,
  MAX_MACHINE_SEATS,
  MAX_RAIL_COATS,
  MAX_ROOM_WORKERS,
  MIN_MACHINE_SEATS,
  PROJECT_COLORS,
  SEAT_GRACE_MS,
  SESSION_WINDOW_MS,
  classifyModelColor,
  computeWorkshopLayout,
  projectColor,
  truncateProjectName,
} from '../src/web/game/layout.js';
import {
  BROWN_TABLE_U0,
  BROWN_TABLE_U1,
  IRON_TABLE_U0,
  IRON_TABLE_U1,
  IRON_WORKER_U,
  LOITER_SLOT_GAP,
  MACHINE_TABLE_U0,
  MACHINE_TABLE_U1,
  ROOM_BACK_Y,
  ROOM_FRONT_Y,
  WALL_TABLE_U0,
  WALL_TABLE_U1,
  computeFloorSignRects,
  computeRoomPath,
  computeSlotFootprint,
  createRoomGeometry,
  floorSegmentIntersectsBox,
  rectIntersectsFurniture,
  rectsOverlap,
  slotsConflict,
} from '../src/web/game/room.js';

function makeProject(
  overrides: Partial<ProjectSnapshot> & { path: string; name: string },
): ProjectSnapshot {
  return {
    displayName: overrides.displayName ?? overrides.name,
    status: overrides.status ?? 'active',
    lastActivity: overrides.lastActivity ?? '2026-12-23T12:00:00.000Z',
    sessions: overrides.sessions ?? [],
    ...overrides,
  };
}

function makeSnapshot(
  projects: ProjectSnapshot[],
  generatedAt = '2026-12-23T12:00:00.000Z',
): WorkshopSnapshot {
  return { generatedAt, projects };
}

describe('perspective room geometry (room.ts)', () => {
  it('has monotonic half-width/scale and converges all constant-u wall and table edges to one vanishing point', () => {
    const room = createRoomGeometry();
    expect(room.width).toBe(1600);
    expect(room.height).toBe(1040);

    // Monotonicity from back to front
    let prevHalf = 0;
    let prevScale = 0;
    for (let y = ROOM_BACK_Y; y <= ROOM_FRONT_Y; y += 20) {
      const h = room.half(y);
      const s = room.scale(y);
      expect(h).toBeGreaterThan(prevHalf);
      expect(s).toBeGreaterThan(prevScale);
      prevHalf = h;
      prevScale = s;
    }

    // All constant-u lines (left wall, right wall, QC/Ortacı/machine/wall table edges) converge to vanishingPoint
    const vp = room.vanishingPoint;
    for (const u of [-1, -0.8, -0.42, -0.24, 0.02, 0.2, 0.46, 0.55, 0.76, 0.94, 1]) {
      const xBack = room.x(u, ROOM_BACK_Y);
      const xFront = room.x(u, ROOM_FRONT_Y);
      // Line through (xBack, ROOM_BACK_Y) and (xFront, ROOM_FRONT_Y) evaluated at y = vp.y must equal vp.x
      const t = (vp.y - ROOM_BACK_Y) / (ROOM_FRONT_Y - ROOM_BACK_Y);
      const xAtVp = xBack + t * (xFront - xBack);
      expect(xAtVp).toBeCloseTo(vp.x, 4);
    }

    // Aspect ratio clamping (1.35 .. 2.0) keeps H=1040 fixed
    expect(createRoomGeometry(1.0).width).toBe(Math.round(1040 * 1.35));
    expect(createRoomGeometry(2.5).width).toBe(Math.round(1040 * 2.0));
  });
});

describe('v5 long shop layout', () => {
  const T0 = Date.parse('2026-12-23T12:00:00.000Z');

  it('always creates at least 10 ordered machine rows where brown, machine, and wall tables touch', () => {
    const layout = computeWorkshopLayout(makeSnapshot([]), {}, { nowMs: T0 });
    expect(MIN_MACHINE_SEATS).toBe(10);
    expect(layout.machines).toHaveLength(10);
    expect(layout.ironStations).toHaveLength(MAX_IRON_STATIONS);

    // Rows strictly ordered back to front
    for (let i = 1; i < layout.machines.length; i++) {
      expect(layout.machines[i]!.y).toBeGreaterThan(layout.machines[i - 1]!.y);
      expect(layout.machines[i]!.scale).toBeGreaterThan(layout.machines[i - 1]!.scale);
    }

    // Brown, machine, and wall tables touch cleanly in every row
    expect(BROWN_TABLE_U1).toBe(MACHINE_TABLE_U0);
    expect(MACHINE_TABLE_U1).toBe(WALL_TABLE_U0);
    for (const seat of layout.machines) {
      expect(seat.brownU0).toBe(BROWN_TABLE_U0);
      expect(seat.brownU1).toBe(seat.machineU0);
      expect(seat.machineU1).toBe(seat.wallU0);
      expect(seat.wallU1).toBe(WALL_TABLE_U1);
    }

    // No toilet or exit door left in layout
    expect('toiletDoor' in layout).toBe(false);
    expect('exitDoor' in layout).toBe(false);
  });

  it('places all 4 ironers strictly between the left wall and their ironing tables', () => {
    const layout = computeWorkshopLayout(makeSnapshot([]), {}, { nowMs: T0 });
    expect(layout.ironStations).toHaveLength(4);
    for (const iron of layout.ironStations) {
      expect(iron.workerU).toBe(IRON_WORKER_U);
      expect(iron.workerU).toBeGreaterThan(-1);
      expect(iron.workerU).toBeLessThan(IRON_TABLE_U0);
      expect(iron.u0).toBe(IRON_TABLE_U0);
      expect(iron.u1).toBe(IRON_TABLE_U1);
      expect(iron.workerY).toBeGreaterThan(iron.y0);
      expect(iron.workerY).toBeLessThan(iron.y1);
    }
  });

  it('generates at least 26 loiter slots with no body/name, furniture, or floor-sign overlap', () => {
    const layout = computeWorkshopLayout(makeSnapshot([]), {}, { nowMs: T0 });
    expect(layout.loiterSlots.length).toBeGreaterThanOrEqual(MAX_ROOM_WORKERS);

    const floorSigns = computeFloorSignRects(layout.room);
    const footprints = layout.loiterSlots.map((s) =>
      computeSlotFootprint(layout.room, s.u, s.y, layout.furnitureBoxes),
    );

    for (let i = 0; i < footprints.length; i++) {
      const a = footprints[i]!;
      expect(a.fontPx).toBeGreaterThanOrEqual(10);
      // Not inside any furniture box
      for (const box of layout.furnitureBoxes) {
        const inside = a.u >= box.u0 && a.u <= box.u1 && a.y >= box.y0 && a.y <= box.y1;
        expect(inside, `slot ${i} (${a.u},${a.y}) overlaps ${box.name}`).toBe(false);
      }
      // Name rectangle never intersects any furniture rectangle
      expect(
        rectIntersectsFurniture(layout.room, a.name, layout.furnitureBoxes, 2),
        `slot ${i} name intersects furniture`,
      ).toBe(false);
      // Never covers ÜTÜ or MAKİNELER signs
      for (const sign of floorSigns) {
        expect(
          rectsOverlap(a.body, sign.rect, LOITER_SLOT_GAP) ||
            rectsOverlap(a.name, sign.rect, LOITER_SLOT_GAP),
          `slot ${i} overlaps sign ${sign.name}`,
        ).toBe(false);
      }
      // No body-body, name-name, or body-name overlap with any other slot
      for (let j = i + 1; j < footprints.length; j++) {
        const b = footprints[j]!;
        expect(slotsConflict(a, b, LOITER_SLOT_GAP), `slots ${i} and ${j} conflict`).toBe(false);
      }
    }
  });

  it('splits finished stacks (left) and project names (right) on the wall table across all 14 rows without overlap', () => {
    const writers = Array.from({ length: 14 }, (_, i) => ({
      id: `w-${i}`,
      title: `Writer ${i}`,
      status: 'active' as const,
      activity: 'writing' as const,
      lastActivity: new Date(T0).toISOString(),
      helpers: [],
    }));
    const layout = computeWorkshopLayout(
      makeSnapshot([makeProject({ name: 'long-project-name', path: '/work/p', sessions: writers })]),
      {},
      { nowMs: T0 },
    );
    expect(layout.machines).toHaveLength(14);
    for (const seat of layout.machines) {
      // Piece stack half-width at 0.75 * workerScale * 0.8 * (80/2/2 = 20) ≈ 12 * workerScale
      const stackRightEdge = seat.doneStackX + 12 * seat.workerScale;
      const wallRightEdge = layout.room.x(seat.wallU1, seat.y);
      expect(seat.doneStackX).toBeGreaterThan(layout.room.x(seat.wallU0, seat.y));
      expect(seat.labelX).toBeGreaterThan(stackRightEdge);
      expect(seat.labelX + seat.labelMaxWidth).toBeLessThanOrEqual(wallRightEdge);
    }
  });

  it('enforces the 72-hour rule, SessionEnd exclusion, stored exclusion, and 26-man cap', () => {
    const sessions = Array.from({ length: 30 }, (_, i) => ({
      id: `s-${i}`,
      title: `Session ${i}`,
      status: i < 2 ? ('active' as const) : ('idle' as const),
      activity: i < 2 ? ('writing' as const) : ('idle' as const),
      lastActivity: new Date(T0 - i * 2 * 60 * 60_000).toISOString(), // 0h .. 58h ago (all within 72h)
      helpers: [],
    }));
    // Add one session older than 72h (should be excluded)
    sessions.push({
      id: 'too-old',
      title: 'Old 80h',
      status: 'idle',
      activity: 'idle',
      lastActivity: new Date(T0 - SESSION_WINDOW_MS - 8 * 60 * 60_000).toISOString(),
      helpers: [],
    });
    // Add one SessionEnd session (should be excluded)
    const endedSession = {
      id: 'ended-1',
      title: 'Ended',
      status: 'today' as const,
      activity: 'idle' as const,
      ended: true,
      lastActivity: new Date(T0 - 5 * 60_000).toISOString(),
      helpers: [],
    };

    const storedProj = makeProject({
      name: 'stored-proj',
      path: '/work/stored',
      status: 'stored',
      sessions: [
        {
          id: 'stored-s',
          title: 'Stored',
          status: 'stored',
          activity: 'idle',
          lastActivity: new Date(T0 - 60_000).toISOString(),
          helpers: [],
        },
      ],
    });

    const layout = computeWorkshopLayout(
      makeSnapshot(
        [
          makeProject({
            name: 'shop',
            path: '/work/shop',
            sessions: [...sessions, endedSession],
          }),
          storedProj,
        ],
        new Date(T0).toISOString(),
      ),
      {},
      { nowMs: T0 },
    );

    expect(layout.workers.length).toBeLessThanOrEqual(MAX_ROOM_WORKERS);
    expect(layout.sessionOverflow).toBe(30 - MAX_ROOM_WORKERS);
    expect(layout.workers.some((w) => w.sessionId === 'too-old')).toBe(false);
    expect(layout.workers.some((w) => w.sessionId === 'ended-1')).toBe(false);
    expect(layout.workers.some((w) => w.projectPath === '/work/stored')).toBe(false);
  });

  it('hangs coats only for sessions/helpers finished today (max 14 + overflow), not old idle sessions', () => {
    const todaySessions = Array.from({ length: 16 }, (_, i) => ({
      id: `today-${i}`,
      title: `Turn ${i}`,
      status: 'today' as const,
      activity: 'idle' as const,
      lastActivity: new Date(T0 - (i + 1) * 30 * 60_000).toISOString(),
      helpers: [],
    }));
    const oldIdleSession = {
      id: 'idle-48h',
      title: 'Two days ago',
      status: 'idle' as const,
      activity: 'idle' as const,
      lastActivity: new Date(T0 - 48 * 60 * 60_000).toISOString(),
      helpers: [],
    };

    const layout = computeWorkshopLayout(
      makeSnapshot([
        makeProject({
          name: 'coats',
          path: '/work/coats',
          sessions: [...todaySessions, oldIdleSession],
        }),
      ]),
      {},
      { nowMs: T0 },
    );

    expect(layout.coats).toHaveLength(MAX_RAIL_COATS);
    expect(layout.coatOverflow).toBe(16 - MAX_RAIL_COATS);
    expect(layout.coats.some((c) => c.title === 'Two days ago')).toBe(false);
  });

  it('keeps seats stable with 10-minute grace period and scales up to 14 machine rows', () => {
    const writers = Array.from({ length: 15 }, (_, i) => ({
      id: `w-${i}`,
      title: `Writer ${i}`,
      status: 'active' as const,
      activity: 'writing' as const,
      lastActivity: new Date(T0).toISOString(),
      helpers: [],
    }));
    const lMax = computeWorkshopLayout(
      makeSnapshot([makeProject({ name: 'm', path: '/work/m', sessions: writers })]),
      {},
      { nowMs: T0 },
    );
    expect(lMax.machines).toHaveLength(MAX_MACHINE_SEATS);
    expect(lMax.machineOverflow).toBe(1);

    // Grace period reuse
    const p1 = makeProject({
      name: 'a',
      path: '/work/a',
      sessions: [
        {
          id: 's1',
          title: 'S1',
          status: 'active',
          activity: 'writing',
          lastActivity: new Date(T0).toISOString(),
          helpers: [],
        },
      ],
    });
    const l1 = computeWorkshopLayout(makeSnapshot([p1]), {}, { nowMs: T0 });
    expect(l1.seatMap['session:/work/a:s1']?.seat).toBe(0);

    const p2 = makeProject({
      name: 'b',
      path: '/work/b',
      sessions: [
        {
          id: 's2',
          title: 'S2',
          status: 'active',
          activity: 'writing',
          lastActivity: new Date(T0 + SEAT_GRACE_MS + 5_000).toISOString(),
          helpers: [],
        },
      ],
    });
    const l2 = computeWorkshopLayout(makeSnapshot([p2]), l1.seatMap, {
      nowMs: T0 + SEAT_GRACE_MS + 5_000,
    });
    expect(l2.seatMap['session:/work/b:s2']?.seat).toBe(0);
  });

  it('routes every room path between aisles, tea corner, machines, and ironers without crossing furniture', () => {
    const layout = computeWorkshopLayout(makeSnapshot([]), {}, { nowMs: T0 });
    const points = [
      { u: layout.teaCorner.pickupU, y: layout.teaCorner.pickupY },
      { u: layout.frontExit.u, y: layout.frontExit.y },
      { u: -0.55, y: 600 },
      { u: -0.11, y: 660 },
      { u: 0.33, y: 700 },
      ...layout.machines.slice(0, 4).map((m) => ({ u: m.chairU, y: m.chairY })),
      ...layout.ironStations.map((ir) => ({ u: ir.workerU, y: ir.workerY })),
    ];

    for (const from of points) {
      for (const to of points) {
        const path = computeRoomPath(from, to, layout.room, layout.furnitureBoxes);
        let cur = from;
        for (let i = 0; i < path.length; i++) {
          const next = path[i]!;
          for (const box of layout.furnitureBoxes) {
            // Sliding straight out of or into own machine row is allowed on the first/last step
            const isMachineSlide =
              box.name === 'machine-block' &&
              Math.abs(cur.y - next.y) < 1 &&
              (i === 0 || i === path.length - 1);
            if (isMachineSlide) continue;
            expect(
              floorSegmentIntersectsBox(cur, next, box),
              `path (${cur.u.toFixed(2)},${cur.y.toFixed(0)})->(${next.u.toFixed(2)},${next.y.toFixed(0)}) crossed ${box.name}`,
            ).toBe(false);
          }
          cur = next;
        }
      }
    }
  });

  it('preserves colour, truncation, tint, and bubble visibility helpers', () => {
    expect(PROJECT_COLORS).toHaveLength(12);
    expect(projectColor('/work/atolye')).toBe(projectColor('/work/atolye'));
    expect(classifyModelColor('claude-opus-4-6')).toBe('orange');
    expect(classifyModelColor(undefined, 'neon')).toBe('blue');
    expect(classifyModelColor('gpt-5-codex')).toBe('green');
    expect(ACTOR_COLORS.orange).toBe(0xe87b35);
    expect(truncateProjectName('yaka-kalip-atolyesi-pro', 14)).toBe('yaka-kalip-at…');
    expect(lightenTintColor(0x263b5e)).not.toBe(0x263b5e);
    expect(shouldShowBubble('waiting_user', true, false)).toBe(false);
    expect(shouldShowBubble('waiting_approval', true, false)).toBe(true);
  });
});
