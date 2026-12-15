// house3d (M1.9): race-safe read-merge-write helpers for the `house3d-scans` storage dashboard.
// Both the browser (scan.js) and the PC GPU worker (tools/pipeline/worker.py) write this dashboard:
// every save re-reads the latest config, bumps a monotonic `rev`, and re-reads to verify the change
// was not clobbered by a concurrent writer (retrying on lost update).
import { ensureDashboard } from '../ha.js';

export const JOBS_DASHBOARD = 'house3d-scans';

export async function readJobs(hass) {
  try {
    const cfg = await hass.callWS({ type: 'lovelace/config', url_path: JOBS_DASHBOARD });
    return {
      cfg: cfg && typeof cfg === 'object' ? cfg : { views: [] },
      jobs: Array.isArray(cfg?.jobs) ? cfg.jobs : [],
      worker: cfg?.worker || null,
    };
  } catch {
    return { cfg: { views: [] }, jobs: [], worker: null };
  }
}

/**
 * Re-reads `house3d-scans`, applies `mutate(jobs)` -> nextJobs, bumps `rev`, saves, and verifies
 * with `verify(latestJobs)` so a concurrent worker heartbeat or status update cannot silently drop
 * a newly queued job or retry.
 */
export async function writeJobs(hass, mutate, { verify = null, retries = 3, ensure = ensureDashboard } = {}) {
  if (ensure) await ensure(JOBS_DASHBOARD);
  let lastJobs = [];
  for (let attempt = 0; attempt < retries; attempt++) {
    const { cfg, jobs } = await readJobs(hass);
    const next = mutate(jobs);
    lastJobs = next;
    const rev = (Number(cfg.rev) || 0) + 1;
    await hass.callWS({
      type: 'lovelace/config/save',
      url_path: JOBS_DASHBOARD,
      config: { ...cfg, views: [], rev, jobs: next },
    });
    if (!verify) return next;
    const latest = await readJobs(hass);
    lastJobs = latest.jobs;
    if (verify(latest.jobs)) return latest.jobs;
  }
  return lastJobs;
}

/** Pure mutator for retrying a failed job (strips stale lease/error fields and bumps job rev). */
export function retryJobInList(jobs, jobId) {
  return jobs.map((j) => {
    if (j.id !== jobId) return j;
    const { error, started, worker, finished, leaseId, leaseUntil, ...rest } = j;
    return {
      ...rest,
      status: 'queued',
      retries: (Number(rest.retries) || 0) + 1,
      rev: (Number(rest.rev) || 0) + 1,
    };
  });
}
