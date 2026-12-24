import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { collectSnapshot, createRecentHelperStore } from '../src/collector/snapshot.js';
import {
  computeStatus,
  mapToolToActivity,
  normalizeProjectPath,
} from '../src/collector/claude.js';
import {
  parseAgyPsOutput,
  parseLsofCwdOutput,
  scanAntigravityProcesses,
  type RunExec,
} from '../src/collector/antigravity.js';
import { createCollectorServer } from '../src/collector/server.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '..', 'fixtures', 'claude-projects');

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atolye-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('fixtures/claude-projects snapshot', () => {
  it('resolves project paths from cwd, titles, models, subagents, and sorting', async () => {
    const prevEnv = process.env.CLAUDE_PROJECTS_DIR;
    process.env.CLAUDE_PROJECTS_DIR = FIXTURES_DIR;
    try {
      const now = new Date('2026-12-21T13:31:20.000Z');
      const snapshot = await collectSnapshot({ now, includeAntigravity: false });

      expect(snapshot.generatedAt).toBe(now.toISOString());
      expect(snapshot.projects.map((p) => p.name)).toEqual(['kaban-dikim', 'numune-oda']);

      const kabanDikim = snapshot.projects[0]!;
      expect(kabanDikim.path).toBe('/Users/demo/Documents/projects/kaban-dikim');
      expect(kabanDikim.status).toBe('active');
      expect(kabanDikim.orchestration).toBeUndefined();
      expect(kabanDikim.sessions).toHaveLength(1);

      const kSession = kabanDikim.sessions[0]!;
      expect(kSession.id).toBe('00000000-0000-4000-8000-000000000001');
      expect(kSession.title).toBe('Kaban kalıbı');
      expect(kSession.model).toBe('claude-opus-5-5');
      expect(kSession.status).toBe('active');
      expect(kSession.activity).toBe('running');
      expect(kSession.lastTool).toBe('Bash');
      expect(kSession.helpers).toEqual([]);

      const hex = snapshot.projects[1]!;
      expect(hex.path).toBe('/Users/demo/Documents/projects/numune-oda');
      expect(hex.status).toBe('stored');
      expect(hex.sessions).toHaveLength(1);

      const hSession = hex.sessions[0]!;
      expect(hSession.id).toBe('00000000-0000-4000-8000-000000000002');
      expect(hSession.title).toBe('Yaka denemesi');
      expect(hSession.model).toBe('claude-opus-5-5');
      expect(hSession.status).toBe('stored');
      expect(hSession.activity).toBe('idle');
      expect(hSession.helpers).toHaveLength(2);
      expect(hSession.helpers.map((h) => h.id)).toEqual([
        'agent-a0000000000000001',
        'agent-a0000000000000002',
      ]);
      expect(hSession.helpers[0]).toMatchObject({
        kind: 'subagent',
        label: 'web-fetch: Kumaş belgesini oku',
        status: 'stored',
        activity: 'idle',
      });
      expect(hSession.helpers[1]).toMatchObject({
        kind: 'subagent',
        label: 'web-fetch: Astar belgesini oku',
        status: 'stored',
        activity: 'idle',
      });
    } finally {
      if (prevEnv === undefined) {
        delete process.env.CLAUDE_PROJECTS_DIR;
      } else {
        process.env.CLAUDE_PROJECTS_DIR = prevEnv;
      }
    }
  });

  it('transitions pending tool_use to waiting_approval after 20 seconds', async () => {
    // Latest Bash tool_use in session 1 is at 2026-12-21T13:31:13.597Z
    const now = new Date('2026-12-21T13:31:45.000Z');
    const snapshot = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now,
      includeAntigravity: false,
    });

    const kabanDikim = snapshot.projects.find((p) => p.name === 'kaban-dikim')!;
    expect(kabanDikim.sessions[0]!.status).toBe('active');
    expect(kabanDikim.sessions[0]!.activity).toBe('waiting_approval');
  });

  it('preserves waiting_user while active and today, then becomes idle', async () => {
    // Latest assistant text-only message in session 2 is at 2026-11-18T10:35:29.253Z
    const activeSnap = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now: new Date('2026-11-18T10:36:00.000Z'),
      includeAntigravity: false,
    });
    const hexActive = activeSnap.projects.find((p) => p.name === 'numune-oda')!;
    expect(hexActive.status).toBe('active');
    expect(hexActive.sessions[0]!.activity).toBe('waiting_user');

    const todaySnap = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now: new Date('2026-11-18T18:00:00.000Z'),
      includeAntigravity: false,
    });
    const hexToday = todaySnap.projects.find((p) => p.name === 'numune-oda')!;
    expect(hexToday.status).toBe('today');
    expect(hexToday.sessions[0]!.activity).toBe('waiting_user');

    const idleSnap = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now: new Date('2026-11-21T10:35:29.000Z'),
      includeAntigravity: false,
    });
    const hexIdle = idleSnap.projects.find((p) => p.name === 'numune-oda')!;
    expect(hexIdle.status).toBe('idle');
    expect(hexIdle.sessions[0]!.activity).toBe('idle');
  });
});

