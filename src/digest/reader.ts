import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DigestRow, NightCounts, NightDigest, RunStatus } from './types.js';

const NIGHT_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type RunLogEntry = {
  at: string;
  job: string;
  status: RunStatus;
  owner: string | null;
  error?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRunStatus(value: unknown): value is RunStatus {
  return value === 'ok' || value === 'retry' || value === 'fail';
}

function isOwner(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isOptionalError(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

function parseRunLogEntry(line: string): RunLogEntry | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const at = parsed.at;
  const job = parsed.job;
  const status = parsed.status;
  const owner = parsed.owner;
  const error = parsed.error;

  if (
    !isNonEmptyString(at) ||
    !isNonEmptyString(job) ||
    !isRunStatus(status) ||
    !isOwner(owner) ||
    !isOptionalError(error)
  ) {
    return null;
  }

  return { at, job, status, owner, error };
}

function recordEntry(byJob: Map<string, DigestRow>, entry: RunLogEntry): void {
  const nonEmptyError =
    entry.error !== undefined && entry.error.trim().length > 0 ? entry.error : null;

  const existing = byJob.get(entry.job);
  if (existing === undefined) {
    byJob.set(entry.job, {
      job: entry.job,
      owner: entry.owner,
      runs: 1,
      retries: entry.status === 'retry' ? 1 : 0,
      lastStatus: entry.status,
      lastError: nonEmptyError,
      firstAt: entry.at,
      lastAt: entry.at,
    });
    return;
  }

  existing.runs += 1;
  if (entry.status === 'retry') {
    existing.retries += 1;
  }
  existing.lastStatus = entry.status;
  if (nonEmptyError !== null) {
    existing.lastError = nonEmptyError;
  }
  existing.lastAt = entry.at;
  existing.owner = entry.owner;
}

/**
 * Reads and aggregates `<runsDir>/<night>.jsonl` into a per-job digest.
 * Returns `null` when `night` is not `YYYY-MM-DD` or the log file is missing.
 */
export function readNight(runsDir: string, night: string): NightDigest | null {
  if (!NIGHT_PATTERN.test(night)) {
    return null;
  }

  let raw: string;
  try {
    raw = readFileSync(join(runsDir, `${night}.jsonl`), 'utf8');
  } catch (error: unknown) {
    if (isErrnoException(error) && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }

  const byJob = new Map<string, DigestRow>();
  const counts: NightCounts = { ok: 0, retry: 0, fail: 0 };
  let badLines = 0;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const entry = parseRunLogEntry(trimmed);
    if (entry === null) {
      badLines += 1;
      continue;
    }

    counts[entry.status] += 1;
    recordEntry(byJob, entry);
  }

  const rows = Array.from(byJob.values()).sort((a, b) => a.job.localeCompare(b.job));

  return {
    night,
    rows,
    badLines,
    counts,
  };
}
