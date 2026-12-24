import { describe, expect, it } from 'vitest';
import type { ProjectSnapshot, WorkshopSnapshot } from '../src/shared/types.js';
import {
  BETWEEN_BREAKS_MAX_MS,
  BREAK_KINDS,
  BUNDLE_FADE_MS,
  HELPER_SEW_MAX_MS,
  IDLE_LEAVE_MS,
  NEIGHBOUR_RADIUS_PX,
  applyFlowSnapshot,
  createFlowState,
  getWorkerIdleActivity,
  isLongTableAdjacentSlot,
  notifyArrival,
  stepFlow,
} from '../src/web/game/flow.js';
import { computeWorkshopLayout } from '../src/web/game/layout.js';
import { computeSlotFootprint, rectIntersectsFurniture, slotsConflict } from '../src/web/game/room.js';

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

function makeSnapshot(projects: ProjectSnapshot[], nowMs: number): WorkshopSnapshot {
  return { generatedAt: new Date(nowMs).toISOString(), projects };
}

describe('v5 workshop flow & breaks', () => {
  const T0 = Date.parse('2026-12-23T12:00:00.000Z');

  it('has no toilet break kind left', () => {
    expect(BREAK_KINDS).toEqual(['smoke', 'newspaper', 'tea']);
    expect((BREAK_KINDS as readonly string[]).includes('toilet')).toBe(false);
  });

  it('runs the full helper circulation cycle: orchestrator -> machine -> sew -> ortacı -> orchestrator', () => {
    const snap = makeSnapshot(
      [
        makeProject({
          name: 'kaban',
          path: '/work/kaban',
          orchestration: true,
          sessions: [
            {
              id: 'orch',
              title: 'Chef',
              model: 'claude-opus-4-6',
              status: 'active',
              activity: 'delegating',
              lastActivity: new Date(T0).toISOString(),
              helpers: [
                {
                  id: 'h1',
                  kind: 'subagent',
                  label: 'Sub 1',
                  status: 'active',
                  activity: 'writing',
                  lastActivity: new Date(T0).toISOString(),
                },
              ],
            },
          ],
        }),
      ],
      T0,
    );

    const layout = computeWorkshopLayout(snap, {}, { nowMs: T0 });
    const helperId = 'helper:/work/kaban:orch:h1';
    const r0 = applyFlowSnapshot(createFlowState(), snap, layout, T0);
    let state = r0.state;
    const initialPhase = state.workers[helperId]!.phase;
    expect(['helper_sewing', 'helper_to_orchestrator']).toContain(initialPhase);

    // Advance through sewing -> helper_to_ortaci
    if (state.workers[helperId]!.phase === 'helper_to_orchestrator') {
      state = notifyArrival(state, helperId, layout, T0 + 1_000).state;
      expect(state.workers[helperId]!.phase).toBe('helper_to_machine');
      expect(state.workers[helperId]!.carrying).toBe(true);
      state = notifyArrival(state, helperId, layout, T0 + 2_000).state;
      expect(state.workers[helperId]!.phase).toBe('helper_sewing');
    }

    const rToOrtaci = stepFlow(state, layout, T0 + HELPER_SEW_MAX_MS + 5_000);
    expect(rToOrtaci.state.workers[helperId]!.phase).toBe('helper_to_ortaci');
    expect(rToOrtaci.state.workers[helperId]!.carrying).toBe(true);

    // Arrive at ortacı table -> drops bundle and heads back to orchestrator
    const rDropped = notifyArrival(rToOrtaci.state, helperId, layout, T0 + HELPER_SEW_MAX_MS + 8_000);
    expect(rDropped.state.droppedBundles).toHaveLength(1);
    expect(rDropped.state.workers[helperId]!.phase).toBe('helper_to_orchestrator');
    expect(rDropped.state.workers[helperId]!.carrying).toBe(false);

    // Arrive at orchestrator -> picks stack and carries to machine
    const rToMachine = notifyArrival(rDropped.state, helperId, layout, T0 + HELPER_SEW_MAX_MS + 11_000);
    expect(rToMachine.state.workers[helperId]!.phase).toBe('helper_to_machine');
    expect(rToMachine.state.workers[helperId]!.carrying).toBe(true);

    // Arrive at machine -> sews again
    const rSewingAgain = notifyArrival(rToMachine.state, helperId, layout, T0 + HELPER_SEW_MAX_MS + 14_000);
    expect(rSewingAgain.state.workers[helperId]!.phase).toBe('helper_sewing');
    expect(rSewingAgain.state.workers[helperId]!.seatedAtDesk).toBe(true);

    // Bundle fades after 10 min
    const rFaded = stepFlow(rSewingAgain.state, layout, T0 + HELPER_SEW_MAX_MS + 8_000 + BUNDLE_FADE_MS + 1);
    expect(rFaded.state.droppedBundles).toHaveLength(0);
  });

  it('walks to tea corner to pick up tea, then drinks it seated at a machine (never at tea corner)', () => {
    const snap = makeSnapshot(
      [
        makeProject({
          name: 'app',
          path: '/work/app',
          sessions: [
            {
              id: 's1',
              title: 'Worker',
              status: 'active',
              activity: 'waiting_user',
              lastActivity: new Date(T0).toISOString(),
              helpers: [],
            },
          ],
        }),
      ],
      T0,
    );
    const layout = computeWorkshopLayout(snap, {}, { nowMs: T0 });
    const workerId = 'session:/work/app:s1';
    const timing = { betweenBreaksRange: [100, 100] as const, cycleBreakKinds: true };

    let state = applyFlowSnapshot(createFlowState(), snap, layout, T0, timing).state;
    // Cycle through smoke -> newspaper -> tea
    let teaStarted = false;
    let now = T0;
    for (let i = 0; i < 6; i++) {
      now += BETWEEN_BREAKS_MAX_MS + 1_000;
      const stepRes = stepFlow(state, layout, now, timing);
      state = stepRes.state;
      const w = state.workers[workerId]!;
      if (w.breakKind === 'tea') {
        teaStarted = true;
        // Phase 1: walks to tea corner
        expect(w.phase).toBe('walking_to_tea_corner');
        expect(w.targetU).toBe(layout.teaCorner.pickupU);

        // Arrives at tea corner -> walks to his machine seat
        const atCorner = notifyArrival(state, workerId, layout, now + 1_000, timing);
        expect(atCorner.state.workers[workerId]!.phase).toBe('walking_tea_to_seat');
        expect(atCorner.state.workers[workerId]!.breakSeatIndex).toBe(w.seatIndex);

        // Arrives at seat -> drinks tea seated at desk (not at tea corner!)
        const atSeat = notifyArrival(atCorner.state, workerId, layout, now + 2_000, timing);
        const drinker = atSeat.state.workers[workerId]!;
        expect(drinker.phase).toBe('on_break');
        expect(drinker.pose).toBe('tea');
        expect(drinker.seatedAtDesk).toBe(true);
        expect(drinker.targetU).not.toBe(layout.teaCorner.pickupU);
        break;
      }
      // Finish current break to advance cycle
      state = notifyArrival(state, workerId, layout, now + 500, timing).state;
      now += 100_000;
      state = stepFlow(state, layout, now, timing).state;
      state = notifyArrival(state, workerId, layout, now + 500, timing).state;
    }
    expect(teaStarted).toBe(true);
  });

  it('keeps finished helpers loitering near orchestrator for 30 min, then walks them out the front edge', () => {
    const finishedAt = T0 - 5 * 60_000;
    const snap = makeSnapshot(
      [
        makeProject({
          name: 'kaban',
          path: '/work/kaban',
          sessions: [
            {
              id: 'orch',
              title: 'Chef',
              status: 'active',
              activity: 'reading',
              lastActivity: new Date(T0).toISOString(),
              helpers: [
                {
                  id: 'h-done',
                  kind: 'neon',
                  label: 'neon (pro)',
                  status: 'today',
                  activity: 'idle',
                  lastActivity: new Date(finishedAt).toISOString(),
                },
              ],
            },
          ],
        }),
      ],
      T0,
    );

    const layout = computeWorkshopLayout(snap, {}, { nowMs: T0 });
    const helperId = 'helper:/work/kaban:orch:h-done';
    const r0 = applyFlowSnapshot(createFlowState(), snap, layout, T0);
    expect(r0.state.workers[helperId]).toBeDefined();
    expect(r0.state.workers[helperId]!.phase).toBe('loitering');

    // After 30 min -> walks to front edge and leaves
    const rLeave = stepFlow(r0.state, layout, finishedAt + IDLE_LEAVE_MS + 1_000);
    expect(rLeave.state.workers[helperId]!.phase).toBe('leaving_front');
    expect(rLeave.state.workers[helperId]!.targetY).toBe(layout.frontExit.y);

    const rGone = notifyArrival(rLeave.state, helperId, layout, finishedAt + IDLE_LEAVE_MS + 4_000);
    expect(rGone.state.workers[helperId]).toBeUndefined();
    expect(rGone.events).toContainEqual({ type: 'worker_left', actorId: helperId });
  });

  it('reserves target spots exclusively for 26 workers over 10 simulated minutes with no overlaps or furniture collisions', () => {
    // 1 orchestrator + 4 active helpers + 1 QC worker + 20 loiterers = 26 workers
    const helpers = Array.from({ length: 4 }, (_, i) => ({
      id: `h-${i}`,
      kind: i < 2 ? ('subagent' as const) : ('neon' as const),
      label: `Helper ${i}`,
      status: 'active' as const,
      activity: 'writing' as const,
      lastActivity: new Date(T0).toISOString(),
    }));
    const loiterProjects = Array.from({ length: 20 }, (_, i) =>
      makeProject({
        name: `proj-${i + 1}`,
        path: `/work/proj-${i + 1}`,
        status: 'today',
        lastActivity: new Date(T0 - (i + 1) * 10 * 60_000).toISOString(),
        sessions: [
          {
            id: `loiter-${i}`,
            title: `Idle ${i}`,
            model: i % 2 === 0 ? 'claude-sonnet-4-5' : 'gpt-5-codex',
            status: 'today',
            activity: 'idle',
            lastActivity: new Date(T0 - (i + 1) * 10 * 60_000).toISOString(),
            helpers: [],
          },
        ],
      }),
    );
    const snap = makeSnapshot(
      [
        makeProject({
          name: 'kaban-dikim',
          path: '/work/kaban-dikim',
          orchestration: true,
          sessions: [
            {
              id: 'orch',
              title: 'Chef',
              model: 'claude-opus-4-6',
              status: 'active',
              activity: 'delegating',
              lastActivity: new Date(T0).toISOString(),
              helpers,
            },
          ],
        }),
        makeProject({
          name: 'qc-app',
          path: '/work/qc-app',
          sessions: [
            {
              id: 'qc-1',
              title: 'Tests',
              model: 'claude-sonnet-4-5',
              status: 'active',
              activity: 'running',
              lastCommand: 'npm test',
              lastActivity: new Date(T0).toISOString(),
              helpers: [],
            },
          ],
        }),
        ...loiterProjects,
      ],
      T0,
    );

    const layout = computeWorkshopLayout(snap, {}, { nowMs: T0 });
    expect(layout.workers).toHaveLength(26);

    let state = applyFlowSnapshot(createFlowState(), snap, layout, T0).state;
    const walkingPhases = new Set([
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

    const TEN_MIN_MS = 10 * 60 * 1000;
    const STEP_MS = 2_000;
    let activeRatioSamples = 0;
    let activeRatioSum = 0;

    for (let elapsed = 0; elapsed <= TEN_MIN_MS; elapsed += STEP_MS) {
      const now = T0 + elapsed;
      state = stepFlow(state, layout, now).state;

      // Simulate arrivals for workers currently walking
      for (const w of Object.values(state.workers)) {
        if (walkingPhases.has(w.phase)) {
          state = notifyArrival(state, w.id, layout, now + 500).state;
        }
      }

      const standing = Object.values(state.workers).filter(
        (w) =>
          !w.seatedAtDesk &&
          w.phase !== 'leaving_front' &&
          w.station !== 'iron' &&
          w.phase !== 'walking_to_tea_corner' &&
          w.phase !== 'helper_to_machine' &&
          !(w.phase === 'walking_tea_to_seat' && w.breakSeatIndex !== undefined) &&
          !(w.phase === 'walking_to_break' && w.breakSeatIndex !== undefined) &&
          w.phase !== 'returning_from_break' &&
          w.phase !== 'returning_from_middle',
      );
      const fps = standing.map((w) => ({
        w,
        fp: computeSlotFootprint(layout.room, w.targetU, w.targetY, layout.furnitureBoxes),
      }));

      // 1. No two standing workers may reserve conflicting spots (including orchestrator vs helpers)
      for (let i = 0; i < fps.length; i++) {
        const a = fps[i]!;
        expect(
          rectIntersectsFurniture(layout.room, a.fp.name, layout.furnitureBoxes, 2),
          `t=${elapsed}ms ${a.w.id} name intersects furniture`,
        ).toBe(false);

        // Anyone looking at a long table must stand beside it (not in front or on its legs)
        if (a.w.idleActivity === 'look_table') {
          expect(
            isLongTableAdjacentSlot({ u: a.w.targetU, y: a.w.targetY }),
            `t=${elapsed}ms ${a.w.id} look_table spot (${a.w.targetU},${a.w.targetY}) not beside long table`,
          ).toBe(true);
        }

        for (let j = i + 1; j < fps.length; j++) {
          const b = fps[j]!;
          expect(
            slotsConflict(a.fp, b.fp),
            `t=${elapsed}ms ${a.w.id} (${a.w.phase}) conflicts with ${b.w.id} (${b.w.phase})`,
          ).toBe(false);
        }
      }

      // 2. No two neighbouring loiterers do the same idle activity at the same moment
      const loiterers = Object.values(state.workers).filter((w) => w.role === 'loiter');
      const activeLoiter = loiterers.filter((w) => getWorkerIdleActivity(w) !== null);
      activeRatioSamples++;
      activeRatioSum += activeLoiter.length / Math.max(1, loiterers.length);

      for (let i = 0; i < activeLoiter.length; i++) {
        const a = activeLoiter[i]!;
        const actA = getWorkerIdleActivity(a);
        const pa = layout.room.project(a.targetU, a.targetY);
        const rad = NEIGHBOUR_RADIUS_PX * Math.max(0.75, layout.room.scale(a.targetY));
        for (let j = i + 1; j < activeLoiter.length; j++) {
          const b = activeLoiter[j]!;
          if (getWorkerIdleActivity(b) !== actA) continue;
          const pb = layout.room.project(b.targetU, b.targetY);
          expect(
            Math.hypot(pa.x - pb.x, pa.y - pb.y),
            `t=${elapsed}ms neighbours ${a.id} and ${b.id} both doing ${actA}`,
          ).toBeGreaterThan(rad * 0.7);
        }
      }
    }

    const avgActiveRatio = activeRatioSum / activeRatioSamples;
    expect(avgActiveRatio).toBeGreaterThan(0.1);
    expect(avgActiveRatio).toBeLessThan(0.45);
  });
});
