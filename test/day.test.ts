import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  countNeonRuns,
  DayLedger,
  dayRange,
  ledgerDate,
  parseCommits,
  workMinutes,
} from '../src/collector/day.js';
import { createCollectorServer } from '../src/collector/server.js';
import type { DayProject } from '../src/shared/types.js';
import { formatDuration, projectFacts, shiftDate } from '../src/web/ledger.js';

const texts = (command: string): string[] => parseCommits(command).map((c) => c.text);

describe('reading commands', () => {
  it('finds the first line of commit messages in the usual forms', () => {
    expect(texts('git add -A && git commit -qm "Görev 1: tavan\n\nCo-Authored-By: x"; git log')).toEqual(['Görev 1: tavan']);
    expect(texts("git commit -m 'tek tırnak'")).toEqual(['tek tırnak']);
    expect(texts('git commit --only a.ts -q -m "yalnız a"')).toEqual(['yalnız a']);
    expect(texts('git commit --message="uzun ad"')).toEqual(['uzun ad']);
    expect(texts('git commit -m "a \\"b\\" c"')).toEqual(['a "b" c']);
    expect(texts('git commit -m "$(cat <<\'EOF\'\nbaşlık\n\ngövde\nEOF\n)"')).toEqual(['başlık']);
    expect(texts("git commit -q -F - <<'EOF'\nfeat: dosyadan\nEOF")).toEqual(['feat: dosyadan']);
    expect(texts('git commit -m "bir" && git commit -am "iki"')).toEqual(['bir', 'iki']);
    expect(texts(`git commit -m "${'kelime '.repeat(40)}"`)[0]).toMatch(/kelime…$/);
    expect(texts('git commit -m "$MSG"')).toEqual(['adı okunamayan commit']);
  });

  it('keeps the folder of git -C', () => {
    expect(parseCommits('git -C ~/Notlar commit -qm "not"')).toEqual([{ text: 'not', dir: path.join(os.homedir(), 'Notlar') }]);
  });

  it('is not fooled by text that only mentions a commit', () => {
    expect(texts('git commit --amend --no-edit')).toEqual([]);
    expect(texts('grep "git commit -m \'x\'" notes.md')).toEqual([]);
    expect(texts("cat > a.sh <<'E'\ngit commit -m 'yazı'\nE\nls")).toEqual([]);
    expect(texts('git log --grep commit -m 1')).toEqual([]);
  });

  it('counts Neon runs, not mentions or other agy commands', () => {
    expect(countNeonRuns('scripts/neon.sh .agents/tasks/021')).toBe(1);
    expect(countNeonRuns('cd /x && MODEL=y sh scripts/neon.sh "$T"')).toBe(1);
    expect(countNeonRuns('agy -p "yap" --model m')).toBe(1);
    expect(countNeonRuns('agy --model m --print "a" & agy -p "b"')).toBe(2);
    expect(countNeonRuns('agy usage 2>&1 | grep Gemini; cat scripts/neon.sh')).toBe(0);
    expect(countNeonRuns("cat > n.sh <<'E'\nagy -p x\nE")).toBe(0);
  });
});

describe('days', () => {
  it('run from 05:00 to 05:00, so late night work stays with its evening', () => {
    expect(ledgerDate(new Date(2026, 11, 24, 3, 30))).toBe('2026-12-23');
    expect(ledgerDate(new Date(2026, 0, 1, 0, 10))).toBe('2025-12-31');
    expect(ledgerDate(new Date(2026, 11, 24, 5, 0))).toBe('2026-12-24');
    const range = dayRange('2026-12-23')!;
    expect(range.startMs).toBe(new Date(2026, 11, 23, 5).getTime());
    expect(range.endMs).toBe(new Date(2026, 11, 24, 5).getTime());
    for (const bad of ['2026-02-30', '2026-1-1', 'x', '']) expect(dayRange(bad)).toBeNull();
  });

  it('bridges short pauses and leaves long ones out', () => {
    const m = 60_000;
    expect(workMinutes([])).toBe(0);
    expect(workMinutes([5])).toBe(1);
    expect(workMinutes([20 * m, 0, 10 * m, 90 * m, 95 * m])).toBe(25);
  });
});

