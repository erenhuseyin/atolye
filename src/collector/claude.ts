import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { Activity, HelperSnapshot, Status } from '../shared/types.js';

const MAX_FILE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const TAIL_BYTES = 256 * 1024;
const ACTIVE_MS = 2 * 60 * 1000;
const TODAY_MS = 24 * 60 * 60 * 1000;
const IDLE_MS = 7 * 24 * 60 * 60 * 1000;
const APPROVAL_WAIT_MS = 20 * 1000;

export interface ParsedSession {
  id: string;
  projectPath: string;
  projectName: string;
  worktree?: string;
  title: string;
  model?: string;
  status: Status;
  activity: Activity;
  lastTool?: string;
  lastCommand?: string;
  lastActivity: string;
  helpers: HelperSnapshot[];
}

interface ContentBlock {
  type?: string;
  name?: string;
  text?: string;
  input?: Record<string, unknown>;
}

interface RawLogLine {
  type?: string;
  cwd?: string;
  timestamp?: string;
  customTitle?: string;
  lastPrompt?: string;
  message?: {
    role?: string;
    model?: string;
    content?: string | ContentBlock[];
  };
}

interface SubagentMeta {
  agentType?: string;
  description?: string;
  finished?: boolean;
}

export interface NormalizedProjectPath {
  projectPath: string;
  projectName: string;
  worktree?: string;
}

const projectPathCache = new Map<string, NormalizedProjectPath>();

export function isIgnoredCwd(cwd: string): boolean {
  const normalized = cwd.replace(/\/+$/, '');
  return (
    normalized.includes('/Library/Application Support/Claude/') ||
    normalized.endsWith('/Library/Application Support/Claude')
  );
}

function resolveGitWorktree(startDir: string): NormalizedProjectPath | undefined {
  let dir = startDir;
  while (true) {
    const gitPath = path.join(dir, '.git');
    try {
      const stat = fsSync.statSync(gitPath);
      if (stat.isFile()) {
        const content = fsSync.readFileSync(gitPath, 'utf8').trim();
        const match = content.match(/^gitdir:\s*(.+)\/\.git\/worktrees\/([^/\r\n]+?)\/?\s*$/m);
        if (match) {
          const rawMain = match[1]!.trim();
          const worktree = match[2]!.trim();
          const mainPath = (
            path.isAbsolute(rawMain) ? path.normalize(rawMain) : path.resolve(dir, rawMain)
          ).replace(/\/+$/, '') || '/';
          return {
            projectPath: mainPath,
            projectName: path.basename(mainPath) || mainPath,
            worktree,
          };
        }
      }
      // Nearest .git found (directory or non-worktree file); stop walking up
      return undefined;
    } catch {
      // Missing or unreadable .git at this level; keep walking up
    }

    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export function normalizeProjectPath(cwd: string): NormalizedProjectPath {
  const trimmed = cwd.replace(/\/+$/, '') || '/';
  const worktreeMatch = trimmed.match(/^(.*)\/\.claude\/worktrees\/([^/]+)(?:\/.*)?$/);
  if (worktreeMatch) {
    const base = worktreeMatch[1] || '/';
    const worktree = worktreeMatch[2];
    return {
      projectPath: base,
      projectName: path.basename(base) || base,
      worktree,
    };
  }

  const cached = projectPathCache.get(trimmed);
  if (cached) {
    return { ...cached };
  }

  const gitWorktree = resolveGitWorktree(trimmed);
  const result: NormalizedProjectPath = gitWorktree ?? {
    projectPath: trimmed,
    projectName: path.basename(trimmed) || trimmed,
  };

  projectPathCache.set(trimmed, result);
  return { ...result };
}

export function computeStatus(lastActivityMs: number, nowMs: number): Status {
  const age = nowMs - lastActivityMs;
  if (age < ACTIVE_MS) return 'active';
  if (age < TODAY_MS) return 'today';
  if (age < IDLE_MS) return 'idle';
  return 'stored';
}

export function mapToolToActivity(toolName: string): Activity {
  if (
    toolName === 'Read' ||
    toolName === 'Grep' ||
    toolName === 'Glob' ||
    toolName === 'WebFetch' ||
    toolName === 'WebSearch'
  ) {
    return 'reading';
  }
  const lower = toolName.toLowerCase();
  if (lower.includes('read') || lower.includes('find') || lower.includes('search')) {
    return 'reading';
  }
  if (toolName === 'Edit' || toolName === 'Write' || toolName === 'NotebookEdit') {
    return 'writing';
  }
  if (toolName === 'Bash') {
    return 'running';
  }
  if (toolName === 'Agent' || toolName === 'Task') {
    return 'delegating';
  }
  return 'thinking';
}

export async function readTailLines(filePath: string): Promise<string[]> {
  const handle = await fs.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    if (stat.size === 0) return [];
    const start = Math.max(0, stat.size - TAIL_BYTES);
    const length = stat.size - start;
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const firstNewline = text.indexOf('\n');
      if (firstNewline === -1) return [];
      text = text.slice(firstNewline + 1);
    }
    return text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  } finally {
    await handle.close();
  }
}

