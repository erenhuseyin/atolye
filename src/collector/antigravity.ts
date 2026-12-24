import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { HelperSnapshot } from '../shared/types.js';
import { isIgnoredCwd, normalizeProjectPath } from './claude.js';

const execFileAsync = promisify(execFile);

export type RunExec = (file: string, args: string[]) => Promise<{ stdout: string }>;

const defaultRunExec: RunExec = async (file, args) => {
  const result = await execFileAsync(file, args, { timeout: 3000 });
  return { stdout: result.stdout };
};

export interface AntigravityProcess {
  pid: number;
  projectPath: string;
  projectName: string;
  worktree?: string;
  helper: HelperSnapshot;
}

export interface AntigravityScanResult {
  ok: boolean;
  processes: AntigravityProcess[];
  unverifiedPids: number[];
}

export function parseAgyPsOutput(stdout: string): Array<{ pid: number; command: string; model?: string }> {
  const results: Array<{ pid: number; command: string; model?: string }> = [];
  const lines = stdout.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(\d+)\s+(.+)$/);
    if (!match) continue;
    const pid = Number.parseInt(match[1]!, 10);
    const command = match[2]!.trim();
    if (!Number.isFinite(pid)) continue;

    const firstToken = command.split(/\s+/)[0] ?? '';
    const isAgy = firstToken === 'agy' || firstToken.endsWith('/agy');
    if (!isAgy) continue;

    const modelMatch = command.match(/--model(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/);
    const model = modelMatch ? (modelMatch[1] ?? modelMatch[2] ?? modelMatch[3]) : undefined;

    results.push({ pid, command, model });
  }

  return results;
}

export function parseLsofCwdOutput(stdout: string): string | undefined {
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith('n') && line.length > 1) {
      return line.slice(1).trim();
    }
  }
  return undefined;
}

export async function scanAntigravityProcessesDetailed(options?: {
  now?: Date;
  runExec?: RunExec;
}): Promise<AntigravityScanResult> {
  const run = options?.runExec ?? defaultRunExec;
  const nowIso = (options?.now ?? new Date()).toISOString();

  let psStdout: string;
  try {
    const res = await run('ps', ['-axo', 'pid,command']);
    psStdout = res.stdout;
  } catch {
    return { ok: false, processes: [], unverifiedPids: [] };
  }

  const agyProcs = parseAgyPsOutput(psStdout);
  if (agyProcs.length === 0) {
    return { ok: true, processes: [], unverifiedPids: [] };
  }

  const results: AntigravityProcess[] = [];
  const unverifiedPids: number[] = [];

  for (const proc of agyProcs) {
    let cwd: string | undefined;
    try {
      const lsofRes = await run('lsof', ['-a', '-p', String(proc.pid), '-d', 'cwd', '-Fn']);
      cwd = parseLsofCwdOutput(lsofRes.stdout);
    } catch {
      unverifiedPids.push(proc.pid);
      continue;
    }
    if (!cwd) {
      unverifiedPids.push(proc.pid);
      continue;
    }
    if (isIgnoredCwd(cwd)) continue;

    const { projectPath, projectName, worktree } = normalizeProjectPath(cwd);
    const helper: HelperSnapshot = {
      id: `neon-${proc.pid}`,
      kind: 'neon',
      label: proc.model ? `neon (${proc.model})` : 'neon',
      status: 'active',
      activity: 'running',
      lastActivity: nowIso,
    };

    const item: AntigravityProcess = {
      pid: proc.pid,
      projectPath,
      projectName,
      helper,
    };
    if (worktree) item.worktree = worktree;

    results.push(item);
  }

  return { ok: true, processes: results, unverifiedPids };
}

export async function scanAntigravityProcesses(options?: {
  now?: Date;
  runExec?: RunExec;
}): Promise<AntigravityProcess[]> {
  const result = await scanAntigravityProcessesDetailed(options);
  return result.processes;
}
