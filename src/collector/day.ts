/**
 * The end-of-day ledger: what was worked on during one local calendar day, read from the
 * session transcripts. A day runs from 05:00 to 05:00. Lines are not in time order there, so every changed file is read through
 * once and afterwards only its new bytes.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DayCommit, DayProject, DaySession, DaySummary } from '../shared/types.js';
import {
  getDefaultClaudeProjectsDir,
  isIgnoredCwd,
  normalizeProjectPath,
  scanClaudeSessions,
} from './claude.js';
import { computeDisplayNames } from './snapshot.js';

/** Pauses up to this long still count as working (a long Neon run leaves no lines meanwhile). */
export const WORK_GAP_MS = 15 * 60 * 1000;
/** Work after midnight belongs to the evening before. */
export const DAY_START_HOUR = 5;
const READ_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_CACHED_DAYS = 3;

export interface CommitCommand {
  text: string;
  dir?: string;
}

export interface DayRange {
  date: string;
  startMs: number;
  endMs: number;
}

export function formatLocalDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The ledger day a moment belongs to. */
export function ledgerDate(now: Date): string {
  return formatLocalDate(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < DAY_START_HOUR ? 1 : 0)),
  );
}

/** 05:00 to 05:00 local time, or null when `date` is not a real YYYY-MM-DD day. */
export function dayRange(date: string): DayRange | null {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const start = new Date(y, mo - 1, d, DAY_START_HOUR);
  if (formatLocalDate(start) !== date) return null;
  return { date, startMs: start.getTime(), endMs: new Date(y, mo - 1, d + 1, DAY_START_HOUR).getTime() };
}

/** Takes heredoc bodies out, so that text written to a file is not read as commands. */
function liftHeredocs(command: string): { text: string; bodies: string[] } {
  const bodies: string[] = [];
  const text = command.replace(
    /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)(?:^|\n)[ \t]*\2(?=\s|\)|$)/g,
    (_all, _quote: string, _tag: string, rest: string, body: string) => {
      bodies.push(body);
      return `\u0001${bodies.length - 1}\u0001${rest}\n`;
    },
  );
  return { text, bodies };
}

const COMMAND_START = String.raw`(?:^|[;&|(\n])\s*`;

function firstLine(text: string): string {
  const line =
    text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? '';
  return line.length > 160 ? `${line.slice(0, 160).replace(/\s+\S*$/, '')}…` : line;
}