export function parseJsonlLines(lines: string[]): RawLogLine[] {
  const parsed: RawLogLine[] = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line) as unknown;
      if (obj && typeof obj === 'object') {
        parsed.push(obj as RawLogLine);
      }
    } catch {
      // Skip malformed lines
    }
  }
  return parsed;
}

export function normalizeCommand(input: unknown, maxLen = 120): string | undefined {
  if (typeof input !== 'string') return undefined;
  const clean = input.replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function cutText(input: string, maxLen = 60): string {
  const clean = input.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function deriveActivity(
  entries: RawLogLine[],
  lastTool: string | undefined,
  status: Status,
  nowMs: number,
  finished = false,
): Activity {
  if (finished) return 'idle';

  let latestDialog: RawLogLine | undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry && (entry.type === 'user' || entry.type === 'assistant')) {
      latestDialog = entry;
      break;
    }
  }

  let rawActivity: Activity = 'thinking';

  if (latestDialog) {
    const content = latestDialog.message?.content;
    const blocks = Array.isArray(content) ? content : [];

    if (latestDialog.type === 'assistant') {
      const toolBlocks = blocks.filter(
        (b): b is ContentBlock & { name: string } =>
          b?.type === 'tool_use' && typeof b.name === 'string',
      );
      const textBlocks = blocks.filter((b) => b?.type === 'text');

      if (toolBlocks.length > 0) {
        const latestToolBlock = toolBlocks[toolBlocks.length - 1]!;
        const tsMs = latestDialog.timestamp ? Date.parse(latestDialog.timestamp) : NaN;
        if (Number.isFinite(tsMs) && nowMs - tsMs > APPROVAL_WAIT_MS) {
          rawActivity = 'waiting_approval';
        } else {
          rawActivity = mapToolToActivity(latestToolBlock.name);
        }
      } else if (textBlocks.length > 0 && textBlocks.length === blocks.length) {
        rawActivity = 'waiting_user';
      } else {
        rawActivity = 'thinking';
      }
    } else if (latestDialog.type === 'user') {
      const hasToolResult = blocks.some((b) => b?.type === 'tool_result');
      if (hasToolResult && lastTool) {
        rawActivity = mapToolToActivity(lastTool);
      } else {
        rawActivity = 'thinking';
      }
    }
  }

  if (status !== 'active') {
    if (rawActivity === 'waiting_user' && status === 'today') {
      return 'waiting_user';
    }
    return 'idle';
  }

  return rawActivity;
}

