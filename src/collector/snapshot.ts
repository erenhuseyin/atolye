import type {
  HelperSnapshot,
  ProjectSnapshot,
  SessionSnapshot,
  Status,
  WorkshopSnapshot,
} from '../shared/types.js';
import {
  computeStatus,
  isIgnoredCwd,
  normalizeProjectPath,
  scanClaudeSessions,
} from './claude.js';
import { scanAntigravityProcesses, type RunExec } from './antigravity.js';
import {
  FINISHED_HELPER_TTL_MS,
  isSubagentStoppedByLive,
  mapLiveEventToState,
  type LiveEntry,
  type LiveStore,
} from './live.js';

export interface RememberedHelper {
  projectPath: string;
  projectName: string;
  sessionId?: string;
  worktree?: string;
  helper: HelperSnapshot;
  finishedAtMs?: number;
}

/**
 * In-memory store that retains finished `agy` processes and finished subagents
 * for 30 minutes as `status: 'today', activity: 'idle'` helpers so they do not
 * vanish instantly when their process exits. Never invents helpers.
 */
export class RecentHelperStore {
  private readonly agyById = new Map<string, RememberedHelper>();
  private readonly subagentsByKey = new Map<string, RememberedHelper>();

  reconcileAgy(
    activeProcs: ReadonlyArray<{
      projectPath: string;
      projectName: string;
      worktree?: string;
      helper: HelperSnapshot;
    }>,
    nowMs: number,
  ): RememberedHelper[] {
    const activeIds = new Set<string>();
    for (const proc of activeProcs) {
      activeIds.add(proc.helper.id);
      const rec: RememberedHelper = {
        projectPath: proc.projectPath,
        projectName: proc.projectName,
        helper: { ...proc.helper },
      };
      if (proc.worktree) rec.worktree = proc.worktree;
      this.agyById.set(proc.helper.id, rec);
    }

    const finished: RememberedHelper[] = [];
    for (const [id, rec] of this.agyById) {
      if (activeIds.has(id)) continue;
      if (rec.finishedAtMs === undefined) {
        rec.finishedAtMs = nowMs;
      }
      if (nowMs - rec.finishedAtMs > FINISHED_HELPER_TTL_MS) {
        this.agyById.delete(id);
        continue;
      }
      const kept: RememberedHelper = {
        projectPath: rec.projectPath,
        projectName: rec.projectName,
        helper: {
          ...rec.helper,
          status: 'today',
          activity: 'idle',
          lastActivity: new Date(rec.finishedAtMs).toISOString(),
        },
        finishedAtMs: rec.finishedAtMs,
      };
      if (rec.worktree) kept.worktree = rec.worktree;
      finished.push(kept);
    }
    return finished;
  }

  reconcileSubagents(
    seen: ReadonlyArray<{
      projectPath: string;
      projectName: string;
      sessionId: string;
      helper: HelperSnapshot;
    }>,
    nowMs: number,
  ): RememberedHelper[] {
    const seenKeys = new Set<string>();
    for (const item of seen) {
      const key = `${item.projectPath}:${item.sessionId}:${item.helper.id}`;
      seenKeys.add(key);
      const isFinished = item.helper.status !== 'active' || item.helper.activity === 'idle';
      const existing = this.subagentsByKey.get(key);
      const rec: RememberedHelper = {
        projectPath: item.projectPath,
        projectName: item.projectName,
        sessionId: item.sessionId,
        helper: { ...item.helper },
      };
      if (isFinished) {
        const parsed = Date.parse(item.helper.lastActivity);
        rec.finishedAtMs = existing?.finishedAtMs ?? (Number.isFinite(parsed) ? parsed : nowMs);
      }
      this.subagentsByKey.set(key, rec);
    }

    const missingRecent: RememberedHelper[] = [];
    for (const [key, rec] of this.subagentsByKey) {
      if (seenKeys.has(key)) continue;
      if (rec.finishedAtMs === undefined) {
        rec.finishedAtMs = nowMs;
      }
      if (nowMs - rec.finishedAtMs > FINISHED_HELPER_TTL_MS) {
        this.subagentsByKey.delete(key);
        continue;
      }
      const kept: RememberedHelper = {
        projectPath: rec.projectPath,
        projectName: rec.projectName,
        helper: {
          ...rec.helper,
          status: 'today',
          activity: 'idle',
          lastActivity: new Date(rec.finishedAtMs).toISOString(),
        },
        finishedAtMs: rec.finishedAtMs,
      };
      if (rec.sessionId) kept.sessionId = rec.sessionId;
      missingRecent.push(kept);
    }
    return missingRecent;
  }

  clear(): void {
    this.agyById.clear();
    this.subagentsByKey.clear();
  }
}

export function createRecentHelperStore(): RecentHelperStore {
  return new RecentHelperStore();
}

const STATUS_RANK: Record<Status, number> = {
  active: 0,
  today: 1,
  idle: 2,
  stored: 3,
};