export function parseCommits(command: string): CommitCommand[] {
  if (!command.includes('commit')) return [];
  const { text, bodies } = liftHeredocs(command);
  const found: CommitCommand[] = [];
  const re = new RegExp(
    `${COMMAND_START}git\\b((?:\\s+-[Cc]\\s+(?:"[^"]*"|'[^']*'|\\S+))*)\\s+commit(?=\\s|$)`,
    'g',
  );
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const rest = text.slice(re.lastIndex);
    // Options before the message; stops at the end of this command
    const opt = rest.match(/^(?:[ \t]+(?!-[a-zA-Z]*[mF]\b|--message|--file)[^\s;&|]+)*[ \t]+(-[a-zA-Z]*[mF]|--message|--file)[= \t]*/);
    if (!opt) continue; // --amend --no-edit, --dry-run, an editor
    const value = rest.slice(opt[0].length);
    let message = '';
    const heredoc = value.match(/^(?:-\s*|["']?\$\(\s*cat\s*)\u0001(\d+)\u0001/);
    if (heredoc) {
      message = bodies[Number(heredoc[1])] ?? '';
    } else if (/F$|--file/.test(opt[1]!)) {
      message = '';
    } else if (value[0] === "'") {
      message = value.slice(1).split("'")[0] ?? '';
    } else if (value[0] === '"') {
      message = (value.match(/^"((?:\\[\s\S]|[^"\\])*)/)?.[1] ?? '').replace(/\\(["$`\\])/g, '$1');
    } else {
      message = value.match(/^[^\s;&|]*/)?.[0] ?? '';
    }
    const line = firstLine(message);
    const commit: CommitCommand = { text: line && !line.startsWith('$') ? line : 'adı okunamayan commit' };
    const dir = m[1]?.match(/-C\s+(?:"([^"]*)"|'([^']*)'|(\S+))/);
    const rawDir = dir?.[1] ?? dir?.[2] ?? dir?.[3];
    if (rawDir) {
      const full = rawDir.replace(/^(~|\$HOME)(?=\/|$)/, os.homedir());
      if (path.isAbsolute(full)) commit.dir = full;
    }
    found.push(commit);
  }
  return found;
}

export function countNeonRuns(command: string): number {
  if (!/agy|neon\.sh/.test(command)) return 0;
  const { text } = liftHeredocs(command);
  const re = new RegExp(
    `${COMMAND_START}(?:\\w+=\\S*\\s+)*(?:(?:sh|bash|nohup)\\s+)?(?:[^\\s;&|()]*/)?(?:neon\\.sh\\s+[^\\s;&|]|agy\\s(?:[^\\n;&|]*\\s)?(?:-p|--print|--prompt)(?=[\\s=]))`,
    'g',
  );
  return [...text.matchAll(re)].length;
}

interface FileDay {
  offset: number;
  times: number[];
  prompts: Set<string>;
  commits: Array<DayCommit & { id: string; dir?: string }>;
  neon: Map<string, number>;
  helpers: Set<string>;
  failed: Set<string>;
}

interface Block {
  type?: string;
  id?: string;
  name?: string;
  text?: string;
  is_error?: boolean;
  tool_use_id?: string;
  input?: { command?: unknown };
}

interface Entry {
  type?: string;
  uuid?: string;
  timestamp?: string;
  isMeta?: boolean;
  forkedFrom?: unknown;
  origin?: { kind?: string };
  message?: { content?: string | Block[] };
}

function isHumanPrompt(entry: Entry, blocks: Block[]): boolean {
  if (entry.isMeta || blocks.some((b) => b.type === 'tool_result')) return false;
  if (entry.origin?.kind) return entry.origin.kind === 'human';
  const content = entry.message?.content;
  const text = (typeof content === 'string' ? content : (blocks.find((b) => b.type === 'text')?.text ?? '')).trim();
  return text.length > 0 && !/^(<|\[Request interrupted)/.test(text);
}

function addLine(day: FileDay, line: string, range: DayRange): void {
  let entry: Entry;
  try {
    entry = JSON.parse(line) as Entry;
  } catch {
    return;
  }
  if (entry.type !== 'user' && entry.type !== 'assistant') return;
  // A forked session carries a copy of the original's history
  if (entry.forkedFrom) return;
  const at = Date.parse(entry.timestamp ?? '');
  if (!(at >= range.startMs && at < range.endMs)) return;
  const content = entry.message?.content;
  const blocks = Array.isArray(content) ? content.filter((b) => b && typeof b === 'object') : [];

  day.times.push(at);
  if (entry.type === 'user') {
    if (isHumanPrompt(entry, blocks)) day.prompts.add(entry.uuid ?? String(at));
    for (const b of blocks) {
      if (b.type === 'tool_result' && b.is_error && b.tool_use_id) day.failed.add(b.tool_use_id);
    }
    return;
  }
  for (const b of blocks) {
    if (b.type !== 'tool_use' || !b.id) continue;
    if (b.name === 'Agent' || b.name === 'Task') day.helpers.add(b.id);
    if (b.name !== 'Bash' || typeof b.input?.command !== 'string') continue;
    const command = b.input.command;
    for (const c of parseCommits(command)) {
      day.commits.push({ ...c, id: b.id, at: new Date(at).toISOString() });
    }
    const runs = countNeonRuns(command);
    if (runs > 0) day.neon.set(b.id, runs);
  }
}

/** Reads what was added to the file since the last call. An unfinished last line waits for the next. */
async function readNew(file: string, size: number, day: FileDay, range: DayRange): Promise<void> {
  // The local day touches at most these UTC dates; other lines are dropped without parsing
  const marks = [...new Set([range.startMs, range.endMs - 1].map((ms) => new Date(ms).toISOString().slice(0, 10)))]
    .map((d) => Buffer.from(`"timestamp":"${d}`));
  const handle = await fs.open(file, 'r');
  try {
    let rest: Buffer = Buffer.alloc(0);
    let pos = day.offset;
    while (pos < size) {
      const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, size - pos));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, pos);
      if (bytesRead === 0) break;
      pos += bytesRead;
      const data = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      let start = 0;
      for (let nl = data.indexOf(10, start); nl !== -1; nl = data.indexOf(10, start)) {
        const line = data.subarray(start, nl);
        start = nl + 1;
        if (marks.some((m) => line.includes(m))) addLine(day, line.toString('utf8'), range);
      }
      day.offset += start;
      rest = data.subarray(start);
    }
  } finally {
    await handle.close();
  }
}

