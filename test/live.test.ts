import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { collectSnapshot } from '../src/collector/snapshot.js';
import { createLiveStore, LIVE_TTL_MS, mapLiveEventToState } from '../src/collector/live.js';
import { createCollectorServer } from '../src/collector/server.js';
import type { WorkshopSnapshot } from '../src/shared/types.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atolye-live-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('live hook event mappings', () => {
  it('maps PreToolUse using the same tool-to-activity mapping with status active', () => {
    expect(mapLiveEventToState({ event: 'PreToolUse', tool: 'Read' })).toEqual({
      status: 'active',
      activity: 'reading',
    });
    expect(mapLiveEventToState({ event: 'PreToolUse', tool: 'Grep' })).toEqual({
      status: 'active',
      activity: 'reading',
    });
    expect(mapLiveEventToState({ event: 'PreToolUse', tool: 'Edit' })).toEqual({
      status: 'active',
      activity: 'writing',
    });
    expect(mapLiveEventToState({ event: 'PreToolUse', tool: 'Bash' })).toEqual({
      status: 'active',
      activity: 'running',
    });
    expect(mapLiveEventToState({ event: 'PreToolUse', tool: 'Agent' })).toEqual({
      status: 'active',
      activity: 'delegating',
    });
    expect(mapLiveEventToState({ event: 'PreToolUse', tool: 'CustomTool' })).toEqual({
      status: 'active',
      activity: 'thinking',
    });
  });

  it('maps PostToolUse, UserPromptSubmit, Stop, SessionStart, and SessionEnd', () => {
    expect(mapLiveEventToState({ event: 'PostToolUse', tool: 'Bash' })).toEqual({
      status: 'active',
      activity: 'thinking',
    });
    expect(mapLiveEventToState({ event: 'UserPromptSubmit' })).toEqual({
      status: 'active',
      activity: 'thinking',
    });
    expect(mapLiveEventToState({ event: 'Stop' })).toEqual({
      status: 'active',
      activity: 'waiting_user',
    });
    expect(mapLiveEventToState({ event: 'SessionStart' })).toEqual({
      status: 'active',
      activity: 'idle',
    });
    expect(mapLiveEventToState({ event: 'SessionEnd' })).toEqual({
      status: 'today',
      activity: 'idle',
    });
  });

  it('maps Notification to waiting_approval on permission/approval/needs your, else waiting_user', () => {
    expect(
      mapLiveEventToState({
        event: 'Notification',
        message: 'Claude needs your permission to use Bash',
      }),
    ).toEqual({ status: 'active', activity: 'waiting_approval' });

    expect(
      mapLiveEventToState({
        event: 'Notification',
        message: 'Waiting for user approval',
      }),
    ).toEqual({ status: 'active', activity: 'waiting_approval' });

    expect(
      mapLiveEventToState({
        event: 'Notification',
        message: 'Claude NEEDS YOUR attention',
      }),
    ).toEqual({ status: 'active', activity: 'waiting_approval' });

    expect(
      mapLiveEventToState({
        event: 'Notification',
        message: 'Session is idle',
      }),
    ).toEqual({ status: 'active', activity: 'waiting_user' });

    expect(mapLiveEventToState({ event: 'Notification' })).toEqual({
      status: 'active',
      activity: 'waiting_user',
    });
  });

  it('marks subagent helper finished on SubagentStop', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'proj');
    const subDir = path.join(projDir, 'sess-1', 'subagents');
    await fs.mkdir(subDir, { recursive: true });

    await fs.writeFile(
      path.join(projDir, 'sess-1.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/loom',
        timestamp: '2026-12-21T15:00:00.000Z',
        message: { content: [{ type: 'tool_use', name: 'Agent' }] },
      }),
    );

    await fs.writeFile(
      path.join(subDir, 'agent-sub1.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-21T15:00:05.000Z',
        message: { content: [{ type: 'tool_use', name: 'Read' }] },
      }),
    );
    await fs.writeFile(
      path.join(subDir, 'agent-sub2.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-21T15:00:05.000Z',
        message: { content: [{ type: 'tool_use', name: 'Edit' }] },
      }),
    );

    const store = createLiveStore();
    // Stop only sub1 when agent_id is provided
    store.recordHook(
      {
        hook_event_name: 'SubagentStop',
        session_id: 'sess-1',
        agent_id: 'agent-sub1',
        cwd: '/Users/demo/projects/loom',
      },
      Date.parse('2026-12-21T15:00:10.000Z'),
    );

    const snap1 = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date('2026-12-21T15:00:12.000Z'),
      includeAntigravity: false,
      liveStore: store,
    });
    const helpers1 = snap1.projects[0]!.sessions[0]!.helpers;
    expect(helpers1.find((h) => h.id === 'agent-sub1')?.activity).toBe('idle');
    expect(helpers1.find((h) => h.id === 'agent-sub2')?.activity).toBe('writing');

    // Stop without agent_id marks remaining active subagent helpers finished
    store.recordHook(
      {
        hook_event_name: 'SubagentStop',
        session_id: 'sess-1',
        cwd: '/Users/demo/projects/loom',
      },
      Date.parse('2026-12-21T15:00:15.000Z'),
    );

    const snap2 = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date('2026-12-21T15:00:16.000Z'),
      includeAntigravity: false,
      liveStore: store,
    });
    const helpers2 = snap2.projects[0]!.sessions[0]!.helpers;
    expect(helpers2.find((h) => h.id === 'agent-sub1')?.activity).toBe('idle');
    expect(helpers2.find((h) => h.id === 'agent-sub2')?.activity).toBe('idle');
  });
});

