import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCollectorServer } from '../src/collector/server.js';
import { resolveStaticPath } from '../src/collector/static.js';

describe('built page served by the collector (Mac app)', () => {
  let dir: string;
  let server: ReturnType<typeof createCollectorServer> | undefined;

  async function start(webDir?: string): Promise<string> {
    server = createCollectorServer({
      claudeProjectsDir: path.join(dir, 'none'),
      includeAntigravity: false,
      webDir,
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atolye-static-'));
    await fs.mkdir(path.join(dir, 'web', 'assets'), { recursive: true });
    await fs.writeFile(path.join(dir, 'web', 'index.html'), '<title>Atölye</title>');
    await fs.writeFile(path.join(dir, 'web', 'assets', 'a.js'), 'export {}');
    await fs.writeFile(path.join(dir, 'secret.txt'), 'secret');
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('serves files with their type and keeps the API on the same port', async () => {
    const base = await start(path.join(dir, 'web'));
    const page = await fetch(`${base}/?demo=1`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('Atölye');
    const js = await fetch(`${base}/assets/a.js`);
    expect(js.headers.get('content-type')).toContain('text/javascript');
    expect((await fetch(`${base}/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/api/unknown`)).status).toBe(404);
    expect((await fetch(`${base}/api/state`)).status).toBe(200);
  });

  it('serves no page without a web folder', async () => {
    const base = await start();
    expect((await fetch(`${base}/`)).status).toBe(404);
  });

  it('never resolves outside the web folder', () => {
    const web = path.join(dir, 'web');
    expect(resolveStaticPath(web, '/')).toBe(path.join(web, 'index.html'));
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/%', '/a%00.js']) {
      expect(resolveStaticPath(web, p)).toBeNull();
    }
    expect(resolveStaticPath(web, '/../web-other/x')).toBeNull();
  });
});