describe('unit rules: worktree folding, status buckets, activity mapping', () => {
  it('folds worktree paths into parent project', () => {
    expect(normalizeProjectPath('/Users/demo/projects/atolye/.claude/worktrees/feat-ui')).toEqual({
      projectPath: '/Users/demo/projects/atolye',
      projectName: 'atolye',
      worktree: 'feat-ui',
    });

    expect(
      normalizeProjectPath('/Users/demo/projects/atolye/.claude/worktrees/fix-1/src/web'),
    ).toEqual({
      projectPath: '/Users/demo/projects/atolye',
      projectName: 'atolye',
      worktree: 'fix-1',
    });

    expect(normalizeProjectPath('/Users/demo/projects/atolye/')).toEqual({
      projectPath: '/Users/demo/projects/atolye',
      projectName: 'atolye',
    });
  });

  it('computes status buckets accurately', () => {
    const now = Date.parse('2026-12-21T12:00:00.000Z');
    expect(computeStatus(now - 60_000, now)).toBe('active');
    expect(computeStatus(now - 5 * 60_000, now)).toBe('today');
    expect(computeStatus(now - 3 * 24 * 60 * 60_000, now)).toBe('idle');
    expect(computeStatus(now - 10 * 24 * 60 * 60_000, now)).toBe('stored');
  });

  it('maps tools to activities', () => {
    expect(mapToolToActivity('Read')).toBe('reading');
    expect(mapToolToActivity('Grep')).toBe('reading');
    expect(mapToolToActivity('Glob')).toBe('reading');
    expect(mapToolToActivity('WebFetch')).toBe('reading');
    expect(mapToolToActivity('WebSearch')).toBe('reading');
    expect(mapToolToActivity('mcp__docs__search_api')).toBe('reading');
    expect(mapToolToActivity('find_by_name')).toBe('reading');
    expect(mapToolToActivity('read_resource')).toBe('reading');
    expect(mapToolToActivity('Edit')).toBe('writing');
    expect(mapToolToActivity('Write')).toBe('writing');
    expect(mapToolToActivity('NotebookEdit')).toBe('writing');
    expect(mapToolToActivity('Bash')).toBe('running');
    expect(mapToolToActivity('Agent')).toBe('delegating');
    expect(mapToolToActivity('Task')).toBe('delegating');
    expect(mapToolToActivity('UnknownTool')).toBe('thinking');
  });
});

