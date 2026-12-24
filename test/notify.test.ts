import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  scanAntigravityProcessesDetailed,
  type AntigravityProcess,
  type AntigravityScanResult,
  type RunExec,
} from '../src/collector/antigravity.js';
import {
  APPLESCRIPT,
  APPROVAL_REMINDER_MS,
  AGY_MIN_DURATION_MS,
  AGY_POLL_INTERVAL_MS,
  TURN_MIN_DURATION_MS,
  createMacOsSender,
  createNotifier,
  loadNotificationEnabled,
  readTranscriptInfo,
  saveNotificationEnabled,
  type NotificationPayload,
  type NotifierClock,
  type SessionEntrypoint,
} from '../src/collector/notify.js';
import { createCollectorServer } from '../src/collector/server.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atolye-notify-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

interface FakeTimer {
  id: number;
  at: number;
  intervalMs?: number;
  fn: () => void;
  cancelled: boolean;
}

class FakeClock implements NotifierClock {
  private currentMs: number;
  private nextId = 1;
  private timers = new Map<number, FakeTimer>();

  constructor(startMs = Date.parse('2026-12-24T10:00:00.000Z')) {
    this.currentMs = startMs;
  }

  now = (): number => this.currentMs;

  setTimeout = (fn: () => void, ms: number): number => {
    const id = this.nextId++;
    this.timers.set(id, { id, at: this.currentMs + ms, fn, cancelled: false });
    return id;
  };

  clearTimeout = (handle: unknown): void => {
    const timer = this.timers.get(handle as number);
    if (timer) {
      timer.cancelled = true;
      this.timers.delete(handle as number);
    }
  };

  setInterval = (fn: () => void, ms: number): number => {
    const id = this.nextId++;
    this.timers.set(id, { id, at: this.currentMs + ms, intervalMs: ms, fn, cancelled: false });
    return id;
  };

  clearInterval = (handle: unknown): void => {
    this.clearTimeout(handle);
  };

  activeTimerCount(): number {
    return this.timers.size;
  }

  async advance(ms: number): Promise<void> {
    const target = this.currentMs + ms;
    while (true) {
      let earliest: FakeTimer | undefined;
      for (const timer of this.timers.values()) {
        if (timer.cancelled) continue;
        if (timer.at <= target && (!earliest || timer.at < earliest.at)) {
          earliest = timer;
        }
      }
      if (!earliest) break;

      this.currentMs = earliest.at;
      if (earliest.intervalMs !== undefined) {
        earliest.at += earliest.intervalMs;
      } else {
        this.timers.delete(earliest.id);
      }
      earliest.fn();
      // Let microtasks queued by timer callbacks settle
      await Promise.resolve();
      await Promise.resolve();
    }
    this.currentMs = target;
  }
}

function makeAgyProc(pid: number, projectPath: string, projectName: string): AntigravityProcess {
  return {
    pid,
    projectPath,
    projectName,
    helper: {
      id: `neon-${pid}`,
      kind: 'neon',
      label: 'neon',
      status: 'active',
      activity: 'running',
      lastActivity: new Date().toISOString(),
    },
  };
}