describe('live-over-file precedence and expiry', () => {
  it('lets a newer live entry override file data, and lets newer file data win over older live entry', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'proj');
    await fs.mkdir(projDir, { recursive: true });

    await fs.writeFile(
      path.join(projDir, 'sess-a.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/atolye',
        timestamp: '2026-12-21T15:00:10.000Z',
        message: { content: [{ type: 'tool_use', name: 'Read' }] },
      }),
    );

    const store = createLiveStore();

    // Older live entry (15:00:05 < file 15:00:10): file wins
    store.recordHook(
      {
        hook_event_name: 'PreToolUse',
        session_id: 'sess-a',
        tool_name: 'Bash',
        cwd: '/Users/demo/projects/atolye',
      },
      Date.parse('2026-12-21T15:00:05.000Z'),
    );

    const fileWinsSnap = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date('2026-12-21T15:00:12.000Z'),
      includeAntigravity: false,
      liveStore: store,
    });
    const sessFileWins = fileWinsSnap.projects[0]!.sessions[0]!;
    expect(sessFileWins.activity).toBe('reading');
    expect(sessFileWins.lastTool).toBe('Read');

    // Newer live entry (15:00:15 > file 15:00:10): live wins immediately
    store.recordHook(
      {
        hook_event_name: 'Notification',
        session_id: 'sess-a',
        message: 'Permission required to run Bash',
        unknown_extra_field: { nested: true },
      },
      Date.parse('2026-12-21T15:00:15.000Z'),
    );

    const liveWinsSnap = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date('2026-12-21T15:00:16.000Z'),
      includeAntigravity: false,
      liveStore: store,
    });
    const sessLiveWins = liveWinsSnap.projects[0]!.sessions[0]!;
    expect(sessLiveWins.status).toBe('active');
    expect(sessLiveWins.activity).toBe('waiting_approval');
    expect(sessLiveWins.lastActivity).toBe('2026-12-21T15:00:15.000Z');

    // SessionEnd transitions both session and project to status today, activity idle
    store.recordHook(
      {
        hook_event_name: 'SessionEnd',
        session_id: 'sess-a',
      },
      Date.parse('2026-12-21T15:00:20.000Z'),
    );

    const endedSnap = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date('2026-12-21T15:00:21.000Z'),
      includeAntigravity: false,
      liveStore: store,
    });
    expect(endedSnap.projects[0]!.status).toBe('today');
    expect(endedSnap.projects[0]!.sessions[0]!.status).toBe('today');
    expect(endedSnap.projects[0]!.sessions[0]!.activity).toBe('idle');
  });

  it('ignores live entries older than 10 minutes', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'proj');
    await fs.mkdir(projDir, { recursive: true });

    const fileTs = Date.parse('2026-12-21T15:00:00.000Z');
    await fs.writeFile(
      path.join(projDir, 'sess-exp.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/atolye',
        timestamp: new Date(fileTs).toISOString(),
        message: { content: [{ type: 'text', text: 'ready' }] },
      }),
    );

    const store = createLiveStore();
    const hookAt = fileTs + 10_000;
    store.recordHook(
      {
        hook_event_name: 'PreToolUse',
        session_id: 'sess-exp',
        tool_name: 'Edit',
        cwd: '/Users/demo/projects/atolye',
      },
      hookAt,
    );

    // At 9m59s after hook: still valid
    const beforeExpiry = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date(hookAt + LIVE_TTL_MS - 1000),
      includeAntigravity: false,
      liveStore: store,
    });
    expect(beforeExpiry.projects[0]!.sessions[0]!.status).toBe('active');
    expect(beforeExpiry.projects[0]!.sessions[0]!.activity).toBe('writing');

    // At 10m01s after hook: expired, falls back to file data (today / waiting_user)
    const afterExpiry = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date(hookAt + LIVE_TTL_MS + 1000),
      includeAntigravity: false,
      liveStore: store,
    });
    expect(afterExpiry.projects[0]!.sessions[0]!.status).toBe('today');
    expect(afterExpiry.projects[0]!.sessions[0]!.activity).toBe('waiting_user');
  });
});