describe('synthetic sessions: worktree orchestration, last-prompt title, malformed lines, 14-day filter', () => {
  it('folds worktree sessions into parent project, marks orchestration, trims last-prompt to 60 chars, and skips bad lines', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, '-Users-demo-projects-loom');
    await fs.mkdir(projDir, { recursive: true });

    const now = new Date('2026-12-21T15:00:00.000Z');
    const longPrompt =
      'Build the loom controller with multiple workers and verify every single edge case carefully';

    const mainLines = [
      'not valid json {{{',
      JSON.stringify({
        type: 'last-prompt',
        lastPrompt: longPrompt,
      }),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/loom',
        timestamp: '2026-12-21T14:59:55.000Z',
        message: {
          model: 'claude-sonnet-4-5',
          content: [{ type: 'tool_use', name: 'Agent' }],
        },
      }),
    ];

    const wtLines = [
      JSON.stringify({
        type: 'custom-title',
        customTitle: 'Worker branch',
      }),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/loom/.claude/worktrees/worker-1',
        timestamp: '2026-12-21T14:59:58.000Z',
        message: {
          model: 'claude-sonnet-4-5',
          content: [{ type: 'tool_use', name: 'Edit' }],
        },
      }),
    ];

    const oldLines = [
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/ancient',
        timestamp: '2026-11-01T00:00:00.000Z',
        message: {
          model: 'claude-sonnet-4-5',
          content: [{ type: 'text', text: 'old' }],
        },
      }),
    ];

    const mainFile = path.join(projDir, 'sess-main.jsonl');
    const wtFile = path.join(projDir, 'sess-wt.jsonl');
    const oldFile = path.join(projDir, 'sess-old.jsonl');

    await fs.writeFile(mainFile, mainLines.join('\n'));
    await fs.writeFile(wtFile, wtLines.join('\n'));
    await fs.writeFile(oldFile, oldLines.join('\n'));

    const oldDate = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000);
    await fs.utimes(oldFile, oldDate, oldDate);

    const snapshot = await collectSnapshot({
      claudeProjectsDir: root,
      now,
      includeAntigravity: false,
    });

    expect(snapshot.projects).toHaveLength(1);
    const loom = snapshot.projects[0]!;
    expect(loom.name).toBe('loom');
    expect(loom.path).toBe('/Users/demo/projects/loom');
    expect(loom.orchestration).toBe(true);
    expect(loom.sessions).toHaveLength(2);

    const wtSession = loom.sessions.find((s) => s.id === 'sess-wt')!;
    expect(wtSession.worktree).toBe('worker-1');
    expect(wtSession.activity).toBe('writing');
    expect(wtSession.title).toBe('Worker branch');

    const mainSession = loom.sessions.find((s) => s.id === 'sess-main')!;
    expect(mainSession.worktree).toBeUndefined();
    expect(mainSession.activity).toBe('delegating');
    expect(mainSession.title).toBe(longPrompt.slice(0, 60));
    expect(mainSession.title).toHaveLength(60);
  });
});

describe('Antigravity (agy) process scanner', () => {
  it('parses ps and lsof output, extracts --model, folds worktree, and attaches to project', async () => {
    const mockExec: RunExec = async (file, args) => {
      if (file === 'ps') {
        return {
          stdout: [
            '  PID COMMAND',
            '  101 /usr/sbin/syslogd',
            ' 4242 /opt/homebrew/bin/agy --model gemini-neon run',
            ' 4243 agy --model=pro',
          ].join('\n'),
        };
      }
      if (file === 'lsof' && args.includes('4242')) {
        return { stdout: 'p4242\nfcwd\nn/Users/demo/Documents/projects/kaban-dikim\n' };
      }
      if (file === 'lsof' && args.includes('4243')) {
        return {
          stdout: 'p4243\nfcwd\nn/Users/demo/Documents/projects/kaban-dikim/.claude/worktrees/wt-neon\n',
        };
      }
      throw new Error('unexpected command');
    };

    expect(parseAgyPsOutput(' 4242 agy --model gemini-neon')).toEqual([
      { pid: 4242, command: 'agy --model gemini-neon', model: 'gemini-neon' },
    ]);
    expect(parseLsofCwdOutput('p4242\nfcwd\nn/tmp/demo\n')).toBe('/tmp/demo');

    const now = new Date('2026-12-21T13:31:20.000Z');
    const snapshot = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now,
      runExec: mockExec,
      includeAntigravity: true,
    });

    const kabanDikim = snapshot.projects.find((p) => p.name === 'kaban-dikim')!;
    expect(kabanDikim.orchestration).toBe(true);
    const neonHelpers = kabanDikim.sessions[0]!.helpers.filter((h) => h.kind === 'neon');
    expect(neonHelpers).toHaveLength(2);
    expect(neonHelpers.map((h) => h.label)).toEqual(['neon (gemini-neon)', 'neon (pro)']);
  });

  it('returns empty list without crashing when ps fails', async () => {
    const failingExec: RunExec = async () => {
      throw new Error('ps unavailable');
    };
    const procs = await scanAntigravityProcesses({ runExec: failingExec });
    expect(procs).toEqual([]);
  });
});