describe('Notifier: approval & reminder rules', () => {
  it('notifies cli immediately on waiting_approval and sends one reminder after 3 minutes', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => ({ entrypoint: 'cli', title: 'Oturum başlığı' }),
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-cli',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-cli.jsonl',
      message: 'Claude needs your permission to use Bash',
    });

    expect(sent).toEqual([
      {
        title: 'atolye',
        subtitle: 'Oturum başlığı',
        body: 'Onay bekliyor',
      },
    ]);

    // Before 3 minutes: no reminder yet
    await clock.advance(APPROVAL_REMINDER_MS - 1000);
    expect(sent).toHaveLength(1);

    // At 3 minutes: one reminder
    await clock.advance(1000);
    expect(sent).toEqual([
      { title: 'atolye', subtitle: 'Oturum başlığı', body: 'Onay bekliyor' },
      { title: 'atolye', subtitle: 'Oturum başlığı', body: '3 dakikadır onay bekliyor' },
    ]);

    // Waiting another 10 minutes sends no further reminders
    await clock.advance(10 * 60 * 1000);
    expect(sent).toHaveLength(2);
  });

  it('does not notify desktop or unknown immediately, only sends 3-minute reminder', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const entrypoints: Record<string, SessionEntrypoint> = {
      '/tmp/desk.jsonl': 'claude-desktop',
      '/tmp/unk.jsonl': 'unknown',
    };
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: (p) => entrypoints[p] ?? 'unknown',
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-desk',
      cwd: '/Users/demo/projects/desk-app',
      transcript_path: '/tmp/desk.jsonl',
      message: 'Waiting for user approval',
    });
    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-unk',
      cwd: '/Users/demo/projects/unk-app',
      transcript_path: '/tmp/unk.jsonl',
      message: 'Permission required',
    });

    expect(sent).toEqual([]);

    await clock.advance(APPROVAL_REMINDER_MS);
    expect(sent).toEqual([
      { title: 'desk-app', subtitle: '', body: '3 dakikadır onay bekliyor' },
      { title: 'unk-app', subtitle: '', body: '3 dakikadır onay bekliyor' },
    ]);
  });

  it('cancels the reminder when a later hook event arrives', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'claude-desktop',
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-1',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-1.jsonl',
      message: 'Claude needs your permission',
    });

    await clock.advance(60_000);
    await notifier.handleHook({
      hook_event_name: 'PreToolUse',
      session_id: 's-1',
      tool_name: 'Bash',
    });

    await clock.advance(APPROVAL_REMINDER_MS * 2);
    expect(sent).toEqual([]);
  });

  it('does not cancel approval wait on SubagentStop', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'claude-desktop',
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-sub',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-sub.jsonl',
      message: 'Permission required',
    });

    await clock.advance(60_000);
    await notifier.handleHook({
      hook_event_name: 'SubagentStop',
      session_id: 's-sub',
      agent_id: 'agent-1',
    });

    await clock.advance(APPROVAL_REMINDER_MS - 60_000);
    expect(sent).toEqual([
      { title: 'atolye', subtitle: '', body: '3 dakikadır onay bekliyor' },
    ]);
  });

  it('does not restart wait or duplicate immediate notice on repeated Notification', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-rep',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-rep.jsonl',
      message: 'Permission required',
    });
    expect(sent).toHaveLength(1);

    // 2 minutes later, repeated approval Notification must not send another immediate or reset timer
    await clock.advance(2 * 60 * 1000);
    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-rep',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-rep.jsonl',
      message: 'Claude needs your approval',
    });
    expect(sent).toHaveLength(1);

    // 1 minute later (3 minutes from first Notification): reminder fires on original schedule
    await clock.advance(60 * 1000);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toBe('3 dakikadır onay bekliyor');
  });

  it('cancels everything for the session on SessionEnd', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
    });

    await notifier.handleHook({
      hook_event_name: 'UserPromptSubmit',
      session_id: 's-end',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-end.jsonl',
    });
    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-end',
      message: 'Permission required',
    });
    expect(sent).toHaveLength(1);

    await notifier.handleHook({
      hook_event_name: 'SessionEnd',
      session_id: 's-end',
    });

    await clock.advance(APPROVAL_REMINDER_MS + TURN_MIN_DURATION_MS);
    // Stop arriving after SessionEnd has no known prompt and should notify nothing
    await notifier.handleHook({
      hook_event_name: 'Stop',
      session_id: 's-end',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-end.jsonl',
    });
    expect(sent).toHaveLength(1);
  });
});