describe('hook-only sessions', () => {
  it('shows sessions known only from hooks using worktree and naming rules', async () => {
    const emptyRoot = await makeTempDir();
    const store = createLiveStore();
    const t0 = Date.parse('2026-12-21T16:00:00.000Z');

    // Hook-only session in a worktree
    store.recordHook(
      {
        hook_event_name: 'SessionStart',
        session_id: 'hook-wt-1',
        cwd: '/Users/demo/work/team-a/service/.claude/worktrees/feat-hooks',
      },
      t0,
    );
    // Subsequent event without cwd should preserve cwd
    store.recordHook(
      {
        hook_event_name: 'PreToolUse',
        session_id: 'hook-wt-1',
        tool_name: 'Write',
      },
      t0 + 2000,
    );

    // Second hook-only session in same-named project under different parent to test displayName
    store.recordHook(
      {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'hook-other-1',
        cwd: '/Users/demo/work/team-b/service',
      },
      t0 + 3000,
    );

    // Ignored Claude desktop path should not appear
    store.recordHook(
      {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'hook-ignored',
        cwd: '/Users/demo/Library/Application Support/Claude/local_1',
      },
      t0 + 4000,
    );

    const snapshot = await collectSnapshot({
      claudeProjectsDir: emptyRoot,
      now: new Date(t0 + 5000),
      includeAntigravity: false,
      liveStore: store,
    });

    expect(snapshot.projects).toHaveLength(2);
    const teamA = snapshot.projects.find((p) => p.path === '/Users/demo/work/team-a/service')!;
    const teamB = snapshot.projects.find((p) => p.path === '/Users/demo/work/team-b/service')!;

    expect(teamA.name).toBe('service');
    expect(teamA.displayName).toBe('team-a/service');
    expect(teamA.status).toBe('active');
    expect(teamA.sessions).toHaveLength(1);
    expect(teamA.sessions[0]).toMatchObject({
      id: 'hook-wt-1',
      worktree: 'feat-hooks',
      status: 'active',
      activity: 'writing',
      lastTool: 'Write',
    });

    expect(teamB.name).toBe('service');
    expect(teamB.displayName).toBe('team-b/service');
    expect(teamB.sessions[0]).toMatchObject({
      id: 'hook-other-1',
      status: 'active',
      activity: 'thinking',
    });
  });
});