describe('HTTP collector server', () => {
  it('serves GET /api/state on localhost', async () => {
    const server = createCollectorServer({
      claudeProjectsDir: FIXTURES_DIR,
      now: new Date('2026-12-21T13:31:20.000Z'),
      includeAntigravity: false,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/state`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { projects: Array<{ name: string }> };
      expect(body.projects.map((p) => p.name)).toEqual(['kaban-dikim', 'numune-oda']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('collector fixes (task 002)', () => {
  it('folds external git worktrees via .git file and walks up from subfolders', async () => {
    const base = await makeTempDir();
    const mainDir = path.join(base, 'kaban-dikim');
    const wtDir = path.join(base, 'kaban-dikim-orch');
    const wtSubdir = path.join(wtDir, 'packages', 'api');

    await fs.mkdir(path.join(mainDir, '.git'), { recursive: true });
    await fs.mkdir(wtSubdir, { recursive: true });
    await fs.writeFile(
      path.join(wtDir, '.git'),
      `gitdir: ${mainDir}/.git/worktrees/kaban-dikim-orch\n`,
    );

    expect(normalizeProjectPath(mainDir)).toEqual({
      projectPath: mainDir,
      projectName: 'kaban-dikim',
    });
    expect(normalizeProjectPath(wtDir)).toEqual({
      projectPath: mainDir,
      projectName: 'kaban-dikim',
      worktree: 'kaban-dikim-orch',
    });
    expect(normalizeProjectPath(wtSubdir)).toEqual({
      projectPath: mainDir,
      projectName: 'kaban-dikim',
      worktree: 'kaban-dikim-orch',
    });

    const projectsRoot = await makeTempDir();
    const projDir = path.join(projectsRoot, 'sessions');
    await fs.mkdir(projDir, { recursive: true });
    const now = new Date('2026-12-21T15:00:00.000Z');

    await fs.writeFile(
      path.join(projDir, 'sess-main.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: mainDir,
        timestamp: '2026-12-21T14:59:50.000Z',
        message: { content: [{ type: 'tool_use', name: 'Read' }] },
      }),
    );
    await fs.writeFile(
      path.join(projDir, 'sess-wt.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: wtSubdir,
        timestamp: '2026-12-21T14:59:55.000Z',
        message: { content: [{ type: 'tool_use', name: 'Edit' }] },
      }),
    );

    const snapshot = await collectSnapshot({
      claudeProjectsDir: projectsRoot,
      now,
      includeAntigravity: false,
    });

    expect(snapshot.projects).toHaveLength(1);
    const project = snapshot.projects[0]!;
    expect(project.name).toBe('kaban-dikim');
    expect(project.displayName).toBe('kaban-dikim');
    expect(project.path).toBe(mainDir);
    expect(project.orchestration).toBe(true);
    expect(project.sessions).toHaveLength(2);
    expect(project.sessions.find((s) => s.id === 'sess-wt')?.worktree).toBe('kaban-dikim-orch');
    expect(project.sessions.find((s) => s.id === 'sess-main')?.worktree).toBeUndefined();
  });

  it('disambiguates displayName when projects share a basename', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'sessions');
    await fs.mkdir(projDir, { recursive: true });
    const now = new Date('2026-12-21T15:00:00.000Z');

    const writeSess = async (file: string, cwd: string, ts: string) => {
      await fs.writeFile(
        path.join(projDir, file),
        JSON.stringify({
          type: 'assistant',
          cwd,
          timestamp: ts,
          message: { content: [{ type: 'text', text: 'ok' }] },
        }),
      );
    };

    await writeSess('s1.jsonl', '/Users/demo/work/magaza-a/user-service', '2026-12-21T14:59:50.000Z');
    await writeSess('s2.jsonl', '/Users/demo/work/magaza-b/user-service', '2026-12-21T14:59:40.000Z');
    await writeSess('s3.jsonl', '/Users/demo/work/other/unique-app', '2026-12-21T14:59:30.000Z');

    const snapshot = await collectSnapshot({
      claudeProjectsDir: root,
      now,
      includeAntigravity: false,
    });

    expect(snapshot.projects).toHaveLength(3);
    const magazaA = snapshot.projects.find((p) => p.path.includes('magaza-a'))!;
    const magazaB = snapshot.projects.find((p) => p.path.includes('magaza-b'))!;
    const unique = snapshot.projects.find((p) => p.name === 'unique-app')!;

    expect(magazaA.name).toBe('user-service');
    expect(magazaA.displayName).toBe('magaza-a/user-service');
    expect(magazaB.name).toBe('user-service');
    expect(magazaB.displayName).toBe('magaza-b/user-service');
    expect(unique.name).toBe('unique-app');
    expect(unique.displayName).toBe('unique-app');
  });

  it('keeps adding parent folders until clashing displayNames are unique', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'sessions');
    await fs.mkdir(projDir, { recursive: true });
    const now = new Date('2026-12-21T15:00:00.000Z');

    const writeSess = async (file: string, cwd: string, ts: string) => {
      await fs.writeFile(
        path.join(projDir, file),
        JSON.stringify({
          type: 'assistant',
          cwd,
          timestamp: ts,
          message: { content: [{ type: 'text', text: 'ok' }] },
        }),
      );
    };

    await writeSess(
      's1.jsonl',
      '/Users/demo/work/magaza-a/admin-frontend/web-app',
      '2026-12-21T14:59:50.000Z',
    );
    await writeSess(
      's2.jsonl',
      '/Users/demo/work/magaza-b/admin-frontend/web-app',
      '2026-12-21T14:59:40.000Z',
    );
    await writeSess(
      's3.jsonl',
      '/Users/demo/work/magaza-a/shop-frontend/web-app',
      '2026-12-21T14:59:30.000Z',
    );

    const snapshot = await collectSnapshot({
      claudeProjectsDir: root,
      now,
      includeAntigravity: false,
    });

    const byPath = new Map(snapshot.projects.map((p) => [p.path, p.displayName]));
    expect(byPath.get('/Users/demo/work/magaza-a/admin-frontend/web-app')).toBe(
      'magaza-a/admin-frontend/web-app',
    );
    expect(byPath.get('/Users/demo/work/magaza-b/admin-frontend/web-app')).toBe(
      'magaza-b/admin-frontend/web-app',
    );
    expect(byPath.get('/Users/demo/work/magaza-a/shop-frontend/web-app')).toBe(
      'shop-frontend/web-app',
    );
  });

  it('ignores sessions inside Library/Application Support/Claude', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'sessions');
    await fs.mkdir(projDir, { recursive: true });
    const now = new Date('2026-12-21T15:00:00.000Z');

    await fs.writeFile(
      path.join(projDir, 'side-note.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/Library/Application Support/Claude/side-session-notes/local_12345',
        timestamp: '2026-12-21T14:59:50.000Z',
        message: { content: [{ type: 'text', text: 'note' }] },
      }),
    );
    await fs.writeFile(
      path.join(projDir, 'real.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/real-app',
        timestamp: '2026-12-21T14:59:40.000Z',
        message: { content: [{ type: 'text', text: 'work' }] },
      }),
    );

    const snapshot = await collectSnapshot({
      claudeProjectsDir: root,
      now,
      includeAntigravity: false,
    });

    expect(snapshot.projects.map((p) => p.name)).toEqual(['real-app']);
  });

  it('sets orchestration only for active/today helpers or 2+ distinct worktrees', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'sessions');
    await fs.mkdir(projDir, { recursive: true });
    const now = new Date('2026-12-21T15:00:00.000Z');

    const writeSess = async (file: string, cwd: string, ts: string) => {
      await fs.writeFile(
        path.join(projDir, file),
        JSON.stringify({
          type: 'assistant',
          cwd,
          timestamp: ts,
          message: { content: [{ type: 'text', text: 'ok' }] },
        }),
      );
    };

    // Project A: 2 today sessions on main checkout, no helpers -> NOT orchestration
    await writeSess('a1.jsonl', '/Users/demo/projects/proj-a', '2026-12-21T13:00:00.000Z');
    await writeSess('a2.jsonl', '/Users/demo/projects/proj-a', '2026-12-21T14:00:00.000Z');

    // Project B: 1 today session with 1 today subagent helper -> orchestration
    await writeSess('b1.jsonl', '/Users/demo/projects/proj-b', '2026-12-21T14:00:00.000Z');
    const bSubDir = path.join(projDir, 'b1', 'subagents');
    await fs.mkdir(bSubDir, { recursive: true });
    await fs.writeFile(
      path.join(bSubDir, 'agent-1.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-21T14:10:00.000Z',
        message: { content: [{ type: 'tool_use', name: 'Read' }] },
      }),
    );

    // Project C: 1 today session with only an idle subagent helper -> NOT orchestration
    await writeSess('c1.jsonl', '/Users/demo/projects/proj-c', '2026-12-21T14:00:00.000Z');
    const cSubDir = path.join(projDir, 'c1', 'subagents');
    await fs.mkdir(cSubDir, { recursive: true });
    await fs.writeFile(
      path.join(cSubDir, 'agent-old.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-18T14:00:00.000Z',
        message: { content: [{ type: 'text', text: 'done' }] },
      }),
    );

    // Project D: 2 today sessions on the SAME worktree -> NOT orchestration
    await writeSess(
      'd1.jsonl',
      '/Users/demo/projects/proj-d/.claude/worktrees/wt-same',
      '2026-12-21T13:00:00.000Z',
    );
    await writeSess(
      'd2.jsonl',
      '/Users/demo/projects/proj-d/.claude/worktrees/wt-same',
      '2026-12-21T14:00:00.000Z',
    );

    // Project E: 2 today sessions on 2 different worktrees -> orchestration
    await writeSess(
      'e1.jsonl',
      '/Users/demo/projects/proj-e/.claude/worktrees/wt-1',
      '2026-12-21T13:00:00.000Z',
    );
    await writeSess(
      'e2.jsonl',
      '/Users/demo/projects/proj-e/.claude/worktrees/wt-2',
      '2026-12-21T14:00:00.000Z',
    );

    const snapshot = await collectSnapshot({
      claudeProjectsDir: root,
      now,
      includeAntigravity: false,
    });

    const byName = new Map(snapshot.projects.map((p) => [p.name, p]));
    expect(byName.get('proj-a')?.orchestration).toBeUndefined();
    expect(byName.get('proj-b')?.orchestration).toBe(true);
    expect(byName.get('proj-c')?.orchestration).toBeUndefined();
    expect(byName.get('proj-d')?.orchestration).toBeUndefined();
    expect(byName.get('proj-e')?.orchestration).toBe(true);
  });

  it('extracts lastCommand from Bash tool_use in session and helper logs (single line, max 120 chars)', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'sessions');
    await fs.mkdir(projDir, { recursive: true });
    const now = new Date('2026-12-22T12:00:00.000Z');

    const longMultilineCmd = `npm run vitest\n--reporter=verbose ${'x'.repeat(150)}`;
    await fs.writeFile(
      path.join(projDir, 'sess-cmd.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/cmd-app',
        timestamp: '2026-12-22T11:59:55.000Z',
        message: {
          content: [
            {
              type: 'tool_use',
              name: 'Bash',
              input: { command: longMultilineCmd },
            },
          ],
        },
      }),
    );

    const subDir = path.join(projDir, 'sess-cmd', 'subagents');
    await fs.mkdir(subDir, { recursive: true });
    await fs.writeFile(
      path.join(subDir, 'agent-helper1.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-22T11:59:58.000Z',
        message: {
          content: [
            {
              type: 'tool_use',
              name: 'Bash',
              input: { command: 'npx eslint .\n--max-warnings 0' },
            },
          ],
        },
      }),
    );

    const snapshot = await collectSnapshot({
      claudeProjectsDir: root,
      now,
      includeAntigravity: false,
    });

    const session = snapshot.projects[0]!.sessions[0]!;
    expect(session.lastCommand).toBeDefined();
    expect(session.lastCommand).toHaveLength(120);
    expect(session.lastCommand).not.toContain('\n');
    expect(session.lastCommand!.startsWith('npm run vitest --reporter=verbose ')).toBe(true);

    const helper = session.helpers[0]!;
    expect(helper.lastCommand).toBe('npx eslint . --max-warnings 0');
  });

  it('keeps finished agy processes in memory for 30 minutes as status today, activity idle', async () => {
    const store = createRecentHelperStore();
    const t0 = new Date('2026-12-21T13:31:20.000Z');

    const runningExec: RunExec = async (file, args) => {
      if (file === 'ps') {
        return { stdout: '  PID COMMAND\n 5555 agy --model gemini-neon\n' };
      }
      if (file === 'lsof' && args.includes('5555')) {
        return { stdout: 'p5555\nfcwd\nn/Users/demo/Documents/projects/kaban-dikim\n' };
      }
      throw new Error('unexpected');
    };
    const emptyExec: RunExec = async (file) => {
      if (file === 'ps') return { stdout: '  PID COMMAND\n' };
      throw new Error('unexpected');
    };

    // Seen active at t0
    const snap1 = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now: t0,
      runExec: runningExec,
      includeAntigravity: true,
      recentHelpers: store,
    });
    const k1 = snap1.projects.find((p) => p.name === 'kaban-dikim')!;
    expect(k1.sessions[0]!.helpers.find((h) => h.id === 'neon-5555')?.status).toBe('active');

    // Process exits; 10 min later -> still present as status: 'today', activity: 'idle'
    const t10 = new Date(t0.getTime() + 10 * 60_000);
    const snap2 = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now: t10,
      runExec: emptyExec,
      includeAntigravity: true,
      recentHelpers: store,
    });
    const k2 = snap2.projects.find((p) => p.name === 'kaban-dikim')!;
    const finished = k2.sessions[0]!.helpers.find((h) => h.id === 'neon-5555');
    expect(finished).toMatchObject({ status: 'today', activity: 'idle', kind: 'neon' });

    // 41 min after finish (> 30 min) -> evicted
    const t41 = new Date(t10.getTime() + 31 * 60_000);
    const snap3 = await collectSnapshot({
      claudeProjectsDir: FIXTURES_DIR,
      now: t41,
      runExec: emptyExec,
      includeAntigravity: true,
      recentHelpers: store,
    });
    const k3 = snap3.projects.find((p) => p.name === 'kaban-dikim')!;
    expect(k3.sessions[0]!.helpers.find((h) => h.id === 'neon-5555')).toBeUndefined();
  });
});