describe('Notifier: turn finished (Stop) rules', () => {
  it('notifies cli only when turn duration is >= 2 minutes, rounded to nearest minute', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
    });

    // Short turn: 1m59s -> no notice
    await notifier.handleHook({
      hook_event_name: 'UserPromptSubmit',
      session_id: 's-turn',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-turn.jsonl',
    });
    await clock.advance(TURN_MIN_DURATION_MS - 1000);
    await notifier.handleHook({
      hook_event_name: 'Stop',
      session_id: 's-turn',
    });
    expect(sent).toEqual([]);

    // Long turn: 12 minutes -> notifies
    await notifier.handleHook({
      hook_event_name: 'UserPromptSubmit',
      session_id: 's-turn',
    });
    await clock.advance(12 * 60 * 1000);
    await notifier.handleHook({
      hook_event_name: 'Stop',
      session_id: 's-turn',
    });
    expect(sent).toEqual([
      { title: 'atolye', subtitle: '', body: 'İşini bitirdi (12 dk)' },
    ]);

    // Second Stop without a new UserPromptSubmit -> no duplicate notice
    await clock.advance(5 * 60 * 1000);
    await notifier.handleHook({
      hook_event_name: 'Stop',
      session_id: 's-turn',
    });
    expect(sent).toHaveLength(1);
  });

  it('never notifies on Stop for desktop or unknown sessions', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: (p) => (p.includes('desk') ? 'claude-desktop' : 'unknown'),
    });

    for (const [id, file] of [
      ['s-d', '/tmp/desk.jsonl'],
      ['s-u', '/tmp/unk.jsonl'],
    ] as const) {
      await notifier.handleHook({
        hook_event_name: 'UserPromptSubmit',
        session_id: id,
        cwd: '/Users/demo/projects/atolye',
        transcript_path: file,
      });
    }
    await clock.advance(5 * 60 * 1000);
    await notifier.handleHook({ hook_event_name: 'Stop', session_id: 's-d' });
    await notifier.handleHook({ hook_event_name: 'Stop', session_id: 's-u' });

    expect(sent).toEqual([]);
  });

  it('notifies nothing on Stop after restart without a known UserPromptSubmit', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
    });

    await notifier.handleHook({
      hook_event_name: 'Stop',
      session_id: 's-restarted',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-restarted.jsonl',
    });

    expect(sent).toEqual([]);
  });

  it('ignores sessions whose cwd is rejected by isIgnoredCwd', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-ignored',
      cwd: '/Users/demo/Library/Application Support/Claude/local_1',
      transcript_path: '/tmp/s-ignored.jsonl',
      message: 'Permission required',
    });
    await clock.advance(APPROVAL_REMINDER_MS);
    expect(sent).toEqual([]);
  });
});

describe('Entrypoint reader & caching', () => {
  it('reads entrypoint and custom-title within 256 KB, caches found entrypoint, retries when missing', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'sess.jsonl');

    // Missing file -> unknown
    expect(await readTranscriptInfo(filePath)).toEqual({ entrypoint: 'unknown' });

    // File without entrypoint -> unknown
    await fs.writeFile(
      filePath,
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'secret prompt' } }) + '\n',
    );
    const info1 = await readTranscriptInfo(filePath);
    expect(info1).toEqual({ entrypoint: 'unknown' });

    // Now entrypoint & custom-title appear; prompt content is never used as title
    await fs.writeFile(
      filePath,
      [
        JSON.stringify({
          type: 'user',
          entrypoint: 'cli',
          message: { role: 'user', content: 'secret prompt text' },
        }),
        JSON.stringify({ type: 'last-prompt', lastPrompt: 'secret prompt text' }),
        JSON.stringify({ type: 'custom-title', customTitle: 'Bildirim görevi' }),
      ].join('\n') + '\n',
    );
    const info2 = await readTranscriptInfo(filePath);
    expect(info2).toEqual({ entrypoint: 'cli', title: 'Bildirim görevi' });

    // Verify caching & retry in Notifier
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    let readCalls = 0;
    let available = false;
    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => {
        readCalls++;
        return available ? 'cli' : 'unknown';
      },
    });

    // First hook: entrypoint missing -> unknown (not cached)
    await notifier.handleHook({
      hook_event_name: 'UserPromptSubmit',
      session_id: 's-cache',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: filePath,
    });
    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-cache',
      message: 'Permission required',
    });
    expect(readCalls).toBe(1);
    expect(sent).toEqual([]);

    // Cancel wait, now transcript has entrypoint -> retries and caches 'cli'
    await notifier.handleHook({ hook_event_name: 'PreToolUse', session_id: 's-cache', tool_name: 'Read' });
    available = true;
    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-cache',
      message: 'Permission required',
    });
    expect(readCalls).toBe(2);
    expect(sent).toHaveLength(1);

    // Subsequent Stop uses cached 'cli' without re-reading
    await notifier.handleHook({ hook_event_name: 'UserPromptSubmit', session_id: 's-cache' });
    await clock.advance(3 * 60 * 1000);
    await notifier.handleHook({ hook_event_name: 'Stop', session_id: 's-cache' });
    expect(readCalls).toBe(2);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toBe('İşini bitirdi (3 dk)');
  });
});