/** Minutes covered by the moments, bridging pauses up to WORK_GAP_MS. */
export function workMinutes(times: readonly number[]): number {
  if (times.length === 0) return 0;
  const sorted = [...times].sort((a, b) => a - b);
  let total = 0;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i]! - sorted[i - 1]!;
    if (gap <= WORK_GAP_MS) total += gap;
  }
  return Math.max(1, Math.round(total / 60_000));
}

export class DayLedger {
  private readonly days = new Map<string, Map<string, FileDay>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly claudeProjectsDir?: string) {}

  /** Calls run one after another: they share the per-file read positions. */
  summarize(range: DayRange, now = new Date()): Promise<DaySummary> {
    const run = this.queue.then(() => this.build(range, now));
    this.queue = run.catch(() => {});
    return run;
  }

  private async build(range: DayRange, now: Date): Promise<DaySummary> {
    let files = this.days.get(range.date);
    if (!files) {
      files = new Map();
      this.days.set(range.date, files);
      if (this.days.size > MAX_CACHED_DAYS) this.days.delete(this.days.keys().next().value!);
    }

    const root = this.claudeProjectsDir ?? getDefaultClaudeProjectsDir();
    const known = new Map(
      (await scanClaudeSessions({ claudeProjectsDir: root, now })).map((s) => [s.id, s]),
    );
    const projects = new Map<string, DayProject & { times: number[] }>();
    const projectFor = (projectPath: string, name: string): DayProject & { times: number[] } => {
      let p = projects.get(projectPath);
      if (!p) {
        p = { name, path: projectPath, minutes: 0, neonRuns: 0, helpers: 0, commits: [], sessions: [], times: [] };
        projects.set(projectPath, p);
      }
      return p;
    };

    for (const file of await listTranscripts(root, range.startMs)) {
      const session = known.get(path.basename(file.path, '.jsonl'));
      if (!session) continue;
      let day = files.get(file.path);
      if (!day || file.size < day.offset) {
        day = { offset: 0, times: [], prompts: new Set(), commits: [], neon: new Map(), helpers: new Set(), failed: new Set() };
        files.set(file.path, day);
      }
      try {
        await readNew(file.path, file.size, day, range);
      } catch {
        // Unreadable right now: use what is known so far
      }
      if (day.times.length === 0) continue;

      const project = projectFor(session.projectPath, session.projectName);
      project.times.push(...day.times);
      const entry: DaySession = {
        id: session.id,
        title: session.title,
        prompts: day.prompts.size,
        minutes: workMinutes(day.times),
      };
      if (session.activity === 'waiting_approval') entry.waitingApproval = true;
      project.sessions.push(entry);
      const { failed } = day;
      project.helpers += [...day.helpers].filter((id) => !failed.has(id)).length;
      for (const [id, runs] of day.neon) if (!failed.has(id)) project.neonRuns += runs;
      for (const c of day.commits) {
        if (failed.has(c.id)) continue;
        let target = project;
        if (c.dir && !isIgnoredCwd(c.dir)) {
          const other = normalizeProjectPath(c.dir);
          target = projectFor(other.projectPath, other.projectName);
        }
        // An amended or retried commit repeats its message
        if (!target.commits.some((x) => x.text === c.text)) target.commits.push({ at: c.at, text: c.text });
      }
    }

    const names = computeDisplayNames([...projects.values()]);
    const list = [...projects.values()].map(({ times, ...p }): DayProject => ({
      ...p,
      name: names.get(p.path) ?? p.name,
      minutes: workMinutes(times),
      commits: p.commits.sort((a, b) => a.at.localeCompare(b.at)),
      sessions: p.sessions.sort((a, b) => b.minutes - a.minutes),
    }));
    list.sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name, 'tr'));

    const sum = (pick: (p: DayProject) => number): number => list.reduce((n, p) => n + pick(p), 0);
    return {
      date: range.date,
      isToday: ledgerDate(now) === range.date,
      totals: {
        projects: list.length,
        sessions: sum((p) => p.sessions.length),
        minutes: workMinutes([...projects.values()].flatMap((p) => p.times)),
        commits: sum((p) => p.commits.length),
        neonRuns: sum((p) => p.neonRuns),
        helpers: sum((p) => p.helpers),
      },
      projects: list,
    };
  }
}

async function listTranscripts(
  root: string,
  changedSinceMs: number,
): Promise<Array<{ path: string; size: number }>> {
  const out: Array<{ path: string; size: number }> = [];
  const dirs = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    for (const name of await fs.readdir(path.join(root, dir.name)).catch(() => [] as string[])) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(root, dir.name, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile() && stat.mtimeMs >= changedSinceMs) out.push({ path: file, size: stat.size });
    }
  }
  return out;
}