export function computeDisplayNames(
  projects: Array<{ path: string; name: string }>,
): Map<string, string> {
  const segmentsByPath = new Map<string, string[]>();
  const depthByPath = new Map<string, number>();

  for (const project of projects) {
    const segs = project.path.split(/[\\/]+/).filter(Boolean);
    segmentsByPath.set(project.path, segs.length > 0 ? segs : [project.name]);
    depthByPath.set(project.path, 1);
  }

  const candidateFor = (projectPath: string): string => {
    const segs = segmentsByPath.get(projectPath)!;
    const depth = depthByPath.get(projectPath)!;
    return segs.slice(-depth).join('/');
  };

  while (true) {
    const groups = new Map<string, string[]>();
    for (const project of projects) {
      const name = candidateFor(project.path);
      const list = groups.get(name);
      if (list) {
        list.push(project.path);
      } else {
        groups.set(name, [project.path]);
      }
    }

    let expanded = false;
    for (const paths of groups.values()) {
      if (paths.length < 2) continue;
      for (const projectPath of paths) {
        const segs = segmentsByPath.get(projectPath)!;
        const depth = depthByPath.get(projectPath)!;
        if (depth < segs.length) {
          depthByPath.set(projectPath, depth + 1);
          expanded = true;
        }
      }
    }

    if (!expanded) break;
  }

  const result = new Map<string, string>();
  for (const project of projects) {
    result.set(project.path, candidateFor(project.path));
  }
  return result;
}

export interface CollectOptions {
  claudeProjectsDir?: string;
  now?: Date;
  runExec?: RunExec;
  includeAntigravity?: boolean;
  liveStore?: LiveStore;
  recentHelpers?: RecentHelperStore;
}