describe('POST /api/hook and immediate SSE push', () => {
  it('accepts valid JSON with 204, rejects invalid/oversized payloads, and pushes SSE immediately', async () => {
    const emptyRoot = await makeTempDir();
    const fixedNow = new Date('2026-12-21T17:00:00.000Z');
    const server = createCollectorServer({
      claudeProjectsDir: emptyRoot,
      now: fixedNow,
      includeAntigravity: false,
      pollIntervalMs: 60_000,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Invalid JSON -> 400
      const badRes = await fetch(`${baseUrl}/api/hook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not-json',
      });
      expect(badRes.status).toBe(400);

      // Oversized body (> 64 KB) -> 413
      const bigRes = await fetch(`${baseUrl}/api/hook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          hook_event_name: 'PreToolUse',
          session_id: 'big',
          padding: 'x'.repeat(70 * 1024),
        }),
      });
      expect(bigRes.status).toBe(413);

      // Connect an SSE client and wait for initial snapshot + immediate push on hook
      const sseSnapshots: WorkshopSnapshot[] = [];
      let resolveInitial!: () => void;
      let resolveLivePush!: () => void;
      const gotInitial = new Promise<void>((r) => {
        resolveInitial = r;
      });
      const gotLivePush = new Promise<void>((r) => {
        resolveLivePush = r;
      });

      const sseReq = http.get(`${baseUrl}/api/stream`, (res) => {
        let buffer = '';
        res.on('data', (chunk: Buffer) => {
          buffer += chunk.toString('utf8');
          let idx;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            if (frame.startsWith('data: ')) {
              const snap = JSON.parse(frame.slice(6)) as WorkshopSnapshot;
              sseSnapshots.push(snap);
              if (sseSnapshots.length === 1) resolveInitial();
              if (sseSnapshots.length === 2) resolveLivePush();
            }
          }
        });
      });

      await gotInitial;
      expect(sseSnapshots[0]!.projects).toEqual([]);

      const startMs = Date.now();
      const hookRes = await fetch(`${baseUrl}/api/hook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          hook_event_name: 'PreToolUse',
          session_id: 'live-sse-1',
          cwd: '/Users/demo/projects/atolye',
          tool_name: 'Bash',
          transcript_path: '/tmp/live-sse-1.jsonl',
          extra_unknown: 123,
        }),
      });
      expect(hookRes.status).toBe(204);

      await gotLivePush;
      const elapsedMs = Date.now() - startMs;
      expect(elapsedMs).toBeLessThan(2000);

      const pushed = sseSnapshots[1]!;
      expect(pushed.projects).toHaveLength(1);
      expect(pushed.projects[0]!.name).toBe('atolye');
      expect(pushed.projects[0]!.sessions[0]).toMatchObject({
        id: 'live-sse-1',
        status: 'active',
        activity: 'running',
        lastTool: 'Bash',
      });

      sseReq.destroy();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('records lastCommand from PreToolUse Bash hook (single line, max 120 chars) and overrides log value', async () => {
    const root = await makeTempDir();
    const projDir = path.join(root, 'proj');
    await fs.mkdir(projDir, { recursive: true });

    await fs.writeFile(
      path.join(projDir, 'sess-bash.jsonl'),
      JSON.stringify({
        type: 'assistant',
        cwd: '/Users/demo/projects/atolye',
        timestamp: '2026-12-22T12:00:00.000Z',
        message: {
          content: [
            {
              type: 'tool_use',
              name: 'Bash',
              input: { command: 'ls -la' },
            },
          ],
        },
      }),
    );

    const store = createLiveStore();
    const longHookCmd = `git commit\n-m "${'a'.repeat(140)}"`;
    store.recordHook(
      {
        hook_event_name: 'PreToolUse',
        session_id: 'sess-bash',
        cwd: '/Users/demo/projects/atolye',
        tool_name: 'Bash',
        tool_input: { command: longHookCmd },
      },
      Date.parse('2026-12-22T12:00:05.000Z'),
    );

    const snap = await collectSnapshot({
      claudeProjectsDir: root,
      now: new Date('2026-12-22T12:00:06.000Z'),
      includeAntigravity: false,
      liveStore: store,
    });

    const session = snap.projects[0]!.sessions[0]!;
    expect(session.activity).toBe('running');
    expect(session.lastTool).toBe('Bash');
    expect(session.lastCommand).toBeDefined();
    expect(session.lastCommand).toHaveLength(120);
    expect(session.lastCommand).not.toContain('\n');
    expect(session.lastCommand!.startsWith('git commit -m "')).toBe(true);
  });
});
