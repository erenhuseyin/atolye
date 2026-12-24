import type { Activity, HelperSnapshot, Status } from '../shared/types.js';
import { mapToolToActivity, normalizeCommand } from './claude.js';

export const LIVE_TTL_MS = 10 * 60 * 1000;
export const FINISHED_HELPER_TTL_MS = 30 * 60 * 1000;

const APPROVAL_MESSAGE_RE = /permission|approval|needs your/i;

export interface HookPayload {
  hook_event_name?: unknown;
  session_id?: unknown;
  cwd?: unknown;
  tool_name?: unknown;
  tool_input?: unknown;
  message?: unknown;
  transcript_path?: unknown;
  agent_id?: unknown;
  subagent_id?: unknown;
  agent_transcript_path?: unknown;
  [key: string]: unknown;
}

export interface LiveEntry {
  event: string;
  tool?: string;
  lastCommand?: string;
  at: number;
  cwd?: string;
  message?: string;
  transcriptPath?: string;
  subagentStoppedAt?: number;
  stoppedSubagents?: Map<string, number>;
}

export interface MappedLiveState {
  status: Status;
  activity: Activity;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractSubagentId(payload: HookPayload): string | undefined {
  const direct = asNonEmptyString(payload.agent_id) ?? asNonEmptyString(payload.subagent_id);
  if (direct) return direct;

  const agentTranscript = asNonEmptyString(payload.agent_transcript_path);
  if (agentTranscript) {
    const match = agentTranscript.match(/(agent-[^/\\]+)\.jsonl$/);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

export function mapLiveEventToState(
  entry: Pick<LiveEntry, 'event' | 'tool' | 'message'>,
): MappedLiveState {
  switch (entry.event) {
    case 'PreToolUse':
      return {
        status: 'active',
        activity: entry.tool ? mapToolToActivity(entry.tool) : 'thinking',
      };
    case 'PostToolUse':
      return {
        status: 'active',
        activity: 'thinking',
      };
    case 'Notification':
      return {
        status: 'active',
        activity:
          entry.message && APPROVAL_MESSAGE_RE.test(entry.message)
            ? 'waiting_approval'
            : 'waiting_user',
      };
    case 'UserPromptSubmit':
      return {
        status: 'active',
        activity: 'thinking',
      };
    case 'Stop':
      return {
        status: 'active',
        activity: 'waiting_user',
      };
    case 'SubagentStop':
      return {
        status: 'active',
        activity: 'thinking',
      };
    case 'SessionEnd':
      return {
        status: 'today',
        activity: 'idle',
      };
    case 'SessionStart':
      return {
        status: 'active',
        activity: 'idle',
      };
    default:
      return {
        status: 'active',
        activity: 'thinking',
      };
  }
}

export function isSubagentStoppedByLive(
  entry: LiveEntry,
  helper: HelperSnapshot,
  nowMs: number,
): boolean {
  if (helper.kind !== 'subagent') return false;
  const helperMs = Date.parse(helper.lastActivity);

  if (entry.stoppedSubagents) {
    const bareId = helper.id.startsWith('agent-') ? helper.id.slice('agent-'.length) : helper.id;
    const stopAt =
      entry.stoppedSubagents.get(helper.id) ??
      entry.stoppedSubagents.get(bareId) ??
      entry.stoppedSubagents.get(`agent-${bareId}`);
    if (
      stopAt !== undefined &&
      nowMs - stopAt <= FINISHED_HELPER_TTL_MS &&
      (!Number.isFinite(helperMs) || stopAt >= helperMs)
    ) {
      return true;
    }
  }

  if (
    entry.subagentStoppedAt !== undefined &&
    nowMs - entry.subagentStoppedAt <= FINISHED_HELPER_TTL_MS &&
    (!Number.isFinite(helperMs) || entry.subagentStoppedAt >= helperMs)
  ) {
    return true;
  }

  return false;
}

export class LiveStore {
  private readonly entries = new Map<string, LiveEntry>();

  recordHook(payload: unknown, nowMs = Date.now()): boolean {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return false;
    }

    const data = payload as HookPayload;
    const event = asNonEmptyString(data.hook_event_name);
    const sessionId = asNonEmptyString(data.session_id);
    if (!event || !sessionId) {
      return false;
    }

    const cwd = asNonEmptyString(data.cwd);
    const tool = asNonEmptyString(data.tool_name);
    const message = asNonEmptyString(data.message);
    const transcriptPath = asNonEmptyString(data.transcript_path);
    const bashCommand =
      event === 'PreToolUse' &&
      tool === 'Bash' &&
      data.tool_input &&
      typeof data.tool_input === 'object' &&
      !Array.isArray(data.tool_input)
        ? normalizeCommand((data.tool_input as Record<string, unknown>).command)
        : undefined;

    const existing = this.entries.get(sessionId);
    const prev = existing && nowMs - existing.at <= LIVE_TTL_MS ? existing : undefined;

    if (event === 'SubagentStop') {
      const subagentId = extractSubagentId(data);
      const stoppedSubagents = new Map<string, number>(prev?.stoppedSubagents);
      let subagentStoppedAt = prev?.subagentStoppedAt;

      if (subagentId) {
        stoppedSubagents.set(subagentId, nowMs);
      } else {
        subagentStoppedAt = nowMs;
      }

      const wasDelegating =
        prev?.event === 'PreToolUse' && (prev.tool === 'Agent' || prev.tool === 'Task');

      const next: LiveEntry = {
        event: prev && !wasDelegating ? prev.event : 'SubagentStop',
        at: prev && !wasDelegating ? prev.at : nowMs,
      };

      const nextTool = prev && !wasDelegating ? prev.tool : tool ?? prev?.tool;
      if (nextTool) next.tool = nextTool;

      if (prev?.lastCommand) next.lastCommand = prev.lastCommand;

      const nextCwd = cwd ?? prev?.cwd;
      if (nextCwd) next.cwd = nextCwd;

      const nextMessage = prev && !wasDelegating ? prev.message : undefined;
      if (nextMessage) next.message = nextMessage;

      const nextTranscriptPath = transcriptPath ?? prev?.transcriptPath;
      if (nextTranscriptPath) next.transcriptPath = nextTranscriptPath;

      if (subagentStoppedAt !== undefined) next.subagentStoppedAt = subagentStoppedAt;
      if (stoppedSubagents.size > 0) next.stoppedSubagents = stoppedSubagents;

      this.entries.set(sessionId, next);
      return true;
    }

    const next: LiveEntry = {
      event,
      at: nowMs,
    };

    const nextTool = tool ?? prev?.tool;
    if (nextTool) next.tool = nextTool;

    const nextCommand = bashCommand ?? prev?.lastCommand;
    if (nextCommand) next.lastCommand = nextCommand;

    const nextCwd = cwd ?? prev?.cwd;
    if (nextCwd) next.cwd = nextCwd;

    if (event === 'Notification' && message) {
      next.message = message;
    }

    const nextTranscriptPath = transcriptPath ?? prev?.transcriptPath;
    if (nextTranscriptPath) next.transcriptPath = nextTranscriptPath;

    if (prev?.subagentStoppedAt !== undefined && nowMs - prev.subagentStoppedAt <= LIVE_TTL_MS) {
      next.subagentStoppedAt = prev.subagentStoppedAt;
    }
    if (prev?.stoppedSubagents && prev.stoppedSubagents.size > 0) {
      const activeStops = new Map<string, number>();
      for (const [id, ts] of prev.stoppedSubagents) {
        if (nowMs - ts <= LIVE_TTL_MS) {
          activeStops.set(id, ts);
        }
      }
      if (activeStops.size > 0) {
        next.stoppedSubagents = activeStops;
      }
    }

    this.entries.set(sessionId, next);
    return true;
  }

  get(sessionId: string, nowMs = Date.now()): LiveEntry | undefined {
    const entry = this.entries.get(sessionId);
    if (!entry) return undefined;
    if (nowMs - entry.at > LIVE_TTL_MS) {
      this.entries.delete(sessionId);
      return undefined;
    }
    return entry;
  }

  getActiveEntries(nowMs = Date.now()): Map<string, LiveEntry> {
    const active = new Map<string, LiveEntry>();
    for (const [sessionId, entry] of this.entries) {
      if (nowMs - entry.at > LIVE_TTL_MS) {
        this.entries.delete(sessionId);
        continue;
      }
      active.set(sessionId, entry);
    }
    return active;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function createLiveStore(): LiveStore {
  return new LiveStore();
}
