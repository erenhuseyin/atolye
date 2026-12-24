import { describe, expect, it } from 'vitest';
import {
  DEMO_FLOW_TIMING,
  DEMO_LOOP_MS,
  buildDemoSnapshot,
  isDemoMode,
} from '../src/web/demo.js';
import {
  applyFlowSnapshot,
  createFlowState,
  notifyArrival,
  stepFlow,
  type BreakKind,
} from '../src/web/game/flow.js';
import { computeWorkshopLayout } from '../src/web/game/layout.js';
import type { StationZone } from '../src/web/game/station.js';

describe('demo mode script (v5)', () => {
  it('detects ?demo=1 cleanly without affecting normal mode', () => {
    expect(isDemoMode('?demo=1')).toBe(true);
    expect(isDemoMode('?foo=bar&demo=1')).toBe(true);
    expect(isDemoMode('')).toBe(false);
    expect(isDemoMode('?demo=0')).toBe(false);
  });

  it('includes 10 idle loiterers, 1 orchestrator with 3 Claude + 2 Neon helpers, all activities, and desk tea/newspaper', () => {
    const baseMs = Date.parse('2026-12-23T10:00:00.000Z');
    const seenStations = new Set<StationZone | 'loiter'>();
    let sawApproval = false;
    let sawWaitingUser = false;
    let sawFiveActiveHelpers = false;
    let sawTenLoiterers = false;
    const seenBreaks = new Set<BreakKind>();

    let flowState = createFlowState();
    let seatMap = {};

    for (let elapsed = 0; elapsed <= DEMO_LOOP_MS; elapsed += 2_000) {
      const now = baseMs + elapsed;
      const snap = buildDemoSnapshot(elapsed, now);
      const layout = computeWorkshopLayout(snap, seatMap, { nowMs: now });
      seatMap = layout.seatMap;

      for (const proj of snap.projects) {
        for (const s of proj.sessions) {
          const activeClaude = s.helpers.filter((h) => h.kind === 'subagent' && h.status === 'active');
          const activeNeon = s.helpers.filter((h) => h.kind === 'neon' && h.status === 'active');
          if (activeClaude.length === 3 && activeNeon.length === 2) {
            sawFiveActiveHelpers = true;
          }
        }
      }

      const loiterCount = layout.workers.filter((w) => w.role === 'loiter').length;
      if (loiterCount === 10) sawTenLoiterers = true;

      for (const w of layout.workers) {
        seenStations.add(w.station);
        if (w.activity === 'waiting_approval' && w.handUp) sawApproval = true;
        if (w.activity === 'waiting_user') sawWaitingUser = true;
      }

      const applied = applyFlowSnapshot(flowState, snap, layout, now, DEMO_FLOW_TIMING);
      flowState = applied.state;

      for (const id of Object.keys(flowState.workers)) {
        const fw = flowState.workers[id]!;
        if (
          fw.phase === 'helper_to_orchestrator' ||
          fw.phase === 'helper_to_machine' ||
          fw.phase === 'helper_to_ortaci' ||
          fw.phase === 'walking_to_tea_corner' ||
          fw.phase === 'walking_tea_to_seat' ||
          fw.phase === 'walking_to_break' ||
          fw.phase === 'returning_from_break' ||
          fw.phase === 'walking_loiter'
        ) {
          flowState = notifyArrival(flowState, id, layout, now + 500, DEMO_FLOW_TIMING).state;
        }
      }

      const stepped = stepFlow(flowState, layout, now + 1_000, DEMO_FLOW_TIMING);
      flowState = stepped.state;
      for (const ev of stepped.events) {
        if (ev.type === 'break_started') seenBreaks.add(ev.breakKind);
      }
    }

    expect(sawFiveActiveHelpers).toBe(true);
    expect(sawTenLoiterers).toBe(true);
    expect(seenStations.has('machine')).toBe(true);
    expect(seenStations.has('middle')).toBe(true);
    expect(seenStations.has('qc')).toBe(true);
    expect(seenStations.has('trim')).toBe(true);
    expect(seenStations.has('iron')).toBe(true);
    expect(seenStations.has('loiter')).toBe(true);
    expect(sawApproval).toBe(true);
    expect(sawWaitingUser).toBe(true);
    expect(seenBreaks).toEqual(new Set(['smoke', 'newspaper', 'tea']));
  });
});
