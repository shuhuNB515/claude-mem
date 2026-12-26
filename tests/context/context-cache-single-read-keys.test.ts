import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Run in a child process because contextCacheDir() binds CLAUDE_MEM_DATA_DIR at import time.
const fixture = String.raw`
  import { ContextCacheService } from './src/services/worker/ContextCacheService.ts';
  import { contextCacheKeys, readContextCache } from './src/shared/context-cache.js';
  import { emitContextInvalidation } from './src/shared/context-invalidation.js';
  import { generateContextWithStats } from './src/services/context/ContextBuilder.ts';

  const keys = contextCacheKeys(['repo-a'], 'claude', false);
  const expanded = ['repo-a', 'repo-a/wt-1', 'repo-a/wt-2'];
  let expandCalls = 0;
  const receivedReadKeys = [];

  const service = new ContextCacheService({
    debounceMs: 60000,
    expandProjectReadKeys: projects => {
      expandCalls++;
      return projects.includes('repo-a') ? expanded : projects;
    },
    renderVariant: async (_variantKeys, readKeys) => {
      receivedReadKeys.push(readKeys);
      return { body: 'RENDERED', cacheable: true, readKeys };
    },
  });

  service.start();
  await service.recordLiveRender(keys, { body: 'INITIAL', cacheable: true, readKeys: expanded }, Date.now());
  emitContextInvalidation({ projects: ['repo-a'] }, 'storeObservation');
  await service.flushPendingRenders();

  const mode = { name: 'code', description: '', version: '1', observation_types: [], observation_concepts: [] };
  const config = { totalObservationCount: 5, sessionCount: 2, fullObservationCount: 2, showReadTokens: false, showWorkTokens: false, showSavingsAmount: false, showSavingsPercent: false, showLastSummary: false, showLastMessage: false, observationTypes: [], observationConcepts: [], fullObservationField: 'narrative' };

  const capturedRequests = [];
  await generateContextWithStats(
    { projects: ['repo-a'], cwd: '/tmp/repo-a', branchScope: null },
    false,
    {
      execution: 'worker',
      readKeys: expanded,
      config,
      mode,
      globalMode: mode,
      reader: {
        async render(request) {
          capturedRequests.push(request);
          return { text: 'OK', stats: null, readKeys: request.readKeys };
        },
      },
    },
  );

  // Empty readKeys should be omitted so the reader still computes them.
  await generateContextWithStats(
    { projects: ['repo-a'], cwd: '/tmp/repo-a', branchScope: null },
    false,
    {
      execution: 'worker',
      readKeys: [],
      config,
      mode,
      globalMode: mode,
      reader: {
        async render(request) {
          capturedRequests.push(request);
          return { text: 'OK', stats: null };
        },
      },
    },
  );

  // End-to-end inline proof: ContextBuilder skips projectReadKeys when given
  // non-empty pre-expanded readKeys, and still calls it when omitted.
  const { Database } = await import('bun:sqlite');
  const { DB_PATH } = await import('./src/shared/paths.js');
  const { ModeManager } = await import('./src/services/domain/ModeManager.ts');
  const { mock } = await import('bun:test');
  const realProjectReadKeys = (await import('./src/services/sqlite/project-read-keys.ts')).projectReadKeys;
  let inlineExpandCalls = 0;
  mock.module('./src/services/sqlite/project-read-keys.ts', () => ({
    projectReadKeys: (db, projects) => {
      inlineExpandCalls++;
      return realProjectReadKeys(db, projects);
    },
  }));
  const db = new Database(DB_PATH);
  db.close();
  // Re-import ContextBuilder after mocking project-read-keys so the mock is bound.
  const { generateContextWithStats: generateWithMock } = await import('./src/services/context/ContextBuilder.ts?mocked');
  ModeManager.getInstance().loadMode('code');
  const runInline = async (readKeys) => {
    try {
      await generateWithMock(
        { projects: ['repo-a'], cwd: '/tmp/repo-a', branchScope: null },
        false,
        readKeys ? { readKeys } : {},
      );
    } catch {
      // Empty fixture DB has no observation tables; only the read-key lookup timing matters here.
    }
  };
  await runInline(['repo-a', 'repo-a/wt-1']);
  const callsWithPreExpanded = inlineExpandCalls;
  await runInline(undefined);
  const callsWithoutPreExpanded = inlineExpandCalls;

  service.stop();
  console.log(JSON.stringify({
    expandCalls,
    receivedReadKeys,
    cachedBody: readContextCache(keys, Date.now())?.body,
    workerReadKeysWithValue: capturedRequests[0]?.readKeys,
    workerHasReadKeysWhenEmpty: 'readKeys' in (capturedRequests[1] ?? {}),
    callsWithPreExpanded,
    callsWithoutPreExpanded,
  }));
`;

describe('context cache passes pre-expanded readKeys to renderVariant (#8154)', () => {
  it('reuses the expanded project read keys from renderPending instead of looking them up twice', () => {
    const dir = mkdtempSync(join(tmpdir(), 'context-cache-readkeys-'));
    try {
      const run = Bun.spawnSync([process.execPath, '-e', fixture], {
        cwd: join(import.meta.dir, '../..'),
        env: { ...process.env, CLAUDE_MEM_DATA_DIR: join(dir, 'data'), CLAUDE_CONFIG_DIR: join(dir, 'config') },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      if (run.exitCode !== 0) throw new Error(new TextDecoder().decode(run.stderr));
      expect(JSON.parse(new TextDecoder().decode(run.stdout).trim().split('\n').at(-1)!)).toEqual({
        expandCalls: 1,
        receivedReadKeys: [['repo-a', 'repo-a/wt-1', 'repo-a/wt-2']],
        cachedBody: 'RENDERED',
        workerReadKeysWithValue: ['repo-a', 'repo-a/wt-1', 'repo-a/wt-2'],
        workerHasReadKeysWhenEmpty: false,
        callsWithPreExpanded: 0,
        callsWithoutPreExpanded: 1,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
