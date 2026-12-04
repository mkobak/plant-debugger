/// <reference types="jest" />
import { describe, it, expect } from '@jest/globals';
import { jest } from '@jest/globals';
import {
  collectSuccessfulDiagnoses,
  settleWithQuorum,
  SkippedSlowCallError,
  type DiagnosisAttempt,
} from '@/lib/api/diagnosisSelection';

const attempt = (text: string, modelKey = 'modelMedium'): DiagnosisAttempt =>
  ({ text, usage: {}, modelKey }) as DiagnosisAttempt;

const fulfilled = (value: DiagnosisAttempt) =>
  ({ status: 'fulfilled', value }) as PromiseFulfilledResult<DiagnosisAttempt>;

const rejected = (reason: unknown) =>
  ({ status: 'rejected', reason }) as PromiseRejectedResult;

describe('collectSuccessfulDiagnoses', () => {
  it('keeps all non-empty results', () => {
    const { successes, failures } = collectSuccessfulDiagnoses([
      fulfilled(attempt('Root rot', 'modelHigh')),
      fulfilled(attempt('Spider mites')),
      fulfilled(attempt('Overwatering')),
    ]);
    expect(successes.map((s) => s.text)).toEqual([
      'Root rot',
      'Spider mites',
      'Overwatering',
    ]);
    expect(failures).toEqual([]);
  });

  it('drops rejections but keeps remaining successes (slow pro must not gate flash)', () => {
    const { successes, failures } = collectSuccessfulDiagnoses([
      rejected(new Error('modelHigh call timed out after 30000ms')),
      fulfilled(attempt('Spider mites')),
      fulfilled(attempt('Overwatering')),
    ]);
    expect(successes.map((s) => s.text)).toEqual([
      'Spider mites',
      'Overwatering',
    ]);
    expect(failures).toEqual(['modelHigh call timed out after 30000ms']);
  });

  it('treats empty text as failure with finish/block detail', () => {
    const empty = {
      text: '',
      usage: {},
      modelKey: 'modelHigh',
      finishReason: 'MAX_TOKENS',
    } as DiagnosisAttempt;
    const { successes, failures } = collectSuccessfulDiagnoses([
      fulfilled(empty),
    ]);
    expect(successes).toEqual([]);
    expect(failures[0]).toContain('MAX_TOKENS');
  });

  it('returns empty successes when everything fails', () => {
    const { successes, failures } = collectSuccessfulDiagnoses([
      rejected(new Error('boom')),
      rejected('string reason'),
    ]);
    expect(successes).toEqual([]);
    expect(failures).toEqual(['boom', 'string reason']);
  });
});

describe('settleWithQuorum', () => {
  const deferred = <T>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const ok = (s: string) => s.length > 0;

  afterEach(() => jest.useRealTimers());

  it('resolves immediately once every call has settled', async () => {
    const out = await settleWithQuorum(
      [
        Promise.resolve('a'),
        Promise.reject(new Error('x')),
        Promise.resolve('b'),
      ],
      ok,
      2,
      2000
    );
    expect(out.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
  });

  it('stops waiting for a straggler after quorum + grace', async () => {
    jest.useFakeTimers();
    const slow = deferred<string>();
    const pending = settleWithQuorum(
      [Promise.resolve('a'), Promise.resolve('b'), slow.promise],
      ok,
      2,
      2000
    );
    await jest.advanceTimersByTimeAsync(1999);
    let done = false;
    pending.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    const out = await pending;
    expect(out[2].status).toBe('rejected');
    expect((out[2] as PromiseRejectedResult).reason).toBeInstanceOf(
      SkippedSlowCallError
    );
    // A late result is ignored rather than throwing
    slow.resolve('late');
  });

  it('includes the straggler if it finishes within the grace period', async () => {
    jest.useFakeTimers();
    const slow = deferred<string>();
    const pending = settleWithQuorum(
      [Promise.resolve('a'), Promise.resolve('b'), slow.promise],
      ok,
      2,
      2000
    );
    await jest.advanceTimersByTimeAsync(500);
    slow.resolve('c');
    const out = await pending;
    expect(out.map((r) => r.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ]);
  });

  it('keeps waiting when successes are below quorum (failures and empty results do not count)', async () => {
    jest.useFakeTimers();
    const slow = deferred<string>();
    const pending = settleWithQuorum(
      [Promise.resolve('a'), Promise.resolve(''), slow.promise],
      ok,
      2,
      2000
    );
    await jest.advanceTimersByTimeAsync(10_000);
    slow.resolve('c');
    const out = await pending;
    expect(out[2].status).toBe('fulfilled');
  });
});
