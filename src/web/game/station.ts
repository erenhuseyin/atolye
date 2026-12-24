import type { Activity, Status } from '../../shared/types.js';

export type StationZone = 'machine' | 'middle' | 'qc' | 'trim' | 'iron';

export type WorkerPose =
  | 'sewing'
  | 'seated'
  | 'standing'
  | 'inspecting'
  | 'trimming'
  | 'ironing';

export type BubbleKind = 'waiting_approval' | 'waiting_user';

export interface StationActorInput {
  status: Status;
  activity: Activity;
  lastCommand?: string;
  isOrchestratorMain?: boolean;
  previous?: { station: StationZone; pose: WorkerPose } | null;
}

export interface StationAssignment {
  station: StationZone;
  pose: WorkerPose;
  handUp: boolean;
  bubble: BubbleKind | null;
}

const QC_COMMAND_RE = /test|vitest|jest|tsc|typecheck/i;
const TRIM_COMMAND_RE = /lint|eslint|prettier|format/i;
const IRON_COMMAND_RE = /git commit|git push|build|eas /i;

export function stationFor(actor: StationActorInput): StationAssignment | null {
  if (actor.status !== 'active' || actor.activity === 'idle') {
    return null;
  }

  const isOrchMain = Boolean(actor.isOrchestratorMain);
  const homeStation: StationZone = isOrchMain ? 'middle' : 'machine';

  switch (actor.activity) {
    case 'writing':
    case 'reading':
    case 'thinking':
    case 'delegating':
      return isOrchMain
        ? { station: 'middle', pose: 'standing', handUp: false, bubble: null }
        : { station: 'machine', pose: 'sewing', handUp: false, bubble: null };

    case 'running': {
      const cmd = actor.lastCommand ?? '';
      if (QC_COMMAND_RE.test(cmd)) {
        return { station: 'qc', pose: 'inspecting', handUp: false, bubble: null };
      }
      if (TRIM_COMMAND_RE.test(cmd)) {
        return { station: 'trim', pose: 'trimming', handUp: false, bubble: null };
      }
      if (IRON_COMMAND_RE.test(cmd)) {
        return { station: 'iron', pose: 'ironing', handUp: false, bubble: null };
      }
      return isOrchMain
        ? { station: 'middle', pose: 'standing', handUp: false, bubble: null }
        : { station: 'machine', pose: 'sewing', handUp: false, bubble: null };
    }

    case 'waiting_approval': {
      if (actor.previous) {
        return {
          station: actor.previous.station,
          pose: actor.previous.pose,
          handUp: true,
          bubble: 'waiting_approval',
        };
      }
      return {
        station: homeStation,
        pose: isOrchMain ? 'standing' : 'seated',
        handUp: true,
        bubble: 'waiting_approval',
      };
    }

    case 'waiting_user':
      return {
        station: homeStation,
        pose: isOrchMain ? 'standing' : 'seated',
        handUp: false,
        bubble: 'waiting_user',
      };
  }
}
