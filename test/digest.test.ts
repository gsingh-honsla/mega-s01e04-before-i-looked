import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readNight, type ReadNight } from '../src/digest/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rig-digest-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('readNight', () => {
  it('aggregates runs/2026-10-28.jsonl into sorted job rows and preserves offsets', () => {
    const reader: ReadNight = readNight;
    const digest = reader('runs', '2026-10-28');

    expect(digest).not.toBeNull();
    expect(digest?.night).toBe('2026-10-28');
    expect(digest?.badLines).toBe(1);
    expect(digest?.counts).toEqual({ ok: 10, retry: 4, fail: 1 });
    expect(digest?.rows.map((row) => row.job)).toEqual([
      'digest/render',
      'fixtures/refresh',
      'lane/sync',
      'notes/backup',
      'rig/rotate-logs',
    ]);

    const byJob = new Map(digest?.rows.map((row) => [row.job, row]));

    expect(byJob.get('digest/render')).toEqual({
      job: 'digest/render',
      owner: null,
      runs: 1,
      retries: 0,
      lastStatus: 'ok',
      lastError: null,
      firstAt: '2026-10-29T05:41:09+01:00',
      lastAt: '2026-10-29T05:41:09+01:00',
    });

    expect(byJob.get('fixtures/refresh')).toEqual({
      job: 'fixtures/refresh',
      owner: 'rook',
      runs: 4,
      retries: 3,
      lastStatus: 'ok',
      lastError: 'upstream 503',
      firstAt: '2026-10-29T01:30:00+01:00',
      lastAt: '2026-10-29T01:37:00+01:00',
    });

    expect(byJob.get('lane/sync')).toEqual({
      job: 'lane/sync',
      owner: 'rook',
      runs: 8,
      retries: 1,
      lastStatus: 'ok',
      lastError: 'lock held',
      firstAt: '2026-10-28T23:00:06+01:00',
      lastAt: '2026-10-29T05:00:04+01:00',
    });

    expect(byJob.get('notes/backup')).toEqual({
      job: 'notes/backup',
      owner: 'lane-07',
      runs: 1,
      retries: 0,
      lastStatus: 'fail',
      lastError: 'quota exceeded',
      firstAt: '2026-10-29T04:00:01+01:00',
      lastAt: '2026-10-29T04:00:01+01:00',
    });

    expect(byJob.get('rig/rotate-logs')).toEqual({
      job: 'rig/rotate-logs',
      owner: 'lane-07',
      runs: 1,
      retries: 0,
      lastStatus: 'ok',
      lastError: null,
      firstAt: '2026-10-28T23:00:02+01:00',
      lastAt: '2026-10-28T23:00:02+01:00',
    });
  });

  it('returns null when the night file is missing', () => {
    const dir = makeTempDir();
    expect(readNight(dir, '2026-10-28')).toBeNull();
  });

  it('returns empty rows and zero counts for an empty file', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '2026-10-29.jsonl'), '\n  \n\r\n');

    expect(readNight(dir, '2026-10-29')).toEqual({
      night: '2026-10-29',
      rows: [],
      badLines: 0,
      counts: { ok: 0, retry: 0, fail: 0 },
    });
  });

  it('rejects path traversal and invalid night strings', () => {
    const dir = makeTempDir();
    const subDir = join(dir, 'sub');
    mkdirSync(subDir);
    writeFileSync(
      join(dir, '2026-10-28.jsonl'),
      '{"at":"2026-10-28T23:00:00+01:00","job":"a","status":"ok","owner":null}\n',
    );

    expect(readNight(subDir, '../2026-10-28')).toBeNull();
    expect(readNight(dir, '2026-10-28.jsonl')).toBeNull();
    expect(readNight(dir, '2026-10-2')).toBeNull();
    expect(readNight(dir, '')).toBeNull();
  });

  it('counts invalid record shapes in badLines and preserves last non-empty error', () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, '2026-10-30.jsonl'),
      [
        'not json',
        '[]',
        '{"at":"2026-10-30T01:00:00+02:00","job":"alpha","status":"unknown","owner":null}',
        '{"at":"2026-10-30T01:00:00+02:00","job":"","status":"ok","owner":null}',
        '{"at":"","job":"alpha","status":"ok","owner":null}',
        '{"at":"2026-10-30T01:00:00+02:00","job":"alpha","status":"ok"}',
        '{"at":"2026-10-30T01:00:00+02:00","job":"alpha","status":"ok","owner":null,"error":123}',
        '{"at":"2026-10-30T01:00:00+02:00","job":"alpha","status":"retry","owner":"rook","error":"timeout"}',
        '{"at":"2026-10-30T01:05:00+02:00","job":"alpha","status":"ok","owner":"rook","error":""}',
        '',
      ].join('\n'),
    );

    expect(readNight(dir, '2026-10-30')).toEqual({
      night: '2026-10-30',
      badLines: 7,
      counts: { ok: 1, retry: 1, fail: 0 },
      rows: [
        {
          job: 'alpha',
          owner: 'rook',
          runs: 2,
          retries: 1,
          lastStatus: 'ok',
          lastError: 'timeout',
          firstAt: '2026-10-30T01:00:00+02:00',
          lastAt: '2026-10-30T01:05:00+02:00',
        },
      ],
    });
  });
});
