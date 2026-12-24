import type {
  Activity,
  HelperSnapshot,
  ProjectSnapshot,
  WorkshopSnapshot,
} from '../shared/types.js';
import type { StreamHandlers } from './data.js';
import type { FlowTimingOptions } from './game/flow.js';

export const DEMO_LOOP_MS = 90_000;
export const DEMO_TICK_MS = 2_000;

export const DEMO_FLOW_TIMING: FlowTimingOptions = {
  betweenBreaksRange: [1_500, 2_500],
  breakDurationRanges: {
    smoke: [4_500, 5_500],
    newspaper: [5_000, 6_000],
    tea: [4_500, 5_500],
  },
  helperSewRange: [6_000, 10_000],
  loiterMoveRange: [8_000, 14_000],
  cycleBreakKinds: true,
};

export function isDemoMode(search?: string): boolean {
  const qs =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  return new URLSearchParams(qs).get('demo') === '1';
}

function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}

const DEMO_IDLE_PROJECTS = [
  { name: 'astar-kesim', title: 'Astar kalıp revizyonu', hoursAgo: 2, model: 'claude-sonnet-4-5' },
  { name: 'fermuar-depo', title: 'Fermuar stok takibi', hoursAgo: 4, model: 'claude-opus-4-6' },
  { name: 'kumas-stok', title: 'Kaşe kumaş girişi', hoursAgo: 6, model: 'gpt-5-codex' },
  { name: 'etiket-baski', title: 'Yıkama talimatı şablonu', hoursAgo: 9, model: 'gemini-2.5-pro' },
  { name: 'cep-kalip', title: 'İç cep ölçülendirme', hoursAgo: 12, model: 'claude-sonnet-4-5' },
  { name: 'omuz-vatka', title: 'Vatka dikim testi', hoursAgo: 16, model: 'claude-opus-4-6' },
  { name: 'paket-hatti', title: 'Koli etiket otomasyonu', hoursAgo: 26, model: 'gpt-5-codex' },
  { name: 'numune-oda', title: 'Kışlık numune listesi', hoursAgo: 34, model: 'gemini-2.5-pro' },
  { name: 'iplik-rafi', title: 'Renk kodu eşleştirme', hoursAgo: 48, model: 'claude-sonnet-4-5' },
  { name: 'kesim-masa', title: 'Pastal yerleşim planı', hoursAgo: 62, model: 'claude-opus-4-6' },
] as const;

/**
 * Generates a deterministic scripted WorkshopSnapshot at `elapsedMs` into the
 * 90-second demo loop:
 * - 1 orchestrator with 3 Claude helpers + 2 Neon helpers circulating
 * - Solo active workers covering writing, QC, trim, iron, approval, waiting_user (tea & newspaper at desk)
 * - 10 idle sessions within 72h loitering in the aisles
 * - Finished today turns & helpers represented as coats on the back rail
 */
