import { execFile as nodeExecFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  scanAntigravityProcessesDetailed,
  type AntigravityScanResult,
} from './antigravity.js';
import { isIgnoredCwd, normalizeProjectPath } from './claude.js';
import { mapLiveEventToState, type HookPayload } from './live.js';

export const APPROVAL_REMINDER_MS = 3 * 60 * 1000;
export const TURN_MIN_DURATION_MS = 2 * 60 * 1000;
export const AGY_MIN_DURATION_MS = 60 * 1000;
export const AGY_POLL_INTERVAL_MS = 5 * 1000;
export const ENTRYPOINT_MAX_BYTES = 256 * 1024;

export const APPLESCRIPT = [
  'on run argv',
  '  set t to item 1 of argv',
  '  set sub to item 2 of argv',
  '  set b to item 3 of argv',
  '  if sub is "" then',
  '    display notification b with title t',
  '  else',
  '    display notification b with title t subtitle sub',
  '  end if',
  'end run',
].join('\n');

export type SessionEntrypoint = 'cli' | 'claude-desktop' | 'unknown';

export interface TranscriptInfo {
  entrypoint: SessionEntrypoint;
  title?: string;
}

export interface NotificationPayload {
  title: string;
  subtitle: string;
  body: string;
}

export type NotificationSender = (notification: NotificationPayload) => void | Promise<void>;

export type EntrypointReader = (
  transcriptPath: string,
) => Promise<SessionEntrypoint | TranscriptInfo> | SessionEntrypoint | TranscriptInfo;

export type AgyScanner = () => Promise<AntigravityScanResult>;

export interface NotifierClock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

export interface NotifierOptions {
  clock?: NotifierClock;
  now?: () => number;
  send?: NotificationSender;
  readEntrypoint?: EntrypointReader;
  scanAgy?: AgyScanner;
  settingsPath?: string;
  enabled?: boolean;
  agyPollIntervalMs?: number;
}

type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout?: number },
  callback: (error: Error | null) => void,
) => void;

const systemClock: NotifierClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return timer;
  },
  clearTimeout: (handle) => {
    clearTimeout(handle as NodeJS.Timeout);
  },
  setInterval: (fn, ms) => {
    const timer = setInterval(fn, ms);
    timer.unref();
    return timer;
  },
  clearInterval: (handle) => {
    clearInterval(handle as NodeJS.Timeout);
  },
};

export function getDefaultSettingsPath(): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(thisDir, '..', '..', '.atolye', 'settings.json');
}

export function loadNotificationEnabled(settingsPath: string): boolean {
  try {
    const raw = fsSync.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return true;
    }
    const obj = parsed as Record<string, unknown>;
    if (
      obj.notifications &&
      typeof obj.notifications === 'object' &&
      !Array.isArray(obj.notifications)
    ) {
      const nested = (obj.notifications as Record<string, unknown>).enabled;
      if (typeof nested === 'boolean') return nested;
    }
    if (typeof obj.enabled === 'boolean') {
      return obj.enabled;
    }
    return true;
  } catch {
    return true;
  }
}