function extractCoreFields(entries: RawLogLine[], fallbackTimestamp: string) {
  let latestCwd: string | undefined;
  let customTitle: string | undefined;
  let lastPrompt: string | undefined;
  let firstUserText: string | undefined;
  let model: string | undefined;
  let lastTool: string | undefined;
  let lastCommand: string | undefined;
  let maxTsMs = -Infinity;
  let lastActivity = fallbackTimestamp;

  for (const entry of entries) {
    if (typeof entry.cwd === 'string' && entry.cwd.trim().length > 0) {
      latestCwd = entry.cwd.trim();
    }
    if (entry.type === 'custom-title' && typeof entry.customTitle === 'string' && entry.customTitle.trim()) {
      customTitle = entry.customTitle.trim();
    }
    if (entry.type === 'last-prompt' && typeof entry.lastPrompt === 'string' && entry.lastPrompt.trim()) {
      lastPrompt = entry.lastPrompt.trim();
    }
    if (typeof entry.timestamp === 'string') {
      const parsed = Date.parse(entry.timestamp);
      if (Number.isFinite(parsed) && parsed >= maxTsMs) {
        maxTsMs = parsed;
        lastActivity = entry.timestamp;
      }
    }
    if (entry.type === 'user' && !firstUserText) {
      const content = entry.message?.content;
      if (typeof content === 'string' && content.trim()) {
        firstUserText = content.trim();
      }
    }
    if (entry.type === 'assistant') {
      if (typeof entry.message?.model === 'string' && entry.message.model.trim()) {
        model = entry.message.model.trim();
      }
      const content = entry.message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'tool_use' && typeof block.name === 'string' && block.name.trim()) {
            lastTool = block.name.trim();
            if (lastTool === 'Bash' && block.input && typeof block.input === 'object') {
              const cmd = normalizeCommand(block.input.command);
              if (cmd) lastCommand = cmd;
            }
          }
        }
      }
    }
  }

  const lastActivityMs = Number.isFinite(maxTsMs) ? maxTsMs : Date.parse(fallbackTimestamp);

  return {
    latestCwd,
    customTitle,
    lastPrompt,
    firstUserText,
    model,
    lastTool,
    lastCommand,
    lastActivity,
    lastActivityMs,
  };
}

async function parseSubagents(
  sessionDir: string,
  nowMs: number,
): Promise<HelperSnapshot[]> {
  const subagentsDir = path.join(sessionDir, 'subagents');
  let dirEntries: string[];
  try {
    dirEntries = await fs.readdir(subagentsDir);
  } catch {
    return [];
  }

  const helpers: HelperSnapshot[] = [];
  for (const name of dirEntries) {
    if (!name.startsWith('agent-') || !name.endsWith('.jsonl')) continue;
    const filePath = path.join(subagentsDir, name);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    const id = name.slice(0, -'.jsonl'.length);
    const metaPath = path.join(subagentsDir, `${id}.meta.json`);
    let meta: SubagentMeta | undefined;
    try {
      const rawMeta = await fs.readFile(metaPath, 'utf8');
      meta = JSON.parse(rawMeta) as SubagentMeta;
    } catch {
      // meta.json optional
    }

    let lines: string[];
    try {
      lines = await readTailLines(filePath);
    } catch {
      continue;
    }
    const entries = parseJsonlLines(lines);
    const core = extractCoreFields(entries, stat.mtime.toISOString());
    const rawStatus = computeStatus(core.lastActivityMs, nowMs);
    const finished = meta?.finished === true;
    const status: Status = finished && rawStatus === 'active' ? 'today' : rawStatus;
    const activity = deriveActivity(entries, core.lastTool, status, nowMs, finished);

    const labelParts = [meta?.agentType, meta?.description].filter(
      (part): part is string => typeof part === 'string' && part.trim().length > 0,
    );
    const label = labelParts.length > 0 ? labelParts.join(': ') : id;

    const helper: HelperSnapshot = {
      id,
      kind: 'subagent',
      label,
      status,
      activity,
      lastActivity: core.lastActivity,
    };
    if (core.lastTool) {
      helper.lastTool = core.lastTool;
    }
    if (core.lastCommand) {
      helper.lastCommand = core.lastCommand;
    }
    helpers.push(helper);
  }

  helpers.sort((a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity));
  return helpers;
}