export function buildDemoSnapshot(elapsedMs: number, nowMs = Date.now()): WorkshopSnapshot {
  const tSec = (((elapsedMs % DEMO_LOOP_MS) + DEMO_LOOP_MS) % DEMO_LOOP_MS) / 1000;
  const stepBucket = Math.floor(elapsedMs / 3_000);
  const stepIso = isoAt(nowMs - ((elapsedMs % 3_000) | 0));
  const recentIso = isoAt(nowMs - 4_000);

  // Orchestrator helpers: 3 Claude subagents + 2 Neon helpers
  const helpers: HelperSnapshot[] = [];

  // Claude helper 1: writing -> QC -> waiting_approval -> iron -> writing
  {
    let activity: Activity = 'writing';
    let cmd: string | undefined;
    let tool = 'Edit';
    let last = stepIso;
    if (tSec >= 24 && tSec < 36) {
      activity = 'running';
      cmd = 'npm test';
      tool = 'Bash';
    } else if (tSec >= 36 && tSec < 46) {
      activity = 'waiting_approval';
      tool = 'Bash';
      last = recentIso;
    } else if (tSec >= 46 && tSec < 58) {
      activity = 'running';
      cmd = 'git commit -m "feat: kol dikisi"';
      tool = 'Bash';
    }
    const h: HelperSnapshot = {
      id: 'h-claude-1',
      kind: 'subagent',
      label: 'kesim-ustasi',
      status: 'active',
      activity,
      lastTool: tool,
      lastActivity: last,
    };
    if (cmd) h.lastCommand = cmd;
    helpers.push(h);
  }

  // Claude helper 2: writing -> trim (lint) -> QC -> writing
  {
    let activity: Activity = 'writing';
    let cmd: string | undefined;
    let tool = 'Write';
    if (tSec >= 18 && tSec < 32) {
      activity = 'running';
      cmd = 'npm run lint';
      tool = 'Bash';
    } else if (tSec >= 54 && tSec < 68) {
      activity = 'running';
      cmd = 'npx vitest run';
      tool = 'Bash';
    }
    const h: HelperSnapshot = {
      id: 'h-claude-2',
      kind: 'subagent',
      label: 'ilik-ustasi',
      status: 'active',
      activity,
      lastTool: tool,
      lastActivity: stepIso,
    };
    if (cmd) h.lastCommand = cmd;
    helpers.push(h);
  }

  // Claude helper 3: writing -> iron (build) -> writing
  {
    let activity: Activity = 'writing';
    let cmd: string | undefined;
    let tool = 'Edit';
    if (tSec >= 64 && tSec < 80) {
      activity = 'running';
      cmd = 'npm run build';
      tool = 'Bash';
    }
    const h: HelperSnapshot = {
      id: 'h-claude-3',
      kind: 'subagent',
      label: 'yaka-ustasi',
      status: 'active',
      activity,
      lastTool: tool,
      lastActivity: stepIso,
    };
    if (cmd) h.lastCommand = cmd;
    helpers.push(h);
  }

  // Neon helper 1: circulating at machine, occasionally running tests
  {
    let activity: Activity = 'writing';
    let cmd: string | undefined;
    let tool = 'Edit';
    if (tSec >= 38 && tSec < 50) {
      activity = 'running';
      cmd = 'npm run typecheck';
      tool = 'Bash';
    }
    const h: HelperSnapshot = {
      id: 'h-neon-1',
      kind: 'neon',
      label: 'neon (gemini-neon)',
      status: 'active',
      activity,
      lastTool: tool,
      lastActivity: stepIso,
    };
    if (cmd) h.lastCommand = cmd;
    helpers.push(h);
  }

  // Neon helper 2: circulating at machine, occasionally formatting
  {
    let activity: Activity = 'writing';
    let cmd: string | undefined;
    let tool = 'Write';
    if (tSec >= 44 && tSec < 56) {
      activity = 'running';
      cmd = 'npx prettier --check .';
      tool = 'Bash';
    }
    const h: HelperSnapshot = {
      id: 'h-neon-2',
      kind: 'neon',
      label: 'neon (pro)',
      status: 'active',
      activity,
      lastTool: tool,
      lastActivity: stepIso,
    };
    if (cmd) h.lastCommand = cmd;
    helpers.push(h);
  }

  // One recently finished helper (12 min ago) -> loiters near orchestrator + coat on rail
  helpers.push({
    id: 'h-done-1',
    kind: 'subagent',
    label: 'astar-yardimci',
    status: 'today',
    activity: 'idle',
    lastActivity: isoAt(nowMs - 12 * 60_000),
  });

  const orchActivity: Activity = tSec < 14 ? 'delegating' : 'reading';

  const orchestratedProject: ProjectSnapshot = {
    name: 'kaban-dikim',
    displayName: 'kaban-dikim',
    path: '/demo/kaban-dikim',
    status: 'active',
    lastActivity: stepIso,
    orchestration: true,
    sessions: [
      {
        id: 'orch-main',
        title: 'Ustabaşı (kaban-dikim)',
        model: 'claude-opus-4-6',
        status: 'active',
        activity: orchActivity,
        lastTool: orchActivity === 'delegating' ? 'Agent' : 'Read',
        lastActivity: stepIso,
        helpers,
      },
    ],
  };

  // Solo worker 1 (Codex): iron -> waiting_user (tea & newspaper at desk) -> QC -> writing
  let solo1Activity: Activity = 'writing';
  let solo1Cmd: string | undefined;
  let solo1Last = stepIso;
  if (tSec >= 12 && tSec < 28) {
    solo1Activity = 'running';
    solo1Cmd = 'git commit -m "feat: dugme dikisi"';
  } else if (tSec >= 28 && tSec < 72) {
    solo1Activity = 'waiting_user';
    solo1Last = recentIso;
  } else if (tSec >= 72 && tSec < 82) {
    solo1Activity = 'running';
    solo1Cmd = 'npm test';
  }

  const soloProject1: ProjectSnapshot = {
    name: 'dugme-evi',
    displayName: 'dugme-evi',
    path: '/demo/dugme-evi',
    status: 'active',
    lastActivity: solo1Last,
    sessions: [
      {
        id: 'solo-1',
        title: `Düğme dikimi #${stepBucket % 10}`,
        model: 'gpt-5-codex',
        status: 'active',
        activity: solo1Activity,
        ...(solo1Cmd ? { lastCommand: solo1Cmd, lastTool: 'Bash' } : { lastTool: 'Edit' }),
        lastActivity: solo1Last,
        helpers: [],
      },
    ],
  };

  // Solo worker 2 (Gemini): waiting_user -> writing -> waiting_approval -> waiting_user
  let solo2Activity: Activity = 'waiting_user';
  let solo2Last = recentIso;
  if (tSec >= 10 && tSec < 48) {
    solo2Activity = 'writing';
    solo2Last = stepIso;
  } else if (tSec >= 48 && tSec < 58) {
    solo2Activity = 'waiting_approval';
    solo2Last = recentIso;
  } else if (tSec >= 58) {
    solo2Activity = 'waiting_user';
    solo2Last = recentIso;
  }

  const soloProject2: ProjectSnapshot = {
    name: 'yaka-kalip-atolyesi-pro',
    displayName: 'yaka-kalip-atolyesi-pro',
    path: '/demo/yaka-kalip-atolyesi-pro',
    status: 'active',
    lastActivity: solo2Last,
    sessions: [
      {
        id: 'solo-2',
        title: 'Yaka kalıbı düzeltme',
        model: 'gemini-2.5-pro',
        status: 'active',
        activity: solo2Activity,
        lastTool: solo2Activity === 'writing' ? 'Edit' : 'Bash',
        lastActivity: solo2Last,
        helpers: [],
      },
    ],
  };

  // Solo worker 3 (Claude): steady ironing / writing so left wall always has an active ironer
  const solo3Iron = tSec < 45;
  const soloProject3: ProjectSnapshot = {
    name: 'paltoluk-utu',
    displayName: 'paltoluk-utu',
    path: '/demo/paltoluk-utu',
    status: 'active',
    lastActivity: stepIso,
    sessions: [
      {
        id: 'solo-3',
        title: 'Buharlı ütü son kontrol',
        model: 'claude-sonnet-4-5',
        status: 'active',
        activity: solo3Iron ? 'running' : 'writing',
        lastTool: solo3Iron ? 'Bash' : 'Edit',
        ...(solo3Iron ? { lastCommand: 'npm run build' } : {}),
        lastActivity: stepIso,
        helpers: [],
      },
    ],
  };

  // 10 idle sessions within 72h -> loiter in the aisles; those < 24h also hang a coat on the rail
  const idleProjects: ProjectSnapshot[] = DEMO_IDLE_PROJECTS.map((item, idx) => {
    const lastMs = nowMs - item.hoursAgo * 60 * 60_000;
    const status = item.hoursAgo < 24 ? 'today' : 'idle';
    return {
      name: item.name,
      displayName: item.name,
      path: `/demo/${item.name}`,
      status,
      lastActivity: isoAt(lastMs),
      sessions: [
        {
          id: `idle-${idx + 1}`,
          title: item.title,
          model: item.model,
          status,
          activity: 'idle',
          lastActivity: isoAt(lastMs),
          helpers: [],
        },
      ],
    };
  });

  return {
    generatedAt: isoAt(nowMs),
    projects: [orchestratedProject, soloProject1, soloProject2, soloProject3, ...idleProjects],
  };
}

export function subscribeDemoStream(handlers: StreamHandlers): () => void {
  const startMs = Date.now();
  handlers.onStatus?.('connected');

  const emit = () => {
    const now = Date.now();
    handlers.onSnapshot(buildDemoSnapshot(now - startMs, now));
  };

  emit();
  const timer = window.setInterval(emit, DEMO_TICK_MS);
  return () => {
    window.clearInterval(timer);
  };
}