export async function saveNotificationEnabled(
  settingsPath: string,
  enabled: boolean,
): Promise<void> {
  let base: Record<string, unknown> = {};
  try {
    const raw = await fs.readFile(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      base = parsed as Record<string, unknown>;
    }
  } catch {
    // Missing or broken settings file; start fresh
  }

  const next: Record<string, unknown> = {
    ...base,
    notifications: {
      ...(base.notifications &&
      typeof base.notifications === 'object' &&
      !Array.isArray(base.notifications)
        ? (base.notifications as Record<string, unknown>)
        : {}),
      enabled,
    },
  };

  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  await fs.writeFile(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
}

export function createMacOsSender(options?: {
  platform?: string;
  execFile?: ExecFileFn;
}): NotificationSender {
  const platform = options?.platform ?? process.platform;
  const execFileFn: ExecFileFn =
    options?.execFile ??
    ((file, args, opts, cb) => {
      nodeExecFile(file, args, opts, (err) => cb(err));
    });

  return (notification: NotificationPayload) => {
    if (platform !== 'darwin') return;
    try {
      execFileFn(
        'osascript',
        ['-e', APPLESCRIPT, notification.title, notification.subtitle, notification.body],
        { timeout: 5000 },
        () => {
          // Ignore notification delivery errors silently
        },
      );
    } catch {
      // Ignore synchronous spawn errors silently
    }
  };
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanTitle(value: string): string {
  const singleLine = value.replace(/\s+/g, ' ').trim();
  return singleLine.length > 80 ? singleLine.slice(0, 80) : singleLine;
}

export async function readTranscriptInfo(transcriptPath: string): Promise<TranscriptInfo> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(transcriptPath, 'r');
    const stat = await handle.stat();
    if (stat.size === 0) return { entrypoint: 'unknown' };

    const length = Math.min(stat.size, ENTRYPOINT_MAX_BYTES);
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    const lines = text.split(/\r?\n/);

    let entrypoint: SessionEntrypoint = 'unknown';
    let title: string | undefined;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;

      if (entrypoint === 'unknown' && typeof obj.entrypoint === 'string') {
        if (obj.entrypoint === 'cli' || obj.entrypoint === 'claude-desktop') {
          entrypoint = obj.entrypoint;
        }
      }

      if (obj.type === 'custom-title' && typeof obj.customTitle === 'string') {
        const cleaned = cleanTitle(obj.customTitle);
        if (cleaned) title = cleaned;
      }
    }

    return title ? { entrypoint, title } : { entrypoint };
  } catch {
    return { entrypoint: 'unknown' };
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
  }
}

export function formatMinutes(durationMs: number): number {
  return Math.max(1, Math.round(durationMs / 60_000));
}

interface ApprovalWait {
  startedAt: number;
  immediateSent: boolean;
  reminderSent: boolean;
  timer: unknown | null;
}

interface SessionTrack {
  entrypoint?: 'cli' | 'claude-desktop';
  title?: string;
  cwd?: string;
  transcriptPath?: string;
  promptSubmittedAt?: number;
  waitingApproval?: ApprovalWait;
}

interface TrackedAgy {
  pid: number;
  projectPath: string;
  projectName: string;
  firstSeenAt: number;
}

export class Notifier {
  private readonly clock: NotifierClock;
  private readonly sendFn: NotificationSender;
  private readonly readEntrypointFn: EntrypointReader;
  private readonly scanAgyFn: AgyScanner;
  private readonly settingsPath?: string;
  private readonly agyPollIntervalMs: number;

  private enabled: boolean;
  private readonly sessions = new Map<string, SessionTrack>();
  private readonly trackedAgy = new Map<number, TrackedAgy>();
  private agyInitialized = false;
  private agyPollTimer: unknown | null = null;
  private agyPolling = false;
  private stopped = false;