describe('Notifier: agy process polling', () => {
  it('learns on first poll, ignores < 60s, notifies >= 60s, handles failed scans and batches same-project exits', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    let nextScan: AntigravityScanResult = {
      ok: true,
      processes: [makeAgyProc(101, '/Users/demo/projects/atolye', 'atolye')],
      unverifiedPids: [],
    };

    const notifier = createNotifier({
      clock,
      send: (n) => {
        sent.push(n);
      },
      scanAgy: async () => nextScan,
    });

    // First poll: only learns pid 101, sends nothing
    await notifier.pollAgy();
    expect(sent).toEqual([]);

    // Second poll at +10s: pid 102 starts, pid 101 still running
    await clock.advance(10_000);
    nextScan = {
      ok: true,
      processes: [
        makeAgyProc(101, '/Users/demo/projects/atolye', 'atolye'),
        makeAgyProc(102, '/Users/demo/projects/short', 'short'),
      ],
      unverifiedPids: [],
    };
    await notifier.pollAgy();

    // +30s (pid 102 ran 30s < 60s): pid 102 exits -> no notice
    await clock.advance(30_000);
    nextScan = {
      ok: true,
      processes: [makeAgyProc(101, '/Users/demo/projects/atolye', 'atolye')],
      unverifiedPids: [],
    };
    await notifier.pollAgy();
    expect(sent).toEqual([]);

    // +30s (total 70s): ps fails -> pid 101 must NOT be reported as finished
    await clock.advance(30_000);
    nextScan = { ok: false, processes: [], unverifiedPids: [] };
    await notifier.pollAgy();
    expect(sent).toEqual([]);

    // +5s: lsof fails for pid 101 -> unverifiedPids includes 101 -> still NOT finished
    await clock.advance(5_000);
    nextScan = { ok: true, processes: [], unverifiedPids: [101] };
    await notifier.pollAgy();
    expect(sent).toEqual([]);

    // +165s (total 240s = 4 min): pid 101 truly gone -> notifies 4 dk
    await clock.advance(165_000);
    nextScan = { ok: true, processes: [], unverifiedPids: [] };
    await notifier.pollAgy();
    expect(sent).toEqual([
      { title: 'atolye', subtitle: '', body: 'Neon işini bitirdi (4 dk)' },
    ]);

    // Two processes in the same project start and finish together -> one notice
    nextScan = {
      ok: true,
      processes: [
        makeAgyProc(201, '/Users/demo/projects/multi', 'multi'),
        makeAgyProc(202, '/Users/demo/projects/multi', 'multi'),
      ],
      unverifiedPids: [],
    };
    await notifier.pollAgy();
    await clock.advance(AGY_MIN_DURATION_MS + 5_000);
    nextScan = { ok: true, processes: [], unverifiedPids: [] };
    await notifier.pollAgy();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({
      title: 'multi',
      subtitle: '',
      body: '2 Neon işini bitirdi',
    });
  });

  it('distinguishes ps failure and lsof failure in scanAntigravityProcessesDetailed', async () => {
    const psFailExec: RunExec = async (file) => {
      if (file === 'ps') throw new Error('ps failed');
      return { stdout: '' };
    };
    const psFailRes = await scanAntigravityProcessesDetailed({ runExec: psFailExec });
    expect(psFailRes).toEqual({ ok: false, processes: [], unverifiedPids: [] });

    const lsofFailExec: RunExec = async (file, args) => {
      if (file === 'ps') {
        return {
          stdout: [
            '501 agy --model neon',
            '502 /usr/local/bin/agy run',
          ].join('\n'),
        };
      }
      if (file === 'lsof' && args.includes('501')) {
        throw new Error('lsof failed for 501');
      }
      return { stdout: 'p502\nfcwd\nn/Users/demo/projects/atolye\n' };
    };
    const lsofFailRes = await scanAntigravityProcessesDetailed({ runExec: lsofFailExec });
    expect(lsofFailRes.ok).toBe(true);
    expect(lsofFailRes.unverifiedPids).toEqual([501]);
    expect(lsofFailRes.processes).toHaveLength(1);
    expect(lsofFailRes.processes[0]!.pid).toBe(502);
  });

  it('runs its own 5s poll via start() and cleans up timers on stop()', async () => {
    const clock = new FakeClock();
    let polls = 0;
    const notifier = createNotifier({
      clock,
      send: () => {},
      scanAgy: async () => {
        polls++;
        return { ok: true, processes: [], unverifiedPids: [] };
      },
    });

    notifier.start();
    await Promise.resolve();
    expect(polls).toBe(1);
    expect(clock.activeTimerCount()).toBe(1);

    await clock.advance(AGY_POLL_INTERVAL_MS * 2);
    expect(polls).toBe(3);

    notifier.stop();
    expect(clock.activeTimerCount()).toBe(0);
    await clock.advance(AGY_POLL_INTERVAL_MS * 2);
    expect(polls).toBe(3);
  });
});

