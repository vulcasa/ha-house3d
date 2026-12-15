import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
globalThis.location = { search: '' };
globalThis.document = {
  hidden: false,
  documentElement: { dataset: {}, classList: { contains: () => false } },
  addEventListener() {},
  removeEventListener() {},
};

const { writeJobs, retryJobInList } = await import('../src/scan/jobs.js');

describe('scan/jobs.js (M1.9 race-safe job writes)', () => {
  it('retries when a concurrent worker save clobbers the first write', async () => {
    let store = { views: [], rev: 2, worker: { id: 'gpu', at: '2026-12-15T12:00:00' }, jobs: [] };
    let saves = 0;
    const hass = {
      async callWS(msg) {
        if (msg.type === 'lovelace/config') return structuredClone(store);
        if (msg.type === 'lovelace/config/save') {
          saves += 1;
          // Simulate a concurrent worker heartbeat overwriting our very first save.
          if (saves === 1) {
            store = { ...store, rev: store.rev + 1, worker: { id: 'gpu', at: '2026-12-15T12:01:00' } };
          } else {
            store = structuredClone(msg.config);
          }
          return null;
        }
        throw new Error(`unexpected ${msg.type}`);
      },
    };

    const result = await writeJobs(
      hass,
      (jobs) => [...jobs.filter((j) => j.id !== 'j1'), { id: 'j1', status: 'queued', rev: 1 }],
      { verify: (jobs) => jobs.some((j) => j.id === 'j1'), ensure: null },
    );

    assert.equal(saves, 2);
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'j1');
    assert.equal(store.worker.at, '2026-12-15T12:01:00');
    assert.equal(store.rev, 4);
  });

  it('retryJobInList clears stale lease and error fields and bumps rev', () => {
    const next = retryJobInList([{
      id: 'j2',
      room: 'living',
      status: 'error',
      error: 'boom',
      started: '2026-12-15T10:00:00',
      worker: 'gpu',
      finished: '2026-12-15T10:02:00',
      leaseId: 'gpu-1234',
      leaseUntil: '2026-12-15T10:05:00',
      retries: 1,
      rev: 3,
    }], 'j2');

    assert.deepEqual(next, [{
      id: 'j2',
      room: 'living',
      status: 'queued',
      retries: 2,
      rev: 4,
    }]);
  });
});
