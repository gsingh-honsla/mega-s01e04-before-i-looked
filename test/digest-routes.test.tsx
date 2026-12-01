import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { RigConfig } from '../src/config.js';
import type { NightDigest } from '../src/digest/types.js';

const baseConfig: RigConfig = {
  adapter: 'shim',
  installed: '2026-10-29T14:06:00+01:00',
  beatEverySeconds: 60,
  runsDir: 'runs',
};

const tempDirs: string[] = [];

function makeTempRunsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rig-digest-routes-'));
  tempDirs.push(dir);
  return dir;
}

function configFor(runsDir: string): RigConfig {
  return { ...baseConfig, runsDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('digest routes', () => {
  it('renders runs/2026-10-28 HTML and JSON with matching jobs and order', async () => {
    const app = createApp(baseConfig);

    const htmlRes = await app.request('/digest/2026-10-28');
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();

    expect(html.toLowerCase()).not.toContain('<script');
    expect(html).toContain('digest · 2026-10-28');
    expect(html).toContain('1 bad line');
    expect(html).toContain('+01:00');

    const tableRows = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [];
    const findRow = (job: string): string | undefined =>
      tableRows.find((row) => row.includes(job));

    const digestRenderRow = findRow('digest/render');
    expect(digestRenderRow).toBeDefined();
    expect(digestRenderRow).toContain('—');

    const fixturesRow = findRow('fixtures/refresh');
    expect(fixturesRow).toBeDefined();
    expect(fixturesRow).toContain('class="warn"');

    const notesRow = findRow('notes/backup');
    expect(notesRow).toBeDefined();
    expect(notesRow).toContain('class="warn"');

    const jsonRes = await app.request('/api/digest/2026-10-28');
    expect(jsonRes.status).toBe(200);
    const json = (await jsonRes.json()) as NightDigest;

    expect(json.night).toBe('2026-10-28');
    expect(json.badLines).toBe(1);
    expect(json.counts).toEqual({ ok: 10, retry: 4, fail: 1 });
    expect(json.rows.map((r) => r.job)).toEqual([
      'digest/render',
      'fixtures/refresh',
      'lane/sync',
      'notes/backup',
      'rig/rotate-logs',
    ]);

    let lastIndex = -1;
    for (const row of json.rows) {
      const idx = html.indexOf(row.job);
      expect(idx).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }
  });

  it('links each night on the status board with its counts', async () => {
    const res = await createApp(baseConfig).request('/');
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain('href="/digest/2026-10-27"');
    expect(html).toContain('href="/digest/2026-10-28"');
    expect(html).toContain('10 ok');
    expect(html).toContain('4 retry');
    expect(html).toContain('1 fail');
  });

  it('returns 404 for missing and invalid nights', async () => {
    const dir = makeTempRunsDir();
    const app = createApp(configFor(dir));

    for (const path of [
      '/digest/2099-01-01',
      '/api/digest/2099-01-01',
      '/digest/not-a-date',
      '/api/digest/not-a-date',
    ]) {
      const res = await app.request(path);
      expect(res.status).toBe(404);
    }
  });

  it('returns 200 with empty state for an empty night file', async () => {
    const dir = makeTempRunsDir();
    writeFileSync(join(dir, '2026-10-30.jsonl'), '');
    const app = createApp(configFor(dir));

    const htmlRes = await app.request('/digest/2026-10-30');
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('nothing ran');

    const jsonRes = await app.request('/api/digest/2026-10-30');
    expect(jsonRes.status).toBe(200);
    expect(await jsonRes.json()).toEqual({
      night: '2026-10-30',
      rows: [],
      badLines: 0,
      counts: { ok: 0, retry: 0, fail: 0 },
    });
  });

  it('returns 200 and reports bad lines alongside valid rows', async () => {
    const dir = makeTempRunsDir();
    writeFileSync(
      join(dir, '2026-10-31.jsonl'),
      [
        '{"at":"2026-10-31T01:00:00+01:00","job":"alpha/job","status":"ok","owner":"rook"}',
        'not valid json',
      ].join('\n') + '\n',
    );
    const app = createApp(configFor(dir));

    const htmlRes = await app.request('/digest/2026-10-31');
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('alpha/job');
    expect(html).toContain('1 bad line');

    const jsonRes = await app.request('/api/digest/2026-10-31');
    expect(jsonRes.status).toBe(200);
    const json = (await jsonRes.json()) as NightDigest;
    expect(json.rows).toHaveLength(1);
    expect(json.badLines).toBe(1);
  });
});