describe('Off/on toggle, special characters, and settings file', () => {
  it('sends nothing when off and does not replay old notices when turned back on', async () => {
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      enabled: false,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-off',
      cwd: '/Users/demo/projects/atolye',
      transcript_path: '/tmp/s-off.jsonl',
      message: 'Permission required',
    });
    await clock.advance(APPROVAL_REMINDER_MS);
    expect(sent).toEqual([]);

    // Turning back on must not replay the missed immediate or reminder notice
    await notifier.setEnabled(true);
    await clock.advance(60_000);
    expect(sent).toEqual([]);
  });

  it('passes project names with quotes and backslashes unchanged to sender and osascript argv', async () => {
    const clock = new FakeClock();
    const execCalls: Array<{ file: string; args: string[] }> = [];
    const macSender = createMacOsSender({
      platform: 'darwin',
      execFile: (file, args, _opts, cb) => {
        execCalls.push({ file, args });
        cb(null);
      },
    });

    const trickyName = `proj "quoted" \\ 'single'`;
    const notifier = createNotifier({
      clock,
      send: macSender,
      readEntrypoint: () => ({ entrypoint: 'cli', title: `Sub "title" \\ test` }),
    });

    await notifier.handleHook({
      hook_event_name: 'Notification',
      session_id: 's-quote',
      cwd: `/Users/demo/projects/${trickyName}`,
      transcript_path: '/tmp/s-quote.jsonl',
      message: 'Permission required',
    });

    expect(execCalls).toHaveLength(1);
    expect(execCalls[0]!.file).toBe('osascript');
    expect(execCalls[0]!.args).toEqual([
      '-e',
      APPLESCRIPT,
      trickyName,
      `Sub "title" \\ test`,
      'Onay bekliyor',
    ]);

    // Non-macOS platform is ignored silently
    const linuxCalls: unknown[] = [];
    const linuxSender = createMacOsSender({
      platform: 'linux',
      execFile: (file, args, _opts, cb) => {
        linuxCalls.push({ file, args });
        cb(null);
      },
    });
    linuxSender({ title: trickyName, subtitle: '', body: 'Onay bekliyor' });
    expect(linuxCalls).toEqual([]);
  });

  it('defaults to on when settings file is missing or broken, and persists changes', async () => {
    const dir = await makeTempDir();
    const settingsPath = path.join(dir, '.atolye', 'settings.json');

    // Missing file -> on
    expect(loadNotificationEnabled(settingsPath)).toBe(true);

    // Broken JSON -> on
    await fs.mkdir(path.dirname(settingsPath), { recursive: true });
    await fs.writeFile(settingsPath, '{not valid json', 'utf8');
    expect(loadNotificationEnabled(settingsPath)).toBe(true);

    // Non-boolean value -> on
    await fs.writeFile(settingsPath, JSON.stringify({ notifications: { enabled: 'no' } }), 'utf8');
    expect(loadNotificationEnabled(settingsPath)).toBe(true);

    // Save false -> reloads false
    await saveNotificationEnabled(settingsPath, false);
    expect(loadNotificationEnabled(settingsPath)).toBe(false);

    // Save true -> reloads true
    await saveNotificationEnabled(settingsPath, true);
    expect(loadNotificationEnabled(settingsPath)).toBe(true);
  });
});