describe('DayLedger', () => {
  let root: string;
  let file: string;
  const at = (h: number, min = 0, day = 23): string => new Date(2026, 11, day, h, min).toISOString();
  const now = new Date(2026, 11, 23, 20);
  let n = 0;

  const user = (time: string, extra: object = {}): string =>
    JSON.stringify({ type: 'user', uuid: `u${n++}`, timestamp: time, cwd: '/w/kaban', message: { content: 'yap' }, ...extra });
  const bash = (time: string, id: string, command: string): string =>
    JSON.stringify({
      type: 'assistant', uuid: `u${n++}`, timestamp: time, cwd: '/w/kaban',
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
    });
  const result = (time: string, id: string, isError = false): string =>
    user(time, { message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } });

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'atolye-day-'));
    await fs.mkdir(path.join(root, 'p'));
    file = path.join(root, 'p', 's1.jsonl');
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('sums up one day and leaves other days, copies and failed commands out', async () => {
    await fs.writeFile(file, [
      user(at(15)), // out of order on purpose
      user(at(4)), // still the day before
      user(at(10), { origin: { kind: 'human' } }),
      user(at(10, 1), { origin: { kind: 'task-notification' } }),
      user(at(10, 2), { isMeta: true }),
      user(at(10, 3), { forkedFrom: { sessionId: 'x' } }),
      bash(at(10, 5), 'c1', 'git commit -m "olmadı"'),
      result(at(10, 6), 'c1', true),
      bash(at(10, 7), 'c2', 'git commit -m "yaka dikildi"'),
      result(at(10, 8), 'c2'),
      bash(at(10, 9), 'c3', 'git -C /w/defter commit -m "not"'),
      bash(at(10, 10), 'n1', 'agy -p "dik"'),
      user(at(2, 0, 24)), // after midnight, same ledger day
    ].join('\n') + '\n');
    const s = await new DayLedger(root).summarize(dayRange('2026-12-23')!, now);
    expect(s.totals).toMatchObject({ projects: 2, sessions: 1, commits: 2, neonRuns: 1, helpers: 0, minutes: 10 });
    const kaban = s.projects.find((p) => p.name === 'kaban')!;
    expect(kaban.commits.map((c) => c.text)).toEqual(['yaka dikildi']);
    expect(kaban.sessions[0]).toMatchObject({ prompts: 3 });
    expect(s.projects.find((p) => p.name === 'defter')!.commits).toHaveLength(1);
    expect(s.isToday).toBe(true);
  });

  it('picks up only new lines on the next call, also a line that was half written', async () => {
    const ledger = new DayLedger(root);
    const range = dayRange('2026-12-23')!;
    const line = bash(at(11), 'c1', 'git commit -m "yarım"');
    await fs.writeFile(file, `${user(at(10))}\n${line.slice(0, 40)}`);
    expect((await ledger.summarize(range, now)).totals.commits).toBe(0);
    await fs.appendFile(file, `${line.slice(40)}\n`);
    const [a, b] = await Promise.all([ledger.summarize(range, now), ledger.summarize(range, now)]);
    expect(a.totals.commits).toBe(1);
    expect(b).toEqual(a);
    expect(a.projects[0]!.sessions[0]!.prompts).toBe(1);
  });

  it('answers on /api/day and refuses bad or future dates', async () => {
    await fs.writeFile(file, `${user(at(10))}\n`);
    const server = createCollectorServer({ claudeProjectsDir: root, includeAntigravity: false, now });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/day`;
    try {
      expect(((await (await fetch(url)).json()) as { date: string }).date).toBe('2026-12-23');
      expect((await fetch(`${url}?date=2026-12-24`)).status).toBe(400);
      expect((await fetch(`${url}?date=dün`)).status).toBe(400);
      expect(await (await fetch(`${url}?date=2026-12-22`)).json()).toMatchObject({ isToday: false, projects: [] });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('ledger page texts', () => {
  it('writes durations, dates and facts', () => {
    expect([5, 60, 135].map(formatDuration)).toEqual(['5 dk', '1 sa', '2 sa 15 dk']);
    expect(shiftDate('2026-01-01', -1)).toBe('2025-12-31');
    const p: DayProject = { name: 'a', path: '/a', minutes: 70, neonRuns: 2, helpers: 0, commits: [], sessions: [] };
    expect(projectFacts(p)).toBe('1 sa 10 dk · 0 oturum · 2 Neon işi');
  });
});