export async function collectSnapshot(options?: CollectOptions): Promise<WorkshopSnapshot> {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const includeAntigravity = options?.includeAntigravity ?? true;

  const [claudeSessions, agyProcs] = await Promise.all([
    scanClaudeSessions({
      claudeProjectsDir: options?.claudeProjectsDir,
      now,
    }),
    includeAntigravity
      ? scanAntigravityProcesses({
          now,
          runExec: options?.runExec,
        })
      : Promise.resolve([]),
  ]);

  const liveEntries: Map<string, LiveEntry> = options?.liveStore
    ? options.liveStore.getActiveEntries(nowMs)
    : new Map();
  const matchedLiveIds = new Set<string>();

  const projectMap = new Map<
    string,
    {
      name: string;
      path: string;
      sessions: SessionSnapshot[];
    }
  >();

  for (const parsed of claudeSessions) {
    let project = projectMap.get(parsed.projectPath);
    if (!project) {
      project = {
        name: parsed.projectName,
        path: parsed.projectPath,
        sessions: [],
      };
      projectMap.set(parsed.projectPath, project);
    }

    const session: SessionSnapshot = {
      id: parsed.id,
      title: parsed.title,
      status: parsed.status,
      activity: parsed.activity,
      lastActivity: parsed.lastActivity,
      helpers: parsed.helpers.map((h) => ({ ...h })),
    };
    if (parsed.model) session.model = parsed.model;
    if (parsed.worktree) session.worktree = parsed.worktree;
    if (parsed.lastTool) session.lastTool = parsed.lastTool;
    if (parsed.lastCommand) session.lastCommand = parsed.lastCommand;

    const live = liveEntries.get(parsed.id);
    if (live) {
      matchedLiveIds.add(parsed.id);

      for (const helper of session.helpers) {
        if (isSubagentStoppedByLive(live, helper, nowMs)) {
          helper.status = 'today';
          helper.activity = 'idle';
        }
      }

      const fileMs = Date.parse(session.lastActivity);
      if (!Number.isFinite(fileMs) || live.at > fileMs) {
        const mapped = mapLiveEventToState(live);
        session.status = mapped.status;
        session.activity = mapped.activity;
        session.lastActivity = new Date(live.at).toISOString();
        if (live.event === 'SessionEnd') {
          session.ended = true;
        }
        if (live.tool) {
          session.lastTool = live.tool;
        }
        if (live.lastCommand) {
          session.lastCommand = live.lastCommand;
        }
      }
    }

    for (const helper of session.helpers) {
      if (helper.kind !== 'subagent') continue;
      const helperLive = liveEntries.get(helper.id);
      if (helperLive && helperLive.event === 'SubagentStop') {
        matchedLiveIds.add(helper.id);
        const helperMs = Date.parse(helper.lastActivity);
        if (!Number.isFinite(helperMs) || helperLive.at >= helperMs) {
          helper.status = 'today';
          helper.activity = 'idle';
        }
      }
    }

    project.sessions.push(session);
  }

  for (const [sessionId, live] of liveEntries) {
    if (matchedLiveIds.has(sessionId)) continue;
    if (!live.cwd || isIgnoredCwd(live.cwd)) continue;

    const { projectPath, projectName, worktree } = normalizeProjectPath(live.cwd);
    let project = projectMap.get(projectPath);
    if (!project) {
      project = {
        name: projectName,
        path: projectPath,
        sessions: [],
      };
      projectMap.set(projectPath, project);
    }

    const mapped = mapLiveEventToState(live);
    const session: SessionSnapshot = {
      id: sessionId,
      title: sessionId,
      status: mapped.status,
      activity: mapped.activity,
      lastActivity: new Date(live.at).toISOString(),
      helpers: [],
    };
    if (live.event === 'SessionEnd') session.ended = true;
    if (worktree) session.worktree = worktree;
    if (live.tool) session.lastTool = live.tool;
    if (live.lastCommand) session.lastCommand = live.lastCommand;

    project.sessions.push(session);
  }

  // Sort sessions in each project by lastActivity desc before attaching neon helpers
  for (const project of projectMap.values()) {
    project.sessions.sort((a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity));
  }

  // Reconcile recently finished subagents & agy processes (kept 30 min in memory)
  if (options?.recentHelpers) {
    const seenSubagents: Array<{
      projectPath: string;
      projectName: string;
      sessionId: string;
      helper: HelperSnapshot;
    }> = [];
    for (const project of projectMap.values()) {
      for (const session of project.sessions) {
        for (const helper of session.helpers) {
          if (helper.kind === 'subagent') {
            seenSubagents.push({
              projectPath: project.path,
              projectName: project.name,
              sessionId: session.id,
              helper,
            });
          }
        }
      }
    }
    const keptSubagents = options.recentHelpers.reconcileSubagents(seenSubagents, nowMs);
    for (const kept of keptSubagents) {
      const project = projectMap.get(kept.projectPath);
      const targetSession =
        project?.sessions.find((s) => s.id === kept.sessionId) ?? project?.sessions[0];
      if (targetSession && !targetSession.helpers.some((h) => h.id === kept.helper.id)) {
        targetSession.helpers.push(kept.helper);
      }
    }
  }

  const keptAgy = options?.recentHelpers
    ? options.recentHelpers.reconcileAgy(agyProcs, nowMs)
    : [];

  for (const agy of [...agyProcs, ...keptAgy]) {
    let project = projectMap.get(agy.projectPath);
    if (!project) {
      project = {
        name: agy.projectName,
        path: agy.projectPath,
        sessions: [],
      };
      projectMap.set(agy.projectPath, project);
    }

    if (project.sessions.length > 0) {
      if (!project.sessions[0]!.helpers.some((h) => h.id === agy.helper.id)) {
        project.sessions[0]!.helpers.push(agy.helper);
      }
    } else {
      const syntheticSession: SessionSnapshot = {
        id: agy.helper.id,
        title: agy.helper.label,
        status: agy.helper.status,
        activity: agy.helper.activity,
        lastActivity: agy.helper.lastActivity,
        helpers: [agy.helper],
      };
      if (agy.worktree) syntheticSession.worktree = agy.worktree;
      project.sessions.push(syntheticSession);
    }
  }

  const displayNames = computeDisplayNames([...projectMap.values()]);

  const projects: ProjectSnapshot[] = [];

  for (const project of projectMap.values()) {
    let maxActivityMs = -Infinity;
    let lastActivity = now.toISOString();
    let hasRecentHelper = false;
    let bestStatus: Status | null = null;
    const recentWorktrees = new Set<string>();

    for (const session of project.sessions) {
      const sMs = Date.parse(session.lastActivity);
      if (Number.isFinite(sMs) && sMs > maxActivityMs) {
        maxActivityMs = sMs;
        lastActivity = session.lastActivity;
      }

      if (bestStatus === null || STATUS_RANK[session.status] < STATUS_RANK[bestStatus]) {
        bestStatus = session.status;
      }

      const sessionIsRecent = session.status === 'active' || session.status === 'today';
      if (sessionIsRecent) {
        recentWorktrees.add(session.worktree ?? '');
      }

      for (const helper of session.helpers) {
        const hMs = Date.parse(helper.lastActivity);
        if (Number.isFinite(hMs) && hMs > maxActivityMs) {
          maxActivityMs = hMs;
          lastActivity = helper.lastActivity;
        }
        if (bestStatus === null || STATUS_RANK[helper.status] < STATUS_RANK[bestStatus]) {
          bestStatus = helper.status;
        }
        if (sessionIsRecent && (helper.status === 'active' || helper.status === 'today')) {
          hasRecentHelper = true;
        }
      }
    }

    const displayName = displayNames.get(project.path) ?? project.name;

    const status =
      bestStatus ?? computeStatus(Number.isFinite(maxActivityMs) ? maxActivityMs : nowMs, nowMs);
    const snapshot: ProjectSnapshot = {
      name: project.name,
      displayName,
      path: project.path,
      status,
      lastActivity,
      sessions: project.sessions,
    };
    if (hasRecentHelper || recentWorktrees.size >= 2) {
      snapshot.orchestration = true;
    }

    projects.push(snapshot);
  }

  projects.sort((a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity));

  return {
    generatedAt: now.toISOString(),
    projects,
  };
}
