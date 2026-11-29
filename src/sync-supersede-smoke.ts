// Birko TASK-605 (from Reps TASK-173) — a write that SUPERSEDES an earlier one (Reps re-picking its plan week) had to be
// expressed by the caller as getPending() + remove() around the enqueue, and no ordering of those avoided every loss:
// remove-then-enqueue leaves a window holding neither write, and enqueue-then-remove is undone by SyncManager, which
// stamps a row it read earlier with a `put`, re-inserting the removed row; a row already `syncing` was invisible to the
// caller altogether, and landed after the newer pick. Now `metadata.supersedes` makes ActionQueue.enqueue delete the
// replaced rows and add the new one in ONE transaction, SyncManager writes a status back only if the row is still
// there, a replaced row being sent is let land and then ignored, and the new write goes after it.
import { ActionQueue, ApiClient, SyncManager, type SyncManagerOptions, type ApiResponse, type QueuedAction } from 'birko-web-core';

type Method = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

class FakeApi {
  /** Status per body `week`; anything unset answers 200. */
  answers = new Map<number, number>();
  /** Bodies (`week`) whose request waits until `release()`. */
  gated = new Set<number>();
  sent: number[] = [];
  private _open: (() => void)[] = [];
  release() { this._open.splice(0).forEach((f) => f()); }
  private async _send(_m: Method, _p: string, body?: unknown): Promise<ApiResponse> {
    const week = (body as { week: number }).week;
    this.sent.push(week);
    if (this.gated.has(week)) await new Promise<void>((r) => this._open.push(r));
    const a = this.answers.get(week) ?? 200;
    return { ok: a >= 200 && a < 300, status: a, data: null, headers: new Headers() };
  }
  post(p: string, b?: unknown) { return this._send('POST', p, b); }
  put(p: string, b?: unknown) { return this._send('PUT', p, b); }
  patch(p: string, b?: unknown) { return this._send('PATCH', p, b); }
  delete(p: string) { return this._send('DELETE', p, { week: -1 }); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean | Promise<boolean>, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (!(await ok()) && Date.now() < deadline) await sleep(10);
  return ok();
};

let dbSeq = 0;
async function setup(options: SyncManagerOptions = {}) {
  dbSeq += 1;
  const queue = new ActionQueue({ dbName: `pg_sync_supersede_${dbSeq}_${Date.now()}` });
  await queue.clear();
  const api = new FakeApi();
  const make = (extra: SyncManagerOptions = {}) => new SyncManager(queue, api as unknown as ApiClient,
    { syncInterval: 1_000_000_000, retryBaseMs: 1000, retryMaxMs: 4000, maxRetries: 4, locks: null, ...options, ...extra });
  /** A week-offset write for `plan`, as Reps queues it; `supersedes` as the new declaration. */
  const week = (plan: string, w: number, supersedes = false, moduleId = 'plan-week') =>
    queue.enqueue({ method: 'POST', path: `plans/${plan}/week-offset`, body: { week: w },
      metadata: { moduleId, description: 'Set plan week', entityType: 'plan', entityId: plan, supersedes } });
  const weeks = async (plan = 'p1', moduleId = 'plan-week') => (await queue.getAll())
    .filter((a) => a.metadata.entityId === plan && a.metadata.moduleId === moduleId)
    .map((a) => (a.body as { week: number }).week);
  const find = async (id: string) => (await queue.getAll()).find((a) => a.id === id);
  return { queue, api, make, week, weeks, find };
}

void (async () => {
  const results: string[] = [];
  const check = (name: string, ok: boolean) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  const managers: SyncManager[] = [];

  // Same reason as sync-interrupt-smoke: a burst of IndexedDB databases disturbs carousel-smoke's timing checks.
  {
    const done = () => (window as unknown as { __carouselSmokeDone?: boolean }).__carouselSmokeDone === true;
    const deadline = Date.now() + 45_000;
    while (!done() && Date.now() < deadline) await sleep(50);
  }

  try {
    // ── 1. One transaction: the replaced writes go and the new one arrives together; a reader never sees neither ──
    {
      const s = await setup();
      await s.week('p1', 1);
      await s.week('p1', 2);
      // A concurrent reader, sampling as fast as IndexedDB answers while the supersede runs (TASK-172's sampler).
      let sampling = true;
      let samples = 0;
      let emptySamples = 0;
      const sampler = (async () => {
        while (sampling) {
          const n = (await s.weeks()).length;
          samples++;
          if (n === 0) emptySamples++;
        }
      })();
      for (let w = 3; w <= 12; w++) await s.week('p1', w, true);
      sampling = false;
      await sampler;
      check(`a reader sampling during 10 supersedes never sees neither write (${emptySamples} of ${samples} samples empty)`,
        samples > 0 && emptySamples === 0);
      const left = await s.weeks();
      check(`only the latest pick is left (${left.join(',')})`, left.length === 1 && left[0] === 12);
    }

    // ── 2. It replaces only the same module's writes for the same entity ──
    {
      const s = await setup();
      await s.week('p1', 1);
      await s.week('p2', 7);
      await s.week('p1', 9, false, 'plan-other');
      await s.week('p1', 2, true);
      check(`another plan's write stays (${(await s.weeks('p2')).join(',')})`, (await s.weeks('p2')).join(',') === '7');
      check(`another module's write to the same plan stays (${(await s.weeks('p1', 'plan-other')).join(',')})`,
        (await s.weeks('p1', 'plan-other')).join(',') === '9');
      check(`the plan's own write is replaced (${(await s.weeks()).join(',')})`, (await s.weeks()).join(',') === '2');
    }

    // ── 3. The resurrection: a replaced write in flight that then FAILS is not written back, and the new one goes ──
    for (const [label, status] of [['fails (500)', 500], ['is refused as a conflict (409)', 409], ['is refused for good (400)', 400]] as const) {
      const s = await setup();
      const mgr = s.make();
      managers.push(mgr);
      const conflicts: QueuedAction[] = [];
      const deaths: QueuedAction[] = [];
      mgr.onConflict((a) => conflicts.push(a));
      mgr.onDead((a) => deaths.push(a));
      await s.week('p1', 1);
      s.api.gated.add(1);
      s.api.answers.set(1, status);
      const drain = mgr.sync();
      await until(() => s.api.sent.includes(1));
      await s.week('p1', 2, true);   // re-picked while week 1 is being sent
      check(`[${label}] the in-flight write is gone from the outbox at once (${(await s.weeks()).join(',')})`,
        (await s.weeks()).join(',') === '2');
      s.api.release();
      await drain;
      await until(async () => (await s.queue.getAll()).length === 0);
      check(`[${label}] the replaced write is not brought back (outbox: ${(await s.weeks()).join(',') || 'empty'})`,
        !(await s.weeks()).includes(1));
      check(`[${label}] the new pick is sent after it (sent ${s.api.sent.join(',')})`, s.api.sent.join(',') === '1,2');
      check(`[${label}] nobody is told the replaced write conflicted or died (${conflicts.length}, ${deaths.length})`,
        conflicts.length === 0 && deaths.length === 0);
    }

    // ── 4. A replaced write in flight that LANDS: the new one still lands last ──
    {
      const s = await setup();
      const mgr = s.make();
      managers.push(mgr);
      await s.week('p1', 1);
      s.api.gated.add(1);
      const drain = mgr.sync();
      await until(() => s.api.sent.includes(1));
      await s.week('p1', 2, true);
      await s.week('p1', 3, true);
      s.api.release();
      await drain;
      await until(async () => (await s.queue.getAll()).length === 0);
      check(`the last pick is the last sent, once (sent ${s.api.sent.join(',')})`, s.api.sent.join(',') === '1,3');
      check(`the outbox ends empty (${(await s.queue.getAll()).length})`, (await s.queue.getAll()).length === 0);
    }

    // ── 5. A dead, a backing-off and a conflicted write are replaced too, and none holds the new one back ──
    for (const status of ['dead', 'failed', 'conflict'] as const) {
      const s = await setup();
      const old = await s.week('p1', 1);
      const row = (await s.find(old))!;
      row.status = status;
      row.retries = 2;
      if (status === 'failed') row.nextAttemptAt = Date.now() + 3_600_000;
      await s.queue.update(row);
      await s.week('p1', 2, true);
      const mgr = s.make();
      managers.push(mgr);
      await mgr.sync();
      check(`a ${status} write is replaced and the new pick is sent (sent ${s.api.sent.join(',') || 'nothing'}, left ${(await s.weeks()).join(',') || 'none'})`,
        s.api.sent.join(',') === '2' && (await s.weeks()).length === 0);
    }

    // ── 6. Online, a superseding write is sent at once, with no sync() call from the caller ──
    {
      const s = await setup();
      const mgr = s.make();
      managers.push(mgr);
      await s.week('p1', 5, true);
      const sentAtOnce = await until(() => s.api.sent.join(',') === '5');
      check(`it is sent without waiting for the periodic sync (online ${navigator.onLine}, sent ${s.api.sent.join(',') || 'nothing'})`,
        navigator.onLine && sentAtOnce);
      check('…and leaves the outbox', await until(async () => (await s.queue.getAll()).length === 0));
    }

    // ── 7. ApiClient: a superseding write goes to the outbox even online; without a queue it refuses ──
    {
      const realFetch = window.fetch;
      let fetches = 0;
      // Only this suite's host is answered: other suites run beside this one and fetch for real (TASK-750's rule).
      window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith('https://smoke.test')) return realFetch(input, init);
        fetches++;
        return new Response('{}', { status: 200 });
      }) as typeof fetch;
      try {
        const queued: string[] = [];
        const api = new ApiClient({
          baseUrl: 'https://smoke.test',
          onQueueAction: async (method, path, _body, meta) => { queued.push(`${method} ${path} ${meta.supersedes}`); return 'q1'; },
        });
        const meta = { moduleId: 'plan-week', description: 'Set plan week', entityType: 'plan', entityId: 'p1' };
        const res = await api.post('plans/p1/week-offset', { week: 4 }, { ...meta, supersedes: true });
        check(`a superseding write is queued, not fetched (queued ${res.queued}, id ${res.queueId}, fetches ${fetches})`,
          res.queued === true && res.queueId === 'q1' && fetches === 0 && queued.join() === 'POST plans/p1/week-offset true');
        await api.post('plans/p1/week-offset', { week: 4 }, meta);
        check(`an ordinary write online is still fetched (fetches ${fetches})`, fetches === 1 && queued.length === 1);
        let refused = '';
        try {
          await new ApiClient({ baseUrl: 'https://smoke.test' }).post('plans/p1/week-offset', { week: 4 }, { ...meta, supersedes: true });
        } catch (e) { refused = (e as Error).message; }
        check(`with no onQueueAction it refuses, naming why (${refused || 'no throw'})`, /supersedes/.test(refused) && fetches === 1);
      } finally {
        window.fetch = realFetch;
      }
    }
  } catch (e) {
    check(`unexpected throw: ${(e as Error).message}`, false);
  }
  managers.forEach((m) => m.dispose());

  const passed = results.filter((r) => r.startsWith('PASS')).length;
  console.log(`[playground] sync-supersede-smoke: ${passed}/${results.length} passed`);
  for (const r of results) console.log(`[playground] sync-supersede-smoke ${r}`);
})();