describe('HTTP /api/notifications endpoint and server integration', () => {
  it('supports GET/POST, enforces Origin, Content-Type and body validation, and stops notifier on close', async () => {
    const dir = await makeTempDir();
    const settingsPath = path.join(dir, '.atolye', 'settings.json');
    const clock = new FakeClock();
    const sent: NotificationPayload[] = [];
    const notifier = createNotifier({
      clock,
      settingsPath,
      send: (n) => {
        sent.push(n);
      },
      readEntrypoint: () => 'cli',
      scanAgy: async () => ({ ok: true, processes: [], unverifiedPids: [] }),
    });
    notifier.start();

    const server = createCollectorServer({
      claudeProjectsDir: dir,
      includeAntigravity: false,
      notifier,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // GET default enabled: true
      const get1 = await fetch(`${baseUrl}/api/notifications`);
      expect(get1.status).toBe(200);
      expect(await get1.json()).toEqual({ enabled: true });

      // POST without application/json -> 403
      const badCt = await fetch(`${baseUrl}/api/notifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(badCt.status).toBe(403);

      // POST with disallowed Origin -> 403
      const badOrigin = await fetch(`${baseUrl}/api/notifications`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ enabled: false }),
      });
      expect(badOrigin.status).toBe(403);

      // POST with bad body shapes -> 400
      for (const body of ['not-json', '{}', '{"enabled":"false"}', '{"enabled":false,"x":1}', '[]']) {
        const badBody = await fetch(`${baseUrl}/api/notifications`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'http://127.0.0.1:5173',
          },
          body,
        });
        expect(badBody.status).toBe(400);
      }

      // POST with allowed localhost Origin -> 200 and persists
      const postOff = await fetch(`${baseUrl}/api/notifications`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Origin: 'http://localhost:5173',
        },
        body: JSON.stringify({ enabled: false }),
      });
      expect(postOff.status).toBe(200);
      expect(await postOff.json()).toEqual({ enabled: false });
      expect(loadNotificationEnabled(settingsPath)).toBe(false);

      // POST with 127.0.0.1:5173 Origin -> 200
      const postOn = await fetch(`${baseUrl}/api/notifications`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://127.0.0.1:5173',
        },
        body: JSON.stringify({ enabled: true }),
      });
      expect(postOn.status).toBe(200);
      expect(await postOn.json()).toEqual({ enabled: true });

      // POST /api/hook triggers notifier after 204
      const hookRes = await fetch(`${baseUrl}/api/hook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hook_event_name: 'Notification',
          session_id: 's-http',
          cwd: '/Users/demo/projects/atolye',
          transcript_path: '/tmp/s-http.jsonl',
          message: 'Permission required',
        }),
      });
      expect(hookRes.status).toBe(204);
      // Wait for async handleHook microtasks
      await new Promise((r) => setTimeout(r, 10));
      expect(sent).toEqual([
        { title: 'atolye', subtitle: '', body: 'Onay bekliyor' },
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Closing the server stops all notifier timers (agy poll + approval reminder)
    expect(clock.activeTimerCount()).toBe(0);
  });
});