export function getDefaultClaudeProjectsDir(): string {
  return process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
}

export async function scanClaudeSessions(options?: {
  claudeProjectsDir?: string;
  now?: Date;
}): Promise<ParsedSession[]> {
  const rootDir = options?.claudeProjectsDir ?? getDefaultClaudeProjectsDir();
  const nowMs = (options?.now ?? new Date()).getTime();

  let projectDirs;
  try {
    projectDirs = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const sessions: ParsedSession[] = [];

  for (const dirent of projectDirs) {
    if (!dirent.isDirectory()) continue;
    const dirPath = path.join(rootDir, dirent.name);
    let files;
    try {
      files = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.jsonl')) continue;
      const filePath = path.join(dirPath, file.name);
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        continue;
      }

      if (nowMs - stat.mtimeMs > MAX_FILE_AGE_MS) {
        continue;
      }

      let lines: string[];
      try {
        lines = await readTailLines(filePath);
      } catch {
        continue;
      }

      const entries = parseJsonlLines(lines);
      if (entries.length === 0) continue;

      const sessionId = file.name.slice(0, -'.jsonl'.length);
      const core = extractCoreFields(entries, stat.mtime.toISOString());
      if (!core.latestCwd) continue;
      if (isIgnoredCwd(core.latestCwd)) continue;

      const { projectPath, projectName, worktree } = normalizeProjectPath(core.latestCwd);
      const status = computeStatus(core.lastActivityMs, nowMs);
      const activity = deriveActivity(entries, core.lastTool, status, nowMs, false);
      const title =
        core.customTitle ??
        (core.lastPrompt ? cutText(core.lastPrompt, 60) : undefined) ??
        (core.firstUserText ? cutText(core.firstUserText, 60) : undefined) ??
        sessionId;

      const helpers = await parseSubagents(path.join(dirPath, sessionId), nowMs);

      const session: ParsedSession = {
        id: sessionId,
        projectPath,
        projectName,
        title,
        status,
        activity,
        lastActivity: core.lastActivity,
        helpers,
      };
      if (core.model) session.model = core.model;
      if (worktree) session.worktree = worktree;
      if (core.lastTool) session.lastTool = core.lastTool;
      if (core.lastCommand) session.lastCommand = core.lastCommand;

      sessions.push(session);
    }
  }

  return sessions;
}

export async function getClaudeFilesSignature(claudeProjectsDir?: string): Promise<string> {
  const rootDir = claudeProjectsDir ?? getDefaultClaudeProjectsDir();
  const entries: string[] = [];

  let projectDirs;
  try {
    projectDirs = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return '';
  }

  for (const dirent of projectDirs) {
    if (!dirent.isDirectory()) continue;
    const dirPath = path.join(rootDir, dirent.name);
    let files;
    try {
      files = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const file of files) {
      if (file.isFile() && file.name.endsWith('.jsonl')) {
        const filePath = path.join(dirPath, file.name);
        try {
          const stat = await fs.stat(filePath);
          entries.push(`${filePath}:${stat.mtimeMs}:${stat.size}`);
        } catch {
          // ignore
        }
      } else if (file.isDirectory()) {
        const subDir = path.join(dirPath, file.name, 'subagents');
        try {
          const subFiles = await fs.readdir(subDir);
          for (const subFile of subFiles) {
            if (subFile.endsWith('.jsonl') || subFile.endsWith('.meta.json')) {
              const subPath = path.join(subDir, subFile);
              try {
                const stat = await fs.stat(subPath);
                entries.push(`${subPath}:${stat.mtimeMs}:${stat.size}`);
              } catch {
                // ignore
              }
            }
          }
        } catch {
          // no subagents dir
        }
      }
    }
  }

  entries.sort();
  return entries.join('|');
}