  constructor(options?: NotifierOptions) {
    const baseClock = options?.clock ?? systemClock;
    this.clock = options?.now ? { ...baseClock, now: options.now } : baseClock;
    this.sendFn = options?.send ?? createMacOsSender();
    this.readEntrypointFn = options?.readEntrypoint ?? readTranscriptInfo;
    this.scanAgyFn =
      options?.scanAgy ??
      (() => scanAntigravityProcessesDetailed({ now: new Date(this.clock.now()) }));
    this.settingsPath = options?.settingsPath;
    this.agyPollIntervalMs = options?.agyPollIntervalMs ?? AGY_POLL_INTERVAL_MS;

    if (typeof options?.enabled === 'boolean') {
      this.enabled = options.enabled;
    } else if (this.settingsPath) {
      this.enabled = loadNotificationEnabled(this.settingsPath);
    } else {
      this.enabled = true;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    if (this.settingsPath) {
      await saveNotificationEnabled(this.settingsPath, enabled);
    }
  }

  start(): void {
    if (this.agyPollTimer !== null) return;
    this.stopped = false;
    void this.pollAgy();
    this.agyPollTimer = this.clock.setInterval(() => {
      void this.pollAgy();
    }, this.agyPollIntervalMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.agyPollTimer !== null) {
      this.clock.clearInterval(this.agyPollTimer);
      this.agyPollTimer = null;
    }
    for (const track of this.sessions.values()) {
      this.cancelApprovalWait(track);
    }
    this.sessions.clear();
  }

  private cancelApprovalWait(track: SessionTrack): void {
    if (!track.waitingApproval) return;
    if (track.waitingApproval.timer !== null) {
      this.clock.clearTimeout(track.waitingApproval.timer);
      track.waitingApproval.timer = null;
    }
    track.waitingApproval = undefined;
  }

  private emit(title: string, subtitle: string, body: string): void {
    if (!this.enabled || this.stopped) return;
    try {
      const result = this.sendFn({ title, subtitle, body });
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {});
      }
    } catch {
      // Ignore sender errors silently
    }
  }

  private async resolveSessionMeta(track: SessionTrack): Promise<SessionEntrypoint> {
    if (track.entrypoint) {
      return track.entrypoint;
    }
    if (!track.transcriptPath) {
      return 'unknown';
    }
    let raw: SessionEntrypoint | TranscriptInfo;
    try {
      raw = await this.readEntrypointFn(track.transcriptPath);
    } catch {
      return 'unknown';
    }

    const info: TranscriptInfo =
      typeof raw === 'string' ? { entrypoint: raw } : raw;

    if (info.title) {
      track.title = info.title;
    }
    if (info.entrypoint === 'cli' || info.entrypoint === 'claude-desktop') {
      track.entrypoint = info.entrypoint;
      return info.entrypoint;
    }
    return 'unknown';
  }

  async handleHook(payload: unknown, nowMs?: number): Promise<void> {
    if (this.stopped) return;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return;
    }

    const data = payload as HookPayload;
    const event = asNonEmptyString(data.hook_event_name);
    const sessionId = asNonEmptyString(data.session_id);
    if (!event || !sessionId) return;

    const ts = nowMs ?? this.clock.now();
    const cwd = asNonEmptyString(data.cwd);
    const tool = asNonEmptyString(data.tool_name);
    const message = asNonEmptyString(data.message);
    const transcriptPath = asNonEmptyString(data.transcript_path);

    if (event === 'SessionEnd') {
      const existing = this.sessions.get(sessionId);
      if (existing) {
        this.cancelApprovalWait(existing);
        this.sessions.delete(sessionId);
      }
      return;
    }

    let track = this.sessions.get(sessionId);
    const effectiveCwd = cwd ?? track?.cwd;
    if (effectiveCwd && isIgnoredCwd(effectiveCwd)) {
      if (track) {
        this.cancelApprovalWait(track);
        this.sessions.delete(sessionId);
      }
      return;
    }

    if (!track) {
      track = {};
      this.sessions.set(sessionId, track);
    }
    if (cwd) track.cwd = cwd;
    if (transcriptPath) track.transcriptPath = transcriptPath;

    if (event === 'SubagentStop') {
      return;
    }

    const mapped = mapLiveEventToState({ event, tool, message });

    if (mapped.activity === 'waiting_approval') {
      if (track.waitingApproval) {
        // Repeated Notification during the same wait does not restart it
        return;
      }

      const wait: ApprovalWait = {
        startedAt: ts,
        immediateSent: false,
        reminderSent: false,
        timer: null,
      };
      track.waitingApproval = wait;

      wait.timer = this.clock.setTimeout(() => {
        wait.timer = null;
        const current = this.sessions.get(sessionId);
        if (!current || current.waitingApproval !== wait || wait.reminderSent) return;
        wait.reminderSent = true;
        if (!current.cwd || isIgnoredCwd(current.cwd)) return;
        const { projectName } = normalizeProjectPath(current.cwd);
        this.emit(projectName, current.title ?? '', '3 dakikadır onay bekliyor');
      }, APPROVAL_REMINDER_MS);

      const entrypoint = await this.resolveSessionMeta(track);
      if (this.stopped) return;
      if (this.sessions.get(sessionId) !== track || track.waitingApproval !== wait) return;
      if (!track.cwd || isIgnoredCwd(track.cwd)) return;

      if (entrypoint === 'cli' && !wait.immediateSent) {
        wait.immediateSent = true;
        const { projectName } = normalizeProjectPath(track.cwd);
        this.emit(projectName, track.title ?? '', 'Onay bekliyor');
      }
      return;
    }

    // Any later hook event other than SubagentStop ends the approval wait and cancels its reminder
    this.cancelApprovalWait(track);

    if (event === 'UserPromptSubmit') {
      track.promptSubmittedAt = ts;
      return;
    }

    if (event === 'Stop') {
      const startedAt = track.promptSubmittedAt;
      if (startedAt === undefined) return;
      // Consume prompt so one prompt gives at most one finished notice
      track.promptSubmittedAt = undefined;

      const elapsedMs = ts - startedAt;
      if (elapsedMs < TURN_MIN_DURATION_MS) return;

      const entrypoint = await this.resolveSessionMeta(track);
      if (this.stopped) return;
      if (this.sessions.get(sessionId) !== track) return;
      if (entrypoint !== 'cli') return;
      if (!track.cwd || isIgnoredCwd(track.cwd)) return;

      const { projectName } = normalizeProjectPath(track.cwd);
      const mins = formatMinutes(elapsedMs);
      this.emit(projectName, track.title ?? '', `İşini bitirdi (${mins} dk)`);
    }
  }

  async pollAgy(): Promise<void> {
    if (this.stopped || this.agyPolling) return;
    this.agyPolling = true;
    try {
      const scan = await this.scanAgyFn();
      if (this.stopped || !scan.ok) return;

      const nowMs = this.clock.now();

      if (!this.agyInitialized) {
        for (const proc of scan.processes) {
          this.trackedAgy.set(proc.pid, {
            pid: proc.pid,
            projectPath: proc.projectPath,
            projectName: proc.projectName,
            firstSeenAt: nowMs,
          });
        }
        this.agyInitialized = true;
        return;
      }

      const seenPids = new Set<number>();
      for (const proc of scan.processes) {
        seenPids.add(proc.pid);
        if (!this.trackedAgy.has(proc.pid)) {
          this.trackedAgy.set(proc.pid, {
            pid: proc.pid,
            projectPath: proc.projectPath,
            projectName: proc.projectName,
            firstSeenAt: nowMs,
          });
        }
      }

      const unverified = new Set<number>(scan.unverifiedPids);
      const finishedByProject = new Map<
        string,
        { projectName: string; durations: number[] }
      >();

      for (const [pid, tracked] of this.trackedAgy) {
        if (seenPids.has(pid) || unverified.has(pid)) continue;
        this.trackedAgy.delete(pid);
        const durationMs = nowMs - tracked.firstSeenAt;
        if (durationMs < AGY_MIN_DURATION_MS) continue;

        let group = finishedByProject.get(tracked.projectPath);
        if (!group) {
          group = { projectName: tracked.projectName, durations: [] };
          finishedByProject.set(tracked.projectPath, group);
        }
        group.durations.push(durationMs);
      }

      for (const group of finishedByProject.values()) {
        if (group.durations.length === 1) {
          const mins = formatMinutes(group.durations[0]!);
          this.emit(group.projectName, '', `Neon işini bitirdi (${mins} dk)`);
        } else if (group.durations.length > 1) {
          this.emit(group.projectName, '', `${group.durations.length} Neon işini bitirdi`);
        }
      }
    } catch {
      // Keep polling resilient
    } finally {
      this.agyPolling = false;
    }
  }
}

export function createNotifier(options?: NotifierOptions): Notifier {
  return new Notifier(options);
}
